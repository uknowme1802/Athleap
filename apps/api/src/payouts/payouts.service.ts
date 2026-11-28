import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { PayoutStatus, Prisma } from "@prisma/client";
import { z } from "zod";
import { NotificationsService } from "../notifications/notifications.service";
import { PrismaService } from "../prisma/prisma.service";
import { csvRow } from "../sellers/csv";

type Db = Prisma.TransactionClient;

const page = {
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
};

export const payoutsQuery = z.object({
  status: z.enum(["DRAFT", "APPROVED", "PAID"]).optional(),
  sellerId: z.string().min(1).optional(),
  ...page,
});
export const generateBody = z.object({
  /** Make a statement for one seller only. */
  sellerId: z.string().min(1).optional(),
  /** Parcels delivered up to this moment are included. Defaults to now. */
  periodEnd: z.coerce.date().optional(),
});
export const paidBody = z.object({ reference: z.string().trim().max(100).optional() });
export const exportQuery = z.object({ status: z.enum(["APPROVED", "PAID"]).default("APPROVED") });

/** One parcel on a statement. */
interface SaleLine {
  subOrderId: string;
  orderNumber: string;
  deliveredAt: Date | null;
  subtotalFils: number;
  commissionFils: number;
}
/** One refund taken off a statement. */
interface RefundLine {
  returnId: string;
  orderNumber: string;
  refundedFils: number;
  commissionBackFils: number;
}
export interface Calculation {
  sales: SaleLine[];
  refunds: RefundLine[];
  grossFils: number;
  commissionFils: number;
  refundsFils: number;
  commissionBackFils: number;
  netFils: number;
}

/**
 * What a seller is owed for everything delivered or refunded up to `periodEnd` that no statement
 * has covered yet. Parcels and returns are "covered" once they carry a payoutId, so anything left
 * over (for example when the net would be negative) simply rolls into the next statement.
 */
export async function calculate(db: Db, sellerId: string, periodEnd: Date): Promise<Calculation> {
  const [subs, refunds] = await Promise.all([
    db.subOrder.findMany({
      where: { sellerId, payoutId: null, status: { in: ["DELIVERED", "RETURNED"] }, deliveredAt: { not: null, lte: periodEnd } },
      select: { id: true, subtotalFils: true, commissionFils: true, deliveredAt: true, order: { select: { number: true } } },
      orderBy: { deliveredAt: "asc" },
    }),
    db.refund.findMany({
      where: {
        status: "COMPLETED",
        completedAt: { lte: periodEnd },
        return: { payoutId: null, subOrder: { sellerId } },
      },
      select: {
        amountFils: true,
        return: { select: { id: true, subOrder: { select: { subtotalFils: true, commissionFils: true, order: { select: { number: true } } } } } },
      },
      orderBy: { completedAt: "asc" },
    }),
  ]);

  const sales: SaleLine[] = subs.map((s) => ({
    subOrderId: s.id,
    orderNumber: s.order.number,
    deliveredAt: s.deliveredAt,
    subtotalFils: s.subtotalFils,
    commissionFils: s.commissionFils,
  }));

  // One line per return, in case a return was refunded in more than one step.
  const byReturn = new Map<string, RefundLine>();
  for (const r of refunds) {
    if (!r.return) continue;
    const sub = r.return.subOrder;
    // The seller gets back the share of commission that belongs to the refunded items.
    const back = sub.subtotalFils > 0 ? Math.round((r.amountFils * sub.commissionFils) / sub.subtotalFils) : 0;
    const line = byReturn.get(r.return.id) ?? { returnId: r.return.id, orderNumber: sub.order.number, refundedFils: 0, commissionBackFils: 0 };
    line.refundedFils += r.amountFils;
    line.commissionBackFils += back;
    byReturn.set(r.return.id, line);
  }
  const refundLines = [...byReturn.values()];

  const sum = <T>(rows: T[], f: (r: T) => number) => rows.reduce((n, r) => n + f(r), 0);
  const grossFils = sum(sales, (s) => s.subtotalFils);
  const commissionFils = sum(sales, (s) => s.commissionFils);
  const refundsFils = sum(refundLines, (r) => r.refundedFils);
  const commissionBackFils = sum(refundLines, (r) => r.commissionBackFils);
  return {
    sales,
    refunds: refundLines,
    grossFils,
    commissionFils,
    refundsFils,
    commissionBackFils,
    netFils: grossFils - commissionFils - refundsFils + commissionBackFils,
  };
}

