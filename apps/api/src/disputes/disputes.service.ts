import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { randomInt } from "node:crypto";
import { z } from "zod";
import { DISPUTE_CATEGORY_IDS, DISPUTE_MESSAGE_MIN, DISPUTE_OUTCOME_IDS, DISPUTE_TEXT_MAX, DISPUTE_TEXT_MIN, DISPUTE_WINDOW_DAYS } from "@looma/shared";
import { NotificationsService } from "../notifications/notifications.service";
import { RefundService } from "../payments/refund.service";
import { PrismaService } from "../prisma/prisma.service";

type Tx = Prisma.TransactionClient;

const text = z.string().trim().min(DISPUTE_TEXT_MIN, "Please tell us a little more").max(DISPUTE_TEXT_MAX);

export const openDisputeBody = z.object({ category: z.enum(DISPUTE_CATEGORY_IDS), description: text });
const message = z.string().trim().min(DISPUTE_MESSAGE_MIN, "Write a short message").max(DISPUTE_TEXT_MAX);
export const customerMessageBody = z.object({ body: message });
export const staffMessageBody = z.object({ body: message, internal: z.boolean().default(false) });
export const disputeStatusBody = z.object({ status: z.literal("UNDER_REVIEW") });
export const resolveBody = z.object({
  outcome: z.enum(DISPUTE_OUTCOME_IDS),
  /** For a partial refund: how much, in AED. */
  refundAed: z.number().positive().max(100_000).optional(),
  note: text,
});
export const adminDisputesQuery = z.object({
  status: z.enum(["OPEN", "UNDER_REVIEW", "RESOLVED", "REJECTED", "ACTIVE"]).optional(),
  q: z.string().trim().max(60).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

const ACTIVE = ["OPEN", "UNDER_REVIEW"] as const;

const include = {
  order: { select: { number: true, totalFils: true, status: true, paymentMethod: true, address: { select: { fullName: true } }, payments: { select: { id: true, method: true, status: true, amountFils: true, refunds: { select: { amountFils: true, status: true } } } } } },
  user: { select: { id: true, name: true, phone: true, email: true } },
  assignedTo: { select: { id: true, name: true, phone: true } },
  resolvedBy: { select: { id: true, name: true, phone: true } },
  messages: { orderBy: [{ createdAt: "asc" }, { id: "asc" }], include: { author: { select: { id: true, name: true } } } },
} satisfies Prisma.DisputeInclude;
type Row = Prisma.DisputeGetPayload<{ include: typeof include }>;

/** What can still be refunded on the order's payment. */
function refundable(row: Row) {
  const p = row.order.payments.find((x) => x.status === "PAID" || x.status === "PARTIALLY_REFUNDED");
  if (!p) return { paymentId: null as string | null, leftFils: 0 };
  const done = p.refunds.filter((r) => r.status === "PENDING" || r.status === "COMPLETED").reduce((n, r) => n + r.amountFils, 0);
  return { paymentId: p.id, leftFils: Math.max(0, p.amountFils - done) };
}

function view(r: Row, staff: boolean) {
  return {
    number: r.number,
    orderNumber: r.order.number,
    category: r.category,
    description: r.description,
    status: r.status,
    outcome: r.outcome,
    refundFils: r.refundFils,
    resolutionNote: r.resolutionNote,
    createdAt: r.createdAt,
    resolvedAt: r.resolvedAt,
    messages: r.messages
      .filter((m) => staff || !m.internal)
      .map((m) => ({ id: m.id, from: m.authorRole as "CUSTOMER" | "STAFF", body: m.body, internal: m.internal, at: m.createdAt, ...(staff ? { author: m.author.name ?? m.authorRole } : {}) })),
  };
}

function adminView(r: Row) {
  const { leftFils } = refundable(r);
  return {
    ...view(r, true),
    // Not everyone sets a profile name, so fall back to the name they gave for delivery.
    customer: { ...r.user, name: r.user.name ?? r.order.address.fullName },
    assignedTo: r.assignedTo,
    resolvedBy: r.resolvedBy,
    order: { number: r.order.number, status: r.order.status, paymentMethod: r.order.paymentMethod, totalFils: r.order.totalFils },
    refundableFils: leftFils,
  };
}

@Injectable()
export class DisputesService {
  constructor(
    private readonly db: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly refunds: RefundService,
  ) {}

  // ───────────────────────────── customer ─────────────────────────────

  async forOrder(userId: string, orderNumber: string) {
    const rows = await this.db.dispute.findMany({ where: { userId, order: { number: orderNumber } }, orderBy: { createdAt: "desc" }, include });
    return rows.map((r) => view(r, false));
  }

  async open(userId: string, orderNumber: string, input: z.infer<typeof openDisputeBody>) {
    const order = await this.db.order.findFirst({ where: { number: orderNumber, userId }, select: { id: true, number: true, status: true, placedAt: true } });
    if (!order) throw new NotFoundException("That order does not exist");
    if (!order.placedAt || order.status === "PENDING_PAYMENT" || order.status === "CANCELLED") {
      throw new ConflictException("You can only report a problem with an order that was placed and not cancelled");
    }
    if (Date.now() - order.placedAt.getTime() > DISPUTE_WINDOW_DAYS * 86_400_000) {
      throw new ConflictException(`Problems can be reported for ${DISPUTE_WINDOW_DAYS} days after the order was placed. Please contact support.`);
    }
    const created = await this.db.$transaction(async (tx) => {
      // One report at a time per order, so the thread stays in one place.
      await tx.$queryRaw`SELECT "id" FROM "Order" WHERE "id" = ${order.id} FOR UPDATE`;
      if (await tx.dispute.findFirst({ where: { orderId: order.id, status: { in: [...ACTIVE] } }, select: { id: true } })) {
        throw new ConflictException("You already have an open report on this order. Add to it instead.");
      }
      const d = await this.createWithNumber(tx, { orderId: order.id, userId, category: input.category, description: input.description });
      await this.notifications.toUser(tx, userId, { name: "DISPUTE_OPENED", orderNumber: order.number, disputeNumber: d.number }, `dispute-open:${d.id}`);
      return d;
    });
    return view(await this.load(created.number), false);
  }

  private async createWithNumber(tx: Tx, data: { orderId: string; userId: string; category: string; description: string }) {
    for (let attempt = 0; ; attempt++) {
      const number = `DP-${randomInt(100_000, 1_000_000)}`;
      if (!(await tx.dispute.findUnique({ where: { number }, select: { id: true } }))) return tx.dispute.create({ data: { ...data, number } });
      if (attempt > 5) throw new ConflictException("Please try again");
    }
  }

  async customerMessage(userId: string, number: string, body: string) {
    const d = await this.db.dispute.findFirst({ where: { number, userId }, select: { id: true, status: true } });
    if (!d) throw new NotFoundException("Report not found");
    if (!ACTIVE.includes(d.status as (typeof ACTIVE)[number])) throw new ConflictException("This report is closed. You can open a new one if the problem is not solved.");
    await this.db.disputeMessage.create({ data: { disputeId: d.id, authorId: userId, authorRole: "CUSTOMER", body } });
    return view(await this.load(number), false);
  }

  // ───────────────────────────── staff ─────────────────────────────

  async list(q: z.infer<typeof adminDisputesQuery>) {
    const where: Prisma.DisputeWhereInput = {};
    if (q.status === "ACTIVE") where.status = { in: [...ACTIVE] };
    else if (q.status) where.status = q.status;
    if (q.q) {
      where.OR = [
        { number: { contains: q.q, mode: "insensitive" } },
        { order: { number: { contains: q.q, mode: "insensitive" } } },
        { user: { phone: { contains: q.q.replace(/\s+/g, "") } } },
        { user: { name: { contains: q.q, mode: "insensitive" } } },
      ];
    }
    const [total, rows] = await Promise.all([
      this.db.dispute.count({ where }),
      this.db.dispute.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (q.page - 1) * q.limit,
        take: q.limit,
        include: { order: { select: { number: true } }, user: { select: { name: true, phone: true } }, _count: { select: { messages: true } } },
      }),
    ]);
    return {
      total,
      page: q.page,
      limit: q.limit,
      items: rows.map((r) => ({
        number: r.number,
        orderNumber: r.order.number,
        category: r.category,
        status: r.status,
        outcome: r.outcome,
        customer: { name: r.user.name, phone: r.user.phone },
        messages: r._count.messages,
        createdAt: r.createdAt,
      })),
    };
  }

  async get(number: string) {
    return adminView(await this.load(number));
  }

  /** Staff reply (the customer is told) or an internal note (only staff see it). */
  async staffMessage(adminId: string, number: string, input: z.infer<typeof staffMessageBody>) {
    const d = await this.db.dispute.findUnique({ where: { number }, select: { id: true, status: true, order: { select: { number: true } }, userId: true } });
    if (!d) throw new NotFoundException("Report not found");
    if (!ACTIVE.includes(d.status as (typeof ACTIVE)[number]) && !input.internal) throw new ConflictException("This report is closed");
    await this.db.$transaction(async (tx) => {
      const msg = await tx.disputeMessage.create({ data: { disputeId: d.id, authorId: adminId, authorRole: "STAFF", body: input.body, internal: input.internal } });
      if (!input.internal) {
        // A first reply picks the report up.
        await tx.dispute.updateMany({ where: { id: d.id, status: "OPEN" }, data: { status: "UNDER_REVIEW", assignedToId: adminId } });
        await this.notifications.toUser(tx, d.userId, { name: "DISPUTE_REPLY", orderNumber: d.order.number, disputeNumber: number }, `dispute-reply:${msg.id}`);
      }
    });
    return this.get(number);
  }

  async startReview(adminId: string, number: string) {
    const r = await this.db.dispute.updateMany({ where: { number, status: "OPEN" }, data: { status: "UNDER_REVIEW", assignedToId: adminId } });
    if (r.count === 0) {
      const d = await this.db.dispute.findUnique({ where: { number }, select: { status: true } });
      if (!d) throw new NotFoundException("Report not found");
      throw new ConflictException("This report is already being handled or is closed");
    }
    await this.db.auditLog.create({ data: { actorId: adminId, action: "dispute.review_started", entityType: "Dispute", entityId: number } });
    return this.get(number);
  }

  /** Closes the report. A refund goes back to the customer through the same refund service as returns. */
  async resolve(adminId: string, number: string, input: z.infer<typeof resolveBody>) {
    const row = await this.load(number);
    if (!ACTIVE.includes(row.status as (typeof ACTIVE)[number])) throw new ConflictException("This report is already closed");
    const { paymentId, leftFils } = refundable(row);

    let refundFils = 0;
    if (input.outcome === "REFUND" || input.outcome === "PARTIAL_REFUND") {
      if (!paymentId || leftFils <= 0) throw new ConflictException("There is no paid amount left to refund on this order");
      refundFils = input.outcome === "REFUND" ? leftFils : Math.round((input.refundAed ?? 0) * 100);
      if (input.outcome === "PARTIAL_REFUND" && refundFils <= 0) throw new BadRequestException("Enter how much to refund");
      if (refundFils > leftFils) throw new ConflictException("That is more than is left to refund on this order");
    }

    await this.db.$transaction(async (tx) => {
      const claimed = await tx.dispute.updateMany({
        where: { id: row.id, status: { in: [...ACTIVE] } },
        data: {
          status: input.outcome === "NO_ACTION" ? "REJECTED" : "RESOLVED",
          outcome: input.outcome,
          refundFils,
          resolutionNote: input.note,
          resolvedById: adminId,
          resolvedAt: new Date(),
          assignedToId: row.assignedToId ?? adminId,
        },
      });
      if (claimed.count === 0) throw new ConflictException("This report was just updated. Please reload.");
      if (refundFils > 0 && paymentId) {
        await this.refunds.refund(tx, { paymentId, amountFils: refundFils, reason: `Report ${number}: ${input.note}`, idempotencyKey: `dispute-${row.id}` });
      }
      await this.notifications.toUser(tx, row.user.id, { name: "DISPUTE_RESOLVED", orderNumber: row.order.number, disputeNumber: number, outcome: input.outcome, refundFils, note: input.note }, `dispute-resolved:${row.id}`);
      await tx.auditLog.create({ data: { actorId: adminId, action: "dispute.resolved", entityType: "Dispute", entityId: row.id, after: { number, outcome: input.outcome, refundFils } } });
    });
    return this.get(number);
  }

  private async load(number: string): Promise<Row> {
    const row = await this.db.dispute.findUnique({ where: { number }, include });
    if (!row) throw new NotFoundException("Report not found");
    return row;
  }
}
