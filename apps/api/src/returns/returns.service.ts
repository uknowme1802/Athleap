import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from "@nestjs/common";
import { Prisma, ReturnStatus } from "@prisma/client";
import { canStillReturn, returnDeadline } from "@looma/shared";
import { InvoicesService } from "../invoices/invoices.service";
import { NotificationsService } from "../notifications/notifications.service";
import { PrismaService } from "../prisma/prisma.service";
import { SearchIndexer } from "../search/search.indexer";

type Tx = Prisma.TransactionClient;

const returnInclude = {
  subOrder: {
    select: {
      id: true,
      order: { select: { number: true, user: { select: { name: true, phone: true } }, address: { select: { fullName: true } } } },
      seller: { select: { slug: true, businessName: true } },
    },
  },
  items: { orderBy: { id: "asc" }, include: { orderItem: { select: { offerId: true, titleSnapshot: true, unitPriceFils: true, quantity: true } } } },
  refunds: { orderBy: { createdAt: "asc" } },
} satisfies Prisma.ReturnInclude;
type ReturnRow = Prisma.ReturnGetPayload<{ include: typeof returnInclude }>;

/** Money owed for the items that passed the check. */
const dueFils = (r: ReturnRow) => r.items.reduce((sum, i) => sum + (i.acceptedQuantity ?? 0) * i.orderItem.unitPriceFils, 0);
const refundedFils = (r: ReturnRow) => r.refunds.filter((f) => f.status === "COMPLETED").reduce((n, f) => n + f.amountFils, 0);

function customerView(r: ReturnRow) {
  return {
    id: r.id,
    orderNumber: r.subOrder.order.number,
    seller: r.subOrder.seller.businessName,
    status: r.status,
    reason: r.reason,
    note: r.note,
    decisionNote: r.decisionNote,
    createdAt: r.createdAt,
    items: r.items.map((i) => ({
      title: i.orderItem.titleSnapshot,
      quantity: i.quantity,
      // Known once Looma has checked the items.
      acceptedQuantity: r.receivedAt ? i.acceptedQuantity : null,
    })),
    refundFils: refundedFils(r),
  };
}

function adminView(r: ReturnRow) {
  return {
    ...customerView(r),
    inspectionNote: r.inspectionNote,
    receivedAt: r.receivedAt,
    // Not everyone sets a profile name, so fall back to the name they gave for delivery.
    customer: { name: r.subOrder.order.user.name ?? r.subOrder.order.address.fullName, phone: r.subOrder.order.user.phone },
    sellerSlug: r.subOrder.seller.slug,
    dueFils: dueFils(r),
    items: r.items.map((i) => ({
      id: i.id,
      title: i.orderItem.titleSnapshot,
      unitPriceFils: i.orderItem.unitPriceFils,
      quantity: i.quantity,
      acceptedQuantity: i.acceptedQuantity,
      restock: i.restock,
    })),
    refunds: r.refunds.map((f) => ({ id: f.id, amountFils: f.amountFils, status: f.status, reason: f.reason, completedAt: f.completedAt })),
  };
}

/** Return requests from customers, and what Looma staff do with them: decide, collect, check, refund. */
@Injectable()
export class ReturnsService {
  private readonly log = new Logger(ReturnsService.name);

  constructor(
    private readonly db: PrismaService,
    private readonly search: SearchIndexer,
    private readonly invoices: InvoicesService,
    private readonly notifications: NotificationsService,
  ) {}

  // ───────────────────────────────── customers ─────────────────────────────────