const payoutInclude = {
  seller: { select: { id: true, slug: true, businessName: true, bankName: true, iban: true } },
  _count: { select: { subOrders: true, returns: true } },
} satisfies Prisma.PayoutInclude;
type PayoutRow = Prisma.PayoutGetPayload<{ include: typeof payoutInclude }>;

const maskIban = (iban: string | null) => (iban && iban.length > 8 ? `${iban.slice(0, 4)}${"•".repeat(iban.length - 8)}${iban.slice(-4)}` : iban);

function view(p: PayoutRow, opts: { fullIban?: boolean } = {}) {
  return {
    id: p.id,
    seller: {
      id: p.seller.id,
      slug: p.seller.slug,
      businessName: p.seller.businessName,
      bankName: p.seller.bankName,
      iban: opts.fullIban ? p.seller.iban : maskIban(p.seller.iban),
    },
    periodStart: p.periodStart,
    periodEnd: p.periodEnd,
    grossFils: p.grossFils,
    commissionFils: p.commissionFils,
    refundsFils: p.refundsFils,
    commissionBackFils: p.commissionBackFils,
    netFils: p.netFils,
    status: p.status,
    reference: p.reference,
    approvedAt: p.approvedAt,
    paidAt: p.paidAt,
    createdAt: p.createdAt,
    parcelCount: p._count.subOrders,
    returnCount: p._count.returns,
  };
}

/** The lines of a saved statement: what was delivered and what was refunded. */
async function lines(db: Db, payoutId: string) {
  const [subs, returns] = await Promise.all([
    db.subOrder.findMany({
      where: { payoutId },
      select: { id: true, subtotalFils: true, commissionFils: true, deliveredAt: true, order: { select: { number: true } } },
      orderBy: { deliveredAt: "asc" },
    }),
    db.return.findMany({
      where: { payoutId },
      select: {
        id: true,
        refunds: { where: { status: "COMPLETED" }, select: { amountFils: true } },
        subOrder: { select: { subtotalFils: true, commissionFils: true, order: { select: { number: true } } } },
      },
      orderBy: { createdAt: "asc" },
    }),
  ]);
  return {
    sales: subs.map((s) => ({
      orderNumber: s.order.number,
      deliveredAt: s.deliveredAt,
      subtotalFils: s.subtotalFils,
      commissionFils: s.commissionFils,
    })),
    refunds: returns.map((r) => {
      const refundedFils = r.refunds.reduce((n, f) => n + f.amountFils, 0);
      const { subtotalFils, commissionFils } = r.subOrder;
      return {
        returnId: r.id,
        orderNumber: r.subOrder.order.number,
        refundedFils,
        commissionBackFils: subtotalFils > 0 ? Math.round((refundedFils * commissionFils) / subtotalFils) : 0,
      };
    }),
  };
}

