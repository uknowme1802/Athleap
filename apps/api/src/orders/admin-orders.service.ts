import { CouponsService } from "../coupons/coupons.service";
import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { OrderStatus, Prisma, SubOrderStatus } from "@prisma/client";
import { z } from "zod";
import { closeShipmentOnDelivery } from "../courier/shipment-sync";
import { labelled } from "../fraud/fraud.service";
import { InvoicesService } from "../invoices/invoices.service";
import { RefundService } from "../payments/refund.service";
import { NotificationsService } from "../notifications/notifications.service";
import { PrismaService } from "../prisma/prisma.service";
import { shipmentView } from "../courier/shipment.view";
import { CodConfirmationService } from "./cod-confirmation.service";
import { CancelReason, staffCancelReasonBody } from "./orders.dto";
import { orderInclude, OrdersService, view } from "./orders.service";

const page = {
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
};

export const adminOrdersQuery = z.object({
  status: z
    .enum(["PENDING_PAYMENT", "PLACED", "CONFIRMED", "PARTIALLY_SHIPPED", "SHIPPED", "DELIVERED", "CANCELLED", "REFUNDED"])
    .optional(),
  /** Only orders in this fraud-review state (REVIEW = waiting for a decision). */
  risk: z.enum(["REVIEW", "APPROVED", "REJECTED"]).optional(),
  /** Only cash on delivery orders still waiting for the customer to confirm. */
  cod: z.enum(["PENDING"]).optional(),
  /** Only orders with a customer cancellation request waiting for a decision. */
  cancel: z.enum(["REQUESTED"]).optional(),
  /** Order number, customer name or phone. */
  q: z.string().trim().max(60).optional(),
  ...page,
});

export const parcelStatusBody = z.object({
  status: z.enum(["ACCEPTED", "PACKED", "SHIPPED", "DELIVERED"]),
  carrier: z.string().trim().max(60).optional(),
  trackingNumber: z.string().trim().max(60).optional(),
});

export const riskDecisionBody = z.object({
  decision: z.enum(["approve", "reject"]),
  note: z.string().trim().max(300).optional(),
});

/** Staff must say why: category, issue and a description. */
export const cancelBody = staffCancelReasonBody;

export const cancellationDecisionBody = z.object({
  decision: z.enum(["approve", "reject"]),
  note: z.string().trim().max(300).optional(),
});

/** A parcel moves one step at a time. Cancelling is a separate action. */
const NEXT: Partial<Record<SubOrderStatus, SubOrderStatus>> = {
  PENDING: "ACCEPTED",
  ACCEPTED: "PACKED",
  PACKED: "SHIPPED",
  SHIPPED: "DELIVERED",
};

/** Orders that can still change. Cancelled, refunded, delivered and unpaid orders are left alone. */
const OPEN_ORDER: OrderStatus[] = ["PLACED", "CONFIRMED", "PARTIALLY_SHIPPED", "SHIPPED"];

/** The order's status follows its parcels (cancelled parcels do not count). */
export function orderStatusFromParcels(parcels: SubOrderStatus[]): OrderStatus {
  const live = parcels.filter((s) => s !== "CANCELLED");
  if (live.length === 0) return "CANCELLED";
  if (live.every((s) => s === "DELIVERED")) return "DELIVERED";
  if (live.every((s) => s === "SHIPPED" || s === "DELIVERED")) return "SHIPPED";
  if (live.some((s) => s === "SHIPPED" || s === "DELIVERED")) return "PARTIALLY_SHIPPED";
  if (live.some((s) => s === "ACCEPTED" || s === "PACKED")) return "CONFIRMED";
  return "PLACED";
}

/** What Athleap staff use to follow orders through packing, shipping and delivery, and to see how the marketplace is doing. */
@Injectable()
export class AdminOrdersService {
  constructor(
    private readonly db: PrismaService,
    private readonly invoices: InvoicesService,
    private readonly notifications: NotificationsService,
    private readonly orders: OrdersService,
    private readonly refunds: RefundService,
    private readonly coupons: CouponsService,
    private readonly cod: CodConfirmationService,
  ) {}