  async request(
    userId: string,
    input: { orderNumber: string; reason: string; note?: string; items: { offerId: string; quantity: number }[] },
  ) {
    const order = await this.db.order.findFirst({
      where: { number: input.orderNumber, userId },
      include: { subOrders: { include: { items: true } } },
    });
    if (!order) throw new NotFoundException("That order does not exist");

    // Every requested item must be in this order, and all from the same seller's parcel.
    const found = input.items.map((want) => {
      for (const s of order.subOrders) {
        const item = s.items.find((i) => i.offerId === want.offerId);
        if (item) return { parcel: s, item, quantity: want.quantity };
      }
      throw new BadRequestException("One of those items is not part of this order");
    });
    const parcel = found[0]!.parcel;
    if (found.some((f) => f.parcel.id !== parcel.id)) {
      throw new BadRequestException("Items from different sellers are returned separately. Send one request per seller.");
    }
    if (parcel.status !== "DELIVERED") throw new ConflictException("Only delivered items can be returned");
    if (!canStillReturn(parcel.deliveredAt)) {
      throw new ConflictException(`The 14-day return period ended on ${returnDeadline(parcel.deliveredAt!).toISOString().slice(0, 10)}`);
    }

    const created = await this.db.$transaction(async (tx) => {
      // Lock the parcel so two requests at once cannot return the same item twice.
      await tx.$queryRaw`SELECT "id" FROM "SubOrder" WHERE "id" = ${parcel.id} FOR UPDATE`;
      const already = await tx.returnItem.groupBy({
        by: ["orderItemId"],
        where: { orderItemId: { in: found.map((f) => f.item.id) }, return: { status: { not: "REJECTED" } } },
        _sum: { quantity: true },
      });
      const used = new Map(already.map((a) => [a.orderItemId, a._sum.quantity ?? 0]));
      for (const f of found) {
        const left = f.item.quantity - (used.get(f.item.id) ?? 0);
        if (f.quantity > left) {
          throw new ConflictException(
            left === 0 ? `"${f.item.titleSnapshot}" has already been returned` : `You can return at most ${left} of "${f.item.titleSnapshot}"`,
          );
        }
      }
      const made = await tx.return.create({
        data: {
          subOrderId: parcel.id,
          userId,
          reason: input.reason,
          note: input.note || null,
          items: { create: found.map((f) => ({ orderItemId: f.item.id, quantity: f.quantity })) },
        },
        include: returnInclude,
      });
      await this.notifications.toUser(tx, userId, { name: "RETURN_REQUESTED", orderNumber: order.number }, `return-requested:${made.id}`);
      return made;
    });
    return customerView(created);
  }

