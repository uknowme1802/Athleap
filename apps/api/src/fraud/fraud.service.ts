import { ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { addressKey, assessRisk, normalizeUaeMobile, RISK_REASON_LABELS, RiskDecision, RiskReason } from "@looma/shared";
import { PrismaService } from "../prisma/prisma.service";

type Db = Prisma.TransactionClient | PrismaService;

/** Thrown by checkout when the fraud rules refuse the order. The customer gets a plain message; the reasons are for staff. */
export class CheckoutBlocked extends ForbiddenException {
  constructor(public readonly reasons: RiskReason[]) {
    super("We could not process this order. Please contact support.");
  }
}

export const blockBody = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("PHONE"),
    phone: z.string().trim().min(5).max(30),
    reason: z.string().trim().max(200).optional(),
  }),
  z.object({
    kind: z.literal("ADDRESS"),
    emirate: z.string().trim().min(2).max(40),
    area: z.string().trim().min(1).max(80),
    building: z.string().trim().min(1).max(80),
    flat: z.string().trim().min(1).max(40),
    reason: z.string().trim().max(200).optional(),
  }),
]);

export function labelled(codes: string[]) {
  return codes.map((code) => ({ code, label: RISK_REASON_LABELS[code as RiskReason] ?? code }));
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

@Injectable()
export class FraudService {
  /** Off under tests (like the throttler) so ordinary tests can share addresses; fraud tests switch it on. FRAUD_RULES=off turns it off elsewhere. */
  enabled = process.env.NODE_ENV !== "test" && process.env.FRAUD_RULES !== "off";

  constructor(private readonly db: PrismaService) {}

  /** Looks at the customer, the address and their recent orders, and decides whether this checkout is fine, held or refused. */
  async assess(
    tx: Db,
    input: { userId: string; address: { phone: string; emirate: string; area: string; building: string; flat: string | null }; cod: boolean; totalFils: number },
  ): Promise<{ decision: RiskDecision; reasons: RiskReason[] }> {
    if (!this.enabled) return { decision: "ALLOW", reasons: [] };
    const now = Date.now();
    const user = await tx.user.findUniqueOrThrow({ where: { id: input.userId }, select: { phone: true, createdAt: true } });

    const phones = [user.phone, normalizeUaeMobile(input.address.phone) ?? input.address.phone];
    const key = addressKey(input.address);
    const blocked = await tx.blockListEntry.findMany({
      where: { OR: [{ kind: "PHONE", value: { in: phones } }, ...(key ? [{ kind: "ADDRESS" as const, value: key }] : [])] },
      select: { kind: true },
    });

    const placed = { placedAt: { not: null } };
    const [ordersLast24h, openCodOrders, cancelledCod30d, others] = await Promise.all([
      tx.order.count({ where: { userId: input.userId, placedAt: { gte: new Date(now - DAY) } } }),
      tx.order.count({
        where: { userId: input.userId, paymentMethod: "CASH_ON_DELIVERY", status: { in: ["PLACED", "CONFIRMED", "PARTIALLY_SHIPPED", "SHIPPED"] } },
      }),
      tx.order.count({
        where: { userId: input.userId, paymentMethod: "CASH_ON_DELIVERY", status: "CANCELLED", ...placed, createdAt: { gte: new Date(now - 30 * DAY) } },
      }),
      key
        ? tx.order.findMany({
            where: {
              userId: { not: input.userId },
              placedAt: { gte: new Date(now - 7 * DAY) },
              address: {
                emirate: { equals: input.address.emirate.trim(), mode: "insensitive" },
                area: { equals: input.address.area.trim(), mode: "insensitive" },
                building: { equals: input.address.building.trim(), mode: "insensitive" },
                flat: { equals: input.address.flat!.trim(), mode: "insensitive" },
              },
            },
            distinct: ["userId"],
            select: { userId: true },
          })
        : Promise.resolve([]),
    ]);

    return assessRisk({
      cod: input.cod,
      totalFils: input.totalFils,
      blockedPhone: blocked.some((b) => b.kind === "PHONE"),
      blockedAddress: blocked.some((b) => b.kind === "ADDRESS"),
      ordersLast24h,
      openCodOrders,
      cancelledCod30d,
      accountAgeHours: (now - user.createdAt.getTime()) / HOUR,
      otherAccountsAtAddress: others.length,
    });
  }

  /** Records a refused checkout. Called outside the order transaction, which was rolled back. */
  async logBlocked(userId: string, reasons: RiskReason[]) {
    await this.db.auditLog.create({
      data: { actorId: userId, action: "fraud.checkout_blocked", entityType: "User", entityId: userId, after: { reasons } },
    });
  }

  // ───────────────────────────── block list (admin) ─────────────────────────────

  async listBlocked() {
    const rows = await this.db.blockListEntry.findMany({ orderBy: [{ createdAt: "desc" }, { id: "desc" }] });
    return rows.map((r) => ({ id: r.id, kind: r.kind, value: r.value, reason: r.reason, createdAt: r.createdAt }));
  }

  async block(adminId: string, input: z.infer<typeof blockBody>) {
    let value: string | null;
    if (input.kind === "PHONE") {
      value = normalizeUaeMobile(input.phone);
      if (!value) throw new ConflictException("That is not a UAE mobile number");
    } else {
      value = addressKey(input);
    }
    if (!value) throw new ConflictException("Enter the full address including the flat number");
    const existing = await this.db.blockListEntry.findUnique({ where: { kind_value: { kind: input.kind, value } } });
    if (existing) throw new ConflictException("That is already on the block list");
    const row = await this.db.$transaction(async (tx) => {
      const created = await tx.blockListEntry.create({ data: { kind: input.kind, value: value!, reason: input.reason || null, createdById: adminId } });
      await tx.auditLog.create({
        data: { actorId: adminId, action: "fraud.blocked", entityType: "BlockListEntry", entityId: created.id, after: { kind: input.kind, value: value!, reason: input.reason ?? null } },
      });
      return created;
    });
    return { id: row.id, kind: row.kind, value: row.value, reason: row.reason, createdAt: row.createdAt };
  }

  async unblock(adminId: string, id: string) {
    const row = await this.db.blockListEntry.findUnique({ where: { id } });
    if (!row) throw new NotFoundException("That entry does not exist");
    await this.db.$transaction([
      this.db.blockListEntry.delete({ where: { id } }),
      this.db.auditLog.create({
        data: { actorId: adminId, action: "fraud.unblocked", entityType: "BlockListEntry", entityId: id, before: { kind: row.kind, value: row.value } },
      }),
    ]);
    return { ok: true };
  }
}
