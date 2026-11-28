import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { OrderStatus, Prisma, SubOrderStatus } from "@prisma/client";
import { z } from "zod";
import { InvoicesService } from "../invoices/invoices.service";
import { NotificationsService } from "../notifications/notifications.service";
import { PrismaService } from "../prisma/prisma.service";
import { orderInclude, view } from "./orders.service";

const page = {
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
};

export const adminOrdersQuery = z.object({
  status: z
    .enum(["PENDING_PAYMENT", "PLACED", "CONFIRMED", "PARTIALLY_SHIPPED", "SHIPPED", "DELIVERED", "CANCELLED", "REFUNDED"])
    .optional(),
  /** Order number, customer name or phone. */
  q: z.string().trim().max(60).optional(),
  ...page,
});

export const parcelStatusBody = z.object({
  status: z.enum(["ACCEPTED", "PACKED", "SHIPPED", "DELIVERED"]),
  carrier: z.string().trim().max(60).optional(),
  trackingNumber: z.string().trim().max(60).optional(),
});

export const cancelBody = z.object({ reason: z.string().trim().max(300).optional() });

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
  ) {}

  async stats() {
    const [pendingSellers, pendingOffers, pendingBrandRequests, pendingReturns, byStatus, revenue, today] = await Promise.all([
      this.db.seller.count({ where: { status: "PENDING" } }),
      this.db.offer.count({ where: { status: "PENDING_REVIEW" } }),
      this.db.brandAuthorisation.count({ where: { approvedAt: null } }),
      // Requests waiting for a decision, and checked returns waiting for a refund.
      this.db.return.count({ where: { status: { in: ["REQUESTED", "RECEIVED"] } } }),
      this.db.order.groupBy({ by: ["status"], _count: { _all: true } }),
      this.db.order.aggregate({
        where: { status: { in: ["PLACED", "CONFIRMED", "PARTIALLY_SHIPPED", "SHIPPED", "DELIVERED"] } },
        _sum: { totalFils: true },
        _count: { _all: true },
      }),
      this.db.order.count({ where: { placedAt: { gte: startOfToday() } } }),
    ]);
    const orders: Record<string, number> = {};
    for (const r of byStatus) orders[r.status] = r._count._all;
    return {
      pending: { sellers: pendingSellers, listings: pendingOffers, brandRequests: pendingBrandRequests, returns: pendingReturns },
      orders,
      ordersToday: today,
      salesFils: revenue._sum.totalFils ?? 0,
      salesOrders: revenue._count._all,
    };
  }

  async list(q: { status?: OrderStatus; q?: string; page: number; limit: number }) {
    const where: Prisma.OrderWhereInput = {};
    if (q.status) where.status = q.status;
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
        totalFils: o.totalFils,
        createdAt: o.createdAt,
        customer: { name: o.address.fullName, phone: o.address.phone, emirate: o.address.emirate },
        sellers: o.subOrders.map((s) => s.seller.businessName),
        parcels: o.subOrders.map((s) => s.status),
      })),
    };
  }

  async get(number: string) {
    return this.detail(await this.find(number));
  }

  /** Moves one parcel to its next step. Seller dashboards will do this themselves later; until then Athleap staff do. */
  async setParcelStatus(
    adminId: string,
    number: string,
    parcelId: string,
    input: { status: SubOrderStatus; carrier?: string; trackingNumber?: string },
  ) {
    const order = await this.find(number);
    if (!OPEN_ORDER.includes(order.status)) {
      throw new ConflictException(`This order is ${order.status.toLowerCase().replace(/_/g, " ")} and can no longer be updated`);
    }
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

  /**
   * Cancels an order that has not left the warehouse and puts its stock back. Paid online orders
   * need a refund, which arrives with the payment gateway, so they are refused for now.
   */
  async cancel(adminId: string, number: string, reason?: string) {
    const order = await this.find(number);
    if (order.paymentMethod !== "CASH_ON_DELIVERY") {
      throw new ConflictException("Orders paid online need a refund, which is not available yet");
    }
    if (!["PLACED", "CONFIRMED"].includes(order.status) || order.subOrders.some((s) => s.status === "SHIPPED" || s.status === "DELIVERED")) {
      throw new ConflictException("Only orders that have not been shipped can be cancelled");
    }
    await this.db.$transaction(async (tx) => {
      const flipped = await tx.order.updateMany({ where: { id: order.id, status: order.status }, data: { status: "CANCELLED" } });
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
      await tx.orderStatusHistory.create({
        data: { orderId: order.id, status: "CANCELLED", note: reason ? `Cancelled by Athleap: ${reason}` : "Cancelled by Athleap" },
      });
      await this.notifications.toUser(tx, order.userId, { name: "ORDER_CANCELLED", orderNumber: order.number, byStaff: true, reason: reason ?? null }, `cancelled:${order.id}`);
      await tx.auditLog.create({
        data: {
          actorId: adminId,
          action: "order.cancelled",
          entityType: "Order",
          entityId: order.id,
          before: { status: order.status },
          after: { status: "CANCELLED", reason: reason ?? null },
        },
      });
    });
    return this.get(number);
  }

  private async find(number: string) {
    const order = await this.db.order.findUnique({
      where: { number },
      include: { ...orderInclude, user: { select: { id: true, name: true, phone: true, email: true } }, payments: true },
    });
    if (!order) throw new NotFoundException("Order not found");
    return order;
  }

  private detail(o: Awaited<ReturnType<AdminOrdersService["find"]>>) {
    const v = view(o);
    return {
      ...v,
      customer: { name: o.user.name, phone: o.user.phone, email: o.user.email },
      payments: o.payments.map((p) => ({ method: p.method, status: p.status, amountFils: p.amountFils })),
      // view() lists parcels in the same order as the rows, so the ids line up.
      parcels: v.parcels.map((p, i) => ({ ...p, id: o.subOrders[i]!.id })),
    };
  }
}

function startOfToday() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}