  async listMine(userId: string, q: { orderNumber?: string; page: number; limit: number }) {
    const where: Prisma.ReturnWhereInput = { userId, ...(q.orderNumber ? { subOrder: { order: { number: q.orderNumber } } } : {}) };
    const [total, rows] = await Promise.all([
      this.db.return.count({ where }),
      this.db.return.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (q.page - 1) * q.limit,
        take: q.limit,
        include: returnInclude,
      }),
    ]);
    return { total, page: q.page, limit: q.limit, items: rows.map(customerView) };
  }

  async getMine(userId: string, id: string) {
    const r = await this.db.return.findFirst({ where: { id, userId }, include: returnInclude });
    if (!r) throw new NotFoundException("That return does not exist");
    return customerView(r);
  }

  // ─────────────────────────────────── staff ───────────────────────────────────

  async list(q: { status?: ReturnStatus; q?: string; page: number; limit: number }) {
    const where: Prisma.ReturnWhereInput = {};
    if (q.status) where.status = q.status;
    if (q.q) {
      where.OR = [
        { subOrder: { order: { number: { contains: q.q, mode: "insensitive" } } } },
        { subOrder: { order: { user: { phone: { contains: q.q.replace(/\s+/g, "") } } } } },
        { subOrder: { order: { user: { name: { contains: q.q, mode: "insensitive" } } } } },
      ];
    }
    const [total, rows] = await Promise.all([
      this.db.return.count({ where }),
      this.db.return.findMany({
        where,
        // Waiting requests first, then newest.
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (q.page - 1) * q.limit,
        take: q.limit,
        include: returnInclude,
      }),
    ]);
    return { total, page: q.page, limit: q.limit, items: rows.map(adminView) };
  }

  async get(id: string) {
    return adminView(await this.find(id));
  }

  async decide(adminId: string, id: string, input: { decision: "APPROVE" | "REJECT"; note?: string }) {
    const to: ReturnStatus = input.decision === "APPROVE" ? "APPROVED" : "REJECTED";
    await this.move(adminId, id, ["REQUESTED"], to, { decisionNote: input.note || null }, "return.decided", (tx, ret) =>
      this.notifications.toUser(
        tx,
        ret.userId,
        input.decision === "APPROVE"
          ? { name: "RETURN_APPROVED", orderNumber: ret.subOrder.order.number, note: input.note || null }
          : { name: "RETURN_REJECTED", orderNumber: ret.subOrder.order.number, note: input.note || null },
        `return-decided:${id}`,
      ),
    );
    return this.get(id);
  }

  async markPickedUp(adminId: string, id: string) {
    await this.move(adminId, id, ["APPROVED"], "PICKED_UP", {}, "return.picked_up");
    return this.get(id);
  }

  /**
   * Checks the returned items. Each line says how many are accepted and whether they go back on
   * sale. If nothing is accepted the return is rejected and nothing is refunded.
   */
  async receive(
    adminId: string,
    id: string,
    input: { items: { returnItemId: string; acceptedQuantity: number; restock: boolean }[]; note?: string },
  ) {
    const ret = await this.find(id);
    if (ret.status !== "APPROVED" && ret.status !== "PICKED_UP") {
      throw new ConflictException(`This return is ${humanise(ret.status)}. Items can only be checked once the return is approved.`);
    }
    const byId = new Map(ret.items.map((i) => [i.id, i]));
    if (input.items.length !== ret.items.length || new Set(input.items.map((i) => i.returnItemId)).size !== ret.items.length) {
      throw new BadRequestException("Check every item in the return, once each");
    }
    for (const line of input.items) {
      const item = byId.get(line.returnItemId);
      if (!item) throw new BadRequestException("One of those items is not part of this return");
      if (line.acceptedQuantity > item.quantity) {
        throw new BadRequestException(`You cannot accept more than ${item.quantity} of "${item.orderItem.titleSnapshot}"`);
      }
    }
    const accepted = input.items.reduce((n, i) => n + i.acceptedQuantity, 0);
    const to: ReturnStatus = accepted === 0 ? "REJECTED" : "RECEIVED";

    const restocked: string[] = [];
    await this.db.$transaction(async (tx) => {
      const moved = await tx.return.updateMany({
        where: { id, status: ret.status },
        data: { status: to, receivedAt: new Date(), inspectionNote: input.note || null },
      });
      if (moved.count === 0) throw new ConflictException("Someone else just updated this return. Please reload.");
      for (const line of [...input.items].sort((a, b) => a.returnItemId.localeCompare(b.returnItemId))) {
        const item = byId.get(line.returnItemId)!;
        const back = line.restock && line.acceptedQuantity > 0;
        await tx.returnItem.update({ where: { id: item.id }, data: { acceptedQuantity: line.acceptedQuantity, restock: back } });
        if (back) {
          await tx.$executeRaw`UPDATE "Offer" SET "stock" = "stock" + ${line.acceptedQuantity} WHERE "id" = ${item.orderItem.offerId}`;
          restocked.push(item.orderItem.offerId);
        }
      }
      await this.audit(tx, adminId, "return.received", id, { status: ret.status }, { status: to, accepted, restocked: restocked.length });
    });
    await this.touchSearch(restocked);
    return this.get(id);
  }

  /**
   * Records the refund for the accepted items (delivery and cash on delivery fees are not
   * refunded). With cash on delivery the customer is paid by bank transfer; record it here once
   * it has been sent. Online payments will go through the payment provider when it is connected.
   */
  async refund(adminId: string, id: string, input: { amountFils?: number; note?: string }) {
    const ret = await this.find(id);
    if (ret.status !== "RECEIVED") throw new ConflictException(`This return is ${humanise(ret.status)}. A refund can only follow a check of the items.`);
    const due = dueFils(ret);
    const amount = input.amountFils ?? due;
    if (amount > due) throw new BadRequestException(`The most that can be refunded for the accepted items is ${due / 100} AED`);

    const orderRow = await this.db.order.findFirstOrThrow({
      where: { number: ret.subOrder.order.number },
      include: { payments: true, subOrders: { include: { items: { include: { returnItems: { include: { return: { select: { status: true } } } } } } } } },
    });
    const payment = orderRow.payments.find((p) => p.status === "PAID" || p.status === "PARTIALLY_REFUNDED");
    if (!payment) throw new ConflictException("This order has no payment to refund yet");

    await this.db.$transaction(async (tx) => {
      const moved = await tx.return.updateMany({ where: { id, status: "RECEIVED" }, data: { status: "REFUNDED" } });
      if (moved.count === 0) throw new ConflictException("Someone else just updated this return. Please reload.");

      // Lock the payment so two refunds at once cannot pay out more than the customer paid.
      await tx.$queryRaw`SELECT "id" FROM "Payment" WHERE "id" = ${payment.id} FOR UPDATE`;
      const prior = await tx.refund.aggregate({ where: { paymentId: payment.id, status: { in: ["PENDING", "COMPLETED"] } }, _sum: { amountFils: true } });
      const total = (prior._sum.amountFils ?? 0) + amount;
      if (total > payment.amountFils) throw new ConflictException("That would refund more than the customer paid");

      const refund = await tx.refund.create({
        data: {
          paymentId: payment.id,
          returnId: id,
          amountFils: amount,
          status: "COMPLETED",
          completedAt: new Date(),
          reason: input.note || `Return ${id}`,
        },
      });
      await tx.payment.update({ where: { id: payment.id }, data: { status: total >= payment.amountFils ? "REFUNDED" : "PARTIALLY_REFUNDED" } });
      // A refund of goods is recorded for VAT purposes with a credit note against the original invoice.
      await this.invoices.issueCreditNote(tx, refund.id);
      await this.notifications.toUser(
        tx,
        ret.userId,
        { name: "RETURN_REFUNDED", orderNumber: ret.subOrder.order.number, amountFils: amount, cod: orderRow.paymentMethod === "CASH_ON_DELIVERY" },
        `return-refunded:${refund.id}`,
      );

      // Parcels whose items have all been returned are marked returned; if that is every parcel, so is the order.
      // Accepted quantities are stored when the items are checked, so this return counts too.
      const returnedQty = (item: (typeof orderRow.subOrders)[number]["items"][number]) =>
        item.returnItems
          .filter((r) => r.returnId === id || r.return.status === "REFUNDED")
          .reduce((n, r) => n + (r.acceptedQuantity ?? 0), 0);
      const parcelDone = (s: (typeof orderRow.subOrders)[number]) => s.items.every((i) => returnedQty(i) >= i.quantity);
      const done = orderRow.subOrders.filter(parcelDone);
      for (const s of done) await tx.subOrder.updateMany({ where: { id: s.id, status: "DELIVERED" }, data: { status: "RETURNED" } });
      if (done.length > 0 && done.length === orderRow.subOrders.filter((s) => s.status !== "CANCELLED").length) {
        await tx.order.update({ where: { id: orderRow.id }, data: { status: "REFUNDED" } });
        await tx.orderStatusHistory.create({ data: { orderId: orderRow.id, status: "REFUNDED", note: "All items returned and refunded" } });
      }
      await this.audit(tx, adminId, "return.refunded", id, { status: "RECEIVED" }, { status: "REFUNDED", amountFils: amount, due });
    });
    return this.get(id);
  }

  // ───────────────────────────────── internals ─────────────────────────────────

  private async find(id: string) {
    const r = await this.db.return.findUnique({ where: { id }, include: returnInclude });
    if (!r) throw new NotFoundException("Return not found");
    return r;
  }

  /** Moves a return from one of `from` to `to`; the condition stops two staff members clashing. */
  private async move(
    adminId: string,
    id: string,
    from: ReturnStatus[],
    to: ReturnStatus,
    data: Prisma.ReturnUpdateManyMutationInput,
    action: string,
    /** Runs in the same transaction, for example to queue a message. */
    inTx?: (tx: Tx, ret: ReturnRow) => Promise<void>,
  ) {
    const current = await this.find(id);
    if (!from.includes(current.status)) {
      throw new ConflictException(`This return is already ${humanise(current.status)}`);
    }
    await this.db.$transaction(async (tx) => {
      const res = await tx.return.updateMany({ where: { id, status: current.status }, data: { status: to, ...data } });
      if (res.count === 0) throw new ConflictException("Someone else just updated this return. Please reload.");
      await this.audit(tx, adminId, action, id, { status: current.status }, { status: to, note: data.decisionNote ?? null });
      if (inTx) await inTx(tx, current);
    });
  }

  private audit(tx: Tx, actorId: string, action: string, entityId: string, before: unknown, after: unknown) {
    return tx.auditLog.create({
      data: {
        actorId,
        action,
        entityType: "Return",
        entityId,
        before: before as Prisma.InputJsonValue,
        after: after as Prisma.InputJsonValue,
      },
    });
  }

  private async touchSearch(offerIds: string[]) {
    if (offerIds.length === 0) return;
    try {
      await this.search.queueOffers(offerIds);
    } catch (e) {
      this.log.warn(`Could not queue search update: ${e}`);
    }
  }
}

const humanise = (s: string) => s.toLowerCase().replace(/_/g, " ");