  async stats() {
    const [pendingSellers, pendingOffers, pendingBrandRequests, pendingReturns, heldOrders, courierAttention, cancelRequests, codToConfirm, openDisputes, byStatus, revenue, today] = await Promise.all([
      this.db.seller.count({ where: { status: "PENDING" } }),
      this.db.offer.count({ where: { status: "PENDING_REVIEW" } }),
      this.db.brandAuthorisation.count({ where: { approvedAt: null } }),
      // Requests waiting for a decision, and checked returns waiting for a refund.
      this.db.return.count({ where: { status: { in: ["REQUESTED", "RECEIVED"] } } }),
      this.db.order.count({ where: { riskStatus: "REVIEW", status: "PLACED" } }),
      this.db.shipment.count({ where: { status: { in: ["FAILED_ATTEMPT", "RETURNING", "RETURNED"] } } }),
      this.db.orderCancellation.count({ where: { status: "REQUESTED" } }),
      this.db.order.count({ where: { codConfirmation: "PENDING", status: "PLACED" } }),
      this.db.dispute.count({ where: { status: { in: ["OPEN", "UNDER_REVIEW"] } } }),
      this.db.order.groupBy({ by: ["status"], _count: { _all: true } }),
      this.db.order.aggregate({
        where: { status: { in: ["PLACED", "CONFIRMED", "PARTIALLY_SHIPPED", "SHIPPED", "DELIVERED"] } },
        _sum: { totalFils: true },
        _count: { _all: true },
      }),
      this.db.order.count({ where: { placedAt: { gte: startOfToday() }, status: { in: ["PLACED", "CONFIRMED", "PARTIALLY_SHIPPED", "SHIPPED", "DELIVERED"] } } }),
    ]);
    const orders: Record<string, number> = {};
    for (const r of byStatus) orders[r.status] = r._count._all;
    return {
      pending: { sellers: pendingSellers, listings: pendingOffers, brandRequests: pendingBrandRequests, returns: pendingReturns, heldOrders, courierAttention, cancelRequests, codToConfirm, disputes: openDisputes },
      orders,
      ordersToday: today,
      salesFils: revenue._sum.totalFils ?? 0,
      salesOrders: revenue._count._all,
    };
  }