@Injectable()
export class PayoutsService {
  constructor(
    private readonly db: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  // ───────────────────────────── seller side ─────────────────────────────

  /** Payouts are money matters: only the owner of a store sees them. */
  private async ownedSeller(userId: string) {
    const staff = await this.db.sellerStaff.findFirst({ where: { userId }, include: { seller: true }, orderBy: { id: "asc" } });
    if (!staff) throw new ForbiddenException("You do not have a seller account. Apply to sell first.");
    if (staff.role !== "OWNER") throw new ForbiddenException("Only the store owner can see payouts");
    return staff.seller;
  }

  async listMine(userId: string, q: { status?: PayoutStatus; page: number; limit: number }) {
    const seller = await this.ownedSeller(userId);
    const where: Prisma.PayoutWhereInput = { sellerId: seller.id, status: q.status ?? undefined };
    const [total, rows, open] = await Promise.all([
      this.db.payout.count({ where }),
      this.db.payout.findMany({ where, include: payoutInclude, orderBy: { periodEnd: "desc" }, skip: (q.page - 1) * q.limit, take: q.limit }),
      calculate(this.db, seller.id, new Date()),
    ]);
    return {
      items: rows.map((p) => view(p)),
      total,
      page: q.page,
      limit: q.limit,
      /** What the next statement would hold if it were made right now. */
      upcoming: {
        grossFils: open.grossFils,
        commissionFils: open.commissionFils,
        refundsFils: open.refundsFils,
        commissionBackFils: open.commissionBackFils,
        netFils: open.netFils,
        parcelCount: open.sales.length,
      },
    };
  }

  async getMine(userId: string, id: string) {
    const seller = await this.ownedSeller(userId);
    // Draft statements are Athleap's working copy; sellers see them once approved.
    const p = await this.db.payout.findFirst({ where: { id, sellerId: seller.id, status: { not: "DRAFT" } }, include: payoutInclude });
    if (!p) throw new NotFoundException("Payout not found");
    return { ...view(p), ...(await lines(this.db, p.id)) };
  }

  // ───────────────────────────── admin side ─────────────────────────────

  async list(q: { status?: PayoutStatus; sellerId?: string; page: number; limit: number }) {
    const where: Prisma.PayoutWhereInput = { status: q.status, sellerId: q.sellerId };
    const [total, rows, groups] = await Promise.all([
      this.db.payout.count({ where }),
      this.db.payout.findMany({ where, include: payoutInclude, orderBy: [{ createdAt: "desc" }, { id: "asc" }], skip: (q.page - 1) * q.limit, take: q.limit }),
      this.db.payout.groupBy({ by: ["status"], _sum: { netFils: true }, _count: true }),
    ]);
    const totals = Object.fromEntries(groups.map((g) => [g.status, { count: g._count, netFils: g._sum.netFils ?? 0 }]));
    return { items: rows.map((p) => view(p)), total, page: q.page, limit: q.limit, totals };
  }

  async get(id: string) {
    const p = await this.db.payout.findUnique({ where: { id }, include: payoutInclude });
    if (!p) throw new NotFoundException("Payout not found");
    return { ...view(p), ...(await lines(this.db, p.id)) };
  }

  /**
   * Makes a draft statement for every approved seller who has something to settle. Athleap's own
   * stock is skipped (no one to pay). A seller whose refunds outweigh their sales gets no statement
   * this time; those amounts stay open and roll into the next one.
   */
  async generate(adminId: string, input: { periodEnd?: Date; sellerId?: string }) {
    const periodEnd = input.periodEnd ?? new Date();
    if (periodEnd.getTime() > Date.now() + 60_000) throw new BadRequestException("The period cannot end in the future");

    const sellers = await this.db.seller.findMany({
      where: { status: "APPROVED", isLooma: false, id: input.sellerId },
      select: { id: true },
      orderBy: { businessName: "asc" },
    });

    const created: ReturnType<typeof view>[] = [];
    let skipped = 0;
    for (const s of sellers) {
      const payoutId = await this.db.$transaction(async (tx) => {
        const calc = await calculate(tx, s.id, periodEnd);
        if (calc.sales.length + calc.refunds.length === 0 || calc.netFils <= 0) return null;

        const last = await tx.payout.findFirst({ where: { sellerId: s.id }, orderBy: { periodEnd: "desc" }, select: { periodEnd: true } });
        const firstDelivery = calc.sales.find((x) => x.deliveredAt)?.deliveredAt ?? periodEnd;
        const periodStart = last && last.periodEnd < periodEnd ? last.periodEnd : firstDelivery < periodEnd ? firstDelivery : periodEnd;

        const payout = await tx.payout.create({
          data: {
            sellerId: s.id,
            periodStart,
            periodEnd,
            grossFils: calc.grossFils,
            commissionFils: calc.commissionFils,
            refundsFils: calc.refundsFils,
            commissionBackFils: calc.commissionBackFils,
            netFils: calc.netFils,
          },
        });
        // Claim the parcels and returns. If another run got one first, undo everything.
        const claimedSubs = await tx.subOrder.updateMany({
          where: { id: { in: calc.sales.map((x) => x.subOrderId) }, payoutId: null },
          data: { payoutId: payout.id },
        });
        const claimedReturns = await tx.return.updateMany({
          where: { id: { in: calc.refunds.map((x) => x.returnId) }, payoutId: null },
          data: { payoutId: payout.id },
        });
        if (claimedSubs.count !== calc.sales.length || claimedReturns.count !== calc.refunds.length) {
          throw new ConflictException("Another statement run is in progress. Please try again.");
        }
        await tx.auditLog.create({
          data: {
            actorId: adminId,
            action: "payout.generated",
            entityType: "Payout",
            entityId: payout.id,
            after: { sellerId: s.id, netFils: calc.netFils, parcels: calc.sales.length, returns: calc.refunds.length, periodEnd: periodEnd.toISOString() },
          },
        });
        return payout.id;
      });
      if (!payoutId) {
        skipped++;
        continue;
      }
      const row = await this.db.payout.findUniqueOrThrow({ where: { id: payoutId }, include: payoutInclude });
      created.push(view(row));
    }
    return { created, skipped, periodEnd };
  }

  /** DRAFT → APPROVED. The seller must have bank details so the transfer can be made. */
  async approve(adminId: string, id: string) {
    const p = await this.db.payout.findUnique({ where: { id }, include: { seller: { select: { iban: true } } } });
    if (!p) throw new NotFoundException("Payout not found");
    if (p.status !== "DRAFT") throw new ConflictException(`This payout is already ${p.status.toLowerCase()}`);
    if (!p.seller.iban) throw new ConflictException("The seller has no bank details (IBAN), so they cannot be paid");
    await this.transition(adminId, id, "DRAFT", "APPROVED", { approvedAt: new Date() }, "payout.approved");
    return this.get(id);
  }

  /** APPROVED → PAID, once the bank transfer has been made. */
  async markPaid(adminId: string, id: string, input: { reference?: string }) {
    const p = await this.db.payout.findUnique({ where: { id }, select: { status: true, sellerId: true, netFils: true } });
    if (!p) throw new NotFoundException("Payout not found");
    if (p.status !== "APPROVED") throw new ConflictException(p.status === "PAID" ? "This payout is already paid" : "Approve the payout first");
    await this.transition(
      adminId,
      id,
      "APPROVED",
      "PAID",
      { paidAt: new Date(), reference: input.reference ?? null },
      "payout.paid",
      { reference: input.reference ?? null },
      (tx) => this.notifications.toSeller(tx, p.sellerId, { name: "PAYOUT_PAID", amountFils: p.netFils, reference: input.reference ?? null }, `payout-paid:${id}`),
    );
    return this.get(id);
  }

  /** Throws a draft away: its parcels and refunds go back to being unsettled. */
  async discard(adminId: string, id: string) {
    await this.db.$transaction(async (tx) => {
      const p = await tx.payout.findUnique({ where: { id }, select: { status: true, netFils: true, sellerId: true } });
      if (!p) throw new NotFoundException("Payout not found");
      if (p.status !== "DRAFT") throw new ConflictException("Only a draft can be discarded");
      await tx.subOrder.updateMany({ where: { payoutId: id }, data: { payoutId: null } });
      await tx.return.updateMany({ where: { payoutId: id }, data: { payoutId: null } });
      const res = await tx.payout.deleteMany({ where: { id, status: "DRAFT" } });
      if (res.count === 0) throw new ConflictException("Someone else just changed this payout. Please reload.");
      await tx.auditLog.create({
        data: { actorId: adminId, action: "payout.discarded", entityType: "Payout", entityId: id, before: { netFils: p.netFils, sellerId: p.sellerId } },
      });
    });
    return { id, discarded: true };
  }

  /** The file finance uploads to the bank: one row per payout, with the full IBAN. */
  async exportCsv(status: "APPROVED" | "PAID") {
    const rows = await this.db.payout.findMany({
      where: { status },
      include: payoutInclude,
      orderBy: [{ periodEnd: "asc" }, { id: "asc" }],
    });
    const out = [csvRow(["payout_id", "seller", "bank", "iban", "amount_aed", "currency", "period_end", "reference"])];
    for (const p of rows) {
      out.push(
        csvRow([
          p.id,
          p.seller.businessName,
          p.seller.bankName ?? "",
          p.seller.iban ?? "",
          (p.netFils / 100).toFixed(2),
          "AED",
          p.periodEnd.toISOString().slice(0, 10),
          p.reference ?? `ATHLEAP-${p.id.slice(-8).toUpperCase()}`,
        ]),
      );
    }
    return out.join("\r\n") + "\r\n";
  }

  private async transition(
    adminId: string,
    id: string,
    from: PayoutStatus,
    to: PayoutStatus,
    data: Prisma.PayoutUpdateManyMutationInput,
    action: string,
    extra: Record<string, unknown> = {},
    /** Runs in the same transaction, for example to queue a message. */
    inTx?: (tx: Db) => Promise<void>,
  ) {
    await this.db.$transaction(async (tx) => {
      const res = await tx.payout.updateMany({ where: { id, status: from }, data: { ...data, status: to } });
      if (res.count === 0) throw new ConflictException("Someone else just changed this payout. Please reload.");
      await tx.auditLog.create({
        data: {
          actorId: adminId,
          action,
          entityType: "Payout",
          entityId: id,
          before: { status: from },
          after: { status: to, ...extra } as Prisma.InputJsonValue,
        },
      });
      if (inTx) await inTx(tx);
    });
  }
}