  async list(q: { status?: OrderStatus; risk?: "REVIEW" | "APPROVED" | "REJECTED"; q?: string; page: number; limit: number; cancel?: "REQUESTED"; cod?: "PENDING" }) {
    const where: Prisma.OrderWhereInput = {};
    if (q.status) where.status = q.status;
    if (q.risk) where.riskStatus = q.risk;
    if (q.cancel) where.cancellation = { is: { status: q.cancel } };
    if (q.cod) where.codConfirmation = q.cod;
    if (q.q) {
      where.OR = [
        { number: { contains: q.q, mode: "insensitive" } },
        { user: { phone: { contains: q.q.replace(/\s+/g, "") } } },
        { user: { name: { contains: q.q, mode: "insensitive" } } },
        { address: { fullName: { contains: q.q, mode: "insensitive" } } },
      ];
    }
    const [total, rows] = await Promise.all([
      this.db.order.count({ where }),
      this.db.order.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (q.page - 1) * q.limit,
        take: q.limit,
        include: {
          address: { select: { fullName: true, phone: true, emirate: true } },
          cancellation: { select: { status: true } },
          subOrders: { select: { status: true, seller: { select: { businessName: true } } } },
        },
      }),
    ]);
    return {
      total,
      page: q.page,
      limit: q.limit,
      items: rows.map((o) => ({
        number: o.number,
        status: o.status,
        paymentMethod: o.paymentMethod,
        riskStatus: o.riskStatus,
        totalFils: o.totalFils,
        createdAt: o.createdAt,
        customer: { name: o.address.fullName, phone: o.address.phone, emirate: o.address.emirate },
        sellers: o.subOrders.map((s) => s.seller.businessName),
        parcels: o.subOrders.map((s) => s.status),
        cancelRequested: o.cancellation?.status === "REQUESTED",
        codPending: o.codConfirmation === "PENDING",
      })),
    };
  }

  async get(number: string) {
    const order = await this.find(number);
    const shipments = await this.db.shipment.findMany({
      where: { subOrderId: { in: order.subOrders.map((s) => s.id) } },
      include: { events: { orderBy: [{ occurredAt: "asc" }, { createdAt: "asc" }] } },
    });
    return this.detail(order, shipments);
  }

  /** Moves one parcel to its next step. Seller dashboards will do this themselves later; until then Athleap staff do. */
  async setParcelStatus(
    adminId: string | null, // null when the courier reports the update

    number: string,
    parcelId: string,
    input: { status: SubOrderStatus; carrier?: string; trackingNumber?: string },
  ) {
    const order = await this.find(number);
    if (!OPEN_ORDER.includes(order.status)) {
      throw new ConflictException(`This order is ${order.status.toLowerCase().replace(/_/g, " ")} and can no longer be updated`);
    }
    if (order.riskStatus === "REVIEW") throw new ConflictException("This order is held for a fraud check. Approve it before preparing the parcels.");
    if (order.cancellation?.status === "REQUESTED") throw new ConflictException("The customer asked to cancel this order. Approve or reject the request before preparing the parcels.");
    if (order.codConfirmation === "PENDING") throw new ConflictException("This cash on delivery order is not confirmed yet. Confirm it with the customer before preparing the parcels.");
    const parcel = order.subOrders.find((s) => s.id === parcelId);
    if (!parcel) throw new NotFoundException("That parcel is not part of this order");
    if (NEXT[parcel.status] !== input.status) {
      const next = NEXT[parcel.status];
      throw new ConflictException(
        next
          ? `This parcel is ${parcel.status.toLowerCase()}. The next step is ${next.toLowerCase()}.`
          : `This parcel is ${parcel.status.toLowerCase()} and cannot move on.`,
      );
    }
    if (input.status === "SHIPPED" && !input.carrier) throw new ConflictException("Enter the carrier before marking a parcel as shipped");

    await this.db.$transaction(async (tx) => {
      const now = new Date();
      // The status condition stops two staff members from clashing on the same parcel.
      const moved = await tx.subOrder.updateMany({
        where: { id: parcel.id, status: parcel.status },
        data: {
          status: input.status,
          ...(input.status === "SHIPPED" ? { shippedAt: now, carrier: input.carrier, trackingNumber: input.trackingNumber || null } : {}),
          ...(input.status === "DELIVERED" ? { deliveredAt: now } : {}),
        },
      });
      if (moved.count === 0) throw new ConflictException("Someone else just updated this parcel. Please reload.");
      // The tax invoice is issued when the goods leave, in the same step so it cannot be missed.
      if (input.status === "SHIPPED") await this.invoices.issueForParcel(tx, parcel.id);
      if (input.status === "SHIPPED") {
        await this.notifications.toUser(
          tx,
          order.userId,
          { name: "ORDER_SHIPPED", orderNumber: order.number, seller: parcel.seller.businessName, carrier: input.carrier ?? null, trackingNumber: input.trackingNumber || null },
          `shipped:${parcel.id}`,
        );
      }
      if (input.status === "DELIVERED") {
        await closeShipmentOnDelivery(tx, parcel.id, now);
        await this.notifications.toUser(tx, order.userId, { name: "ORDER_DELIVERED", orderNumber: order.number, seller: parcel.seller.businessName }, `delivered:${parcel.id}`);
      }

      const all = await tx.subOrder.findMany({ where: { orderId: order.id }, select: { status: true } });
      const next = orderStatusFromParcels(all.map((s) => s.status));
      if (next !== order.status) {
        await tx.order.update({ where: { id: order.id }, data: { status: next } });
        await tx.orderStatusHistory.create({
          data: { orderId: order.id, status: next, note: `${parcel.seller.businessName}: ${input.status.toLowerCase()}` },
        });
      }
      // Cash is collected by the courier on delivery, so the order is paid once everything is delivered.
      if (next === "DELIVERED" && order.paymentMethod === "CASH_ON_DELIVERY") {
        await tx.payment.updateMany({ where: { orderId: order.id, status: "PENDING" }, data: { status: "PAID" } });
      }
      await tx.auditLog.create({
        data: {
          actorId: adminId,
          action: "order.parcel_status_changed",
          entityType: "SubOrder",
          entityId: parcel.id,
          before: { status: parcel.status },
          after: { status: input.status, carrier: input.carrier ?? null, trackingNumber: input.trackingNumber ?? null },
        },
      });
    });
    return this.get(number);
  }

  /** Staff decide an order held by the fraud rules: approve lets it proceed (sellers are told now), reject cancels it and restocks. */
  async decideRisk(adminId: string, number: string, input: { decision: "approve" | "reject"; note?: string }) {
    const order = await this.find(number);
    if (order.riskStatus !== "REVIEW") throw new ConflictException("This order is not waiting for a fraud check");
    if (!OPEN_ORDER.includes(order.status)) throw new ConflictException("This order is no longer open");
    if (input.decision === "approve") {
      await this.db.$transaction(async (tx) => {
        const flipped = await tx.order.updateMany({ where: { id: order.id, riskStatus: "REVIEW" }, data: { riskStatus: "APPROVED" } });
        if (flipped.count === 0) throw new ConflictException("This order was just updated. Please reload.");
        await tx.orderStatusHistory.create({ data: { orderId: order.id, status: order.status, note: input.note ? `Fraud check passed: ${input.note}` : "Fraud check passed" } });
        await this.orders.notifySellers(tx, order.id);
        await tx.auditLog.create({
          data: { actorId: adminId, action: "fraud.order_approved", entityType: "Order", entityId: order.id, before: { riskStatus: "REVIEW", reasons: order.riskReasons }, after: { riskStatus: "APPROVED", note: input.note ?? null } },
        });
      });
    } else {
      if (!["PLACED", "CONFIRMED"].includes(order.status) || order.subOrders.some((s) => s.status === "SHIPPED" || s.status === "DELIVERED")) {
        throw new ConflictException("Only orders that have not been shipped can be rejected");
      }
      const note = input.note ?? "We could not verify this order";
      await this.db.$transaction(async (tx) => {
        await this.cancelInTx(tx, adminId, order, note, true);
        await this.saveAdminCancellation(tx, order, adminId, { category: "Risk and compliance", issue: "Suspected fraud", description: note });
      });
    }
    return this.get(number);
  }

  /** Cancels an order that has not left the warehouse and puts its stock back. An order paid online is refunded in full. Staff must give a reason. */
  async cancel(adminId: string, number: string, input: CancelReason) {
    const order = await this.find(number);
    this.assertCancellable(order);
    await this.db.$transaction(async (tx) => {
      await this.cancelInTx(tx, adminId, order, input.description);
      await this.saveAdminCancellation(tx, order, adminId, input);
    });
    return this.get(number);
  }

  /** A customer asked to cancel a placed order: staff approve (the order is cancelled and refunded) or reject (it carries on). */
  async decideCancellation(adminId: string, number: string, input: z.infer<typeof cancellationDecisionBody>) {
    const order = await this.find(number);
    if (order.cancellation?.status !== "REQUESTED") throw new ConflictException("There is no cancellation request waiting on this order");
    if (input.decision === "approve") {
      this.assertCancellable(order);
      await this.db.$transaction(async (tx) => {
        await this.cancelInTx(tx, adminId, order, null, false, true);
        await tx.orderCancellation.update({ where: { orderId: order.id }, data: { status: "APPROVED", decidedById: adminId, decidedAt: new Date(), decisionNote: input.note ?? null } });
      });
    } else {
      await this.db.$transaction(async (tx) => {
        const r = await tx.orderCancellation.updateMany({ where: { orderId: order.id, status: "REQUESTED" }, data: { status: "REJECTED", decidedById: adminId, decidedAt: new Date(), decisionNote: input.note ?? null } });
        if (r.count === 0) throw new ConflictException("This request was just updated. Please reload.");
        await tx.orderStatusHistory.create({ data: { orderId: order.id, status: order.status, note: input.note ? `Cancellation request declined: ${input.note}` : "Cancellation request declined" } });
        await tx.auditLog.create({ data: { actorId: adminId, action: "order.cancellation_rejected", entityType: "Order", entityId: order.id, after: { note: input.note ?? null } } });
      });
    }
    return this.get(number);
  }

  private assertCancellable(order: Awaited<ReturnType<AdminOrdersService["find"]>>) {
    if (!["PLACED", "CONFIRMED"].includes(order.status) || order.subOrders.some((s) => s.status === "SHIPPED" || s.status === "DELIVERED")) {
      throw new ConflictException("Only orders that have not been shipped can be cancelled");
    }
  }

  /** Keeps a record of why staff cancelled. If the customer had asked first, their request is marked approved instead of overwritten. */
  private async saveAdminCancellation(tx: Prisma.TransactionClient, order: { id: string; cancellation: { status: string } | null }, adminId: string, r: CancelReason) {
    if (order.cancellation?.status === "REQUESTED") {
      await tx.orderCancellation.update({
        where: { orderId: order.id },
        data: { status: "APPROVED", decidedById: adminId, decidedAt: new Date(), decisionNote: `${r.issue}. ${r.description}` },
      });
      return;
    }
    const data = { source: "ADMIN" as const, status: "APPROVED" as const, category: r.category, issue: r.issue, description: r.description, requestedById: adminId, decidedById: adminId, decidedAt: new Date(), decisionNote: null };
    await tx.orderCancellation.upsert({ where: { orderId: order.id }, create: { orderId: order.id, ...data }, update: data });
  }

  /** The cancel steps, shared by a plain cancel and by rejecting an order held for a fraud check. */
  private async cancelInTx(tx: Prisma.TransactionClient, adminId: string, order: Awaited<ReturnType<AdminOrdersService["find"]>>, reason: string | null, risk = false, byCustomer = false) {
      const flipped = await tx.order.updateMany({ where: { id: order.id, status: order.status }, data: { status: "CANCELLED", ...(risk ? { riskStatus: "REJECTED" } : {}) } });
      if (flipped.count === 0) throw new ConflictException("This order was just updated. Please reload.");
      const items = await tx.orderItem.findMany({
        where: { subOrder: { orderId: order.id } },
        orderBy: { offerId: "asc" },
        select: { offerId: true, quantity: true },
      });
      for (const i of items) {
        await tx.$executeRaw`UPDATE "Offer" SET "stock" = "stock" + ${i.quantity} WHERE "id" = ${i.offerId}`;
      }
      await tx.subOrder.updateMany({ where: { orderId: order.id }, data: { status: "CANCELLED" } });
      await tx.payment.updateMany({ where: { orderId: order.id, status: "PENDING" }, data: { status: "FAILED" } });
      await this.coupons.release(tx, order.id);
      // Paid online: the customer gets everything back, delivery included, since nothing was shipped.
      const paid = order.payments.find((p) => p.method !== "CASH_ON_DELIVERY" && p.status === "PAID");
      if (paid) await this.refunds.refund(tx, { paymentId: paid.id, amountFils: paid.amountFils, reason: byCustomer ? "Cancelled at the customer's request" : reason ? `Order cancelled: ${reason}` : "Order cancelled by Athleap", idempotencyKey: `cancel-${order.id}` });
      await tx.orderStatusHistory.create({
        data: { orderId: order.id, status: "CANCELLED", note: byCustomer ? "Cancelled at the customer's request" : reason ? `Cancelled by Athleap: ${reason}` : "Cancelled by Athleap" },
      });
      await this.notifications.toUser(tx, order.userId, { name: "ORDER_CANCELLED", orderNumber: order.number, byStaff: !byCustomer, reason: reason ?? null, ...(paid ? { refundFils: paid.amountFils } : {}) }, `cancelled:${order.id}`);
      await tx.auditLog.create({
        data: {
          actorId: adminId,
          action: "order.cancelled",
          entityType: "Order",
          entityId: order.id,
          before: { status: order.status },
          after: { status: "CANCELLED", reason: reason ?? null, ...(risk ? { riskStatus: "REJECTED" } : {}) },
        },
      });
  }

  private async find(number: string) {
    const order = await this.db.order.findUnique({
      where: { number },
      include: {
        ...orderInclude,
        cancellation: { include: { requestedBy: { select: { id: true, name: true, phone: true, email: true, role: true } }, decidedBy: { select: { id: true, name: true, phone: true, email: true, role: true } } } },
        user: { select: { id: true, name: true, phone: true, email: true } },
        payments: true,
      },
    });
    if (!order) throw new NotFoundException("Order not found");
    return order;
  }

  private detail(o: Awaited<ReturnType<AdminOrdersService["find"]>>, shipments: (Parameters<typeof shipmentView>[0] & { subOrderId: string })[] = []) {
    const v = view(o);
    return {
      ...v,
      customer: { id: o.user.id, name: o.user.name, phone: o.user.phone, email: o.user.email },
      // Who asked, who decided: the ids and account details of both, for the audit trail.
      cancellation: o.cancellation
        ? { ...v.cancellation!, category: o.cancellation.category, issue: o.cancellation.issue, requestedBy: o.cancellation.requestedBy, decidedBy: o.cancellation.decidedBy }
        : null,
      risk: { status: o.riskStatus, reasons: labelled(o.riskReasons) },
      cod:
        o.codConfirmation === "NOT_REQUIRED"
          ? null
          : { status: o.codConfirmation, codesSent: o.codCodesSent, wrongCodes: o.codCodeFailures, callAttempts: o.codCallAttempts, confirmedAt: o.codConfirmedAt, confirmedVia: o.codConfirmedVia },
      payments: o.payments.map((p) => ({ method: p.method, status: p.status, amountFils: p.amountFils })),
      // view() lists parcels in the same order as the rows, so the ids line up.
      parcels: v.parcels.map((p, i) => {
        const sh = shipments.find((x) => x.subOrderId === o.subOrders[i]!.id);
        return { ...p, id: o.subOrders[i]!.id, shipment: sh ? { ...shipmentView(sh), canSimulate: process.env.NODE_ENV !== "production" || process.env.ALLOW_FAKE_COURIER === "true" } : null };
      }),
    };
  }
}

function startOfToday() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}
