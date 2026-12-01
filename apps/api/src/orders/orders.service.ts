import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from "@nestjs/common";
import { OrderStatus, PaymentMethod, Prisma } from "@prisma/client";
import { randomInt } from "node:crypto";
import { availableQty, canStillReturn, COD_MAX_TOTAL_FILS, isBuyable, isOnlineMethod, orderTotals, returnDeadline } from "@looma/shared";
import { PrismaService } from "../prisma/prisma.service";
import { SearchIndexer } from "../search/search.indexer";
import { NotificationsService } from "../notifications/notifications.service";
import { CodConfirmationService } from "./cod-confirmation.service";
import { CouponsService } from "../coupons/coupons.service";
import { CheckoutBlocked, FraudService } from "../fraud/fraud.service";
import { PaymentGateway } from "../payments/payment.gateway";
import { RefundService } from "../payments/refund.service";
import { CancelReason, RESERVATION_MINUTES } from "./orders.dto";

type Tx = Prisma.TransactionClient;

const SWEEP_EVERY_MS = 60_000;

export interface CheckoutIssue {
  offerId: string;
  issue: "UNAVAILABLE" | "LOW_STOCK";
  available: number;
}

export const orderInclude = {
  address: true,
  coupon: { select: { code: true } },
  cancellation: true,
  history: { orderBy: [{ createdAt: "asc" }, { id: "asc" }] },
  reservations: { where: { status: "ACTIVE" }, select: { expiresAt: true }, take: 1 },
  subOrders: {
    orderBy: { id: "asc" },
    include: {
      seller: { select: { slug: true, businessName: true, isLooma: true } },
      items: { orderBy: { id: "asc" }, include: { returnItems: { select: { quantity: true, return: { select: { status: true } } } } } },
    },
  },
} satisfies Prisma.OrderInclude;
export type OrderRow = Prisma.OrderGetPayload<{ include: typeof orderInclude }>;

export function view(o: OrderRow) {
  return {
    number: o.number,
    status: o.status,
    paymentMethod: o.paymentMethod,
    subtotalFils: o.subtotalFils,
    discountFils: o.discountFils,
    couponCode: o.coupon?.code ?? null,
    // A customer's cancellation request waits for staff; the reason is shown back to the customer.
    cancellation: o.cancellation
      ? {
          status: o.cancellation.status,
          source: o.cancellation.source,
          // Staff reasons are internal wording; the customer sees what they were told (the description).
          category: o.cancellation.source === "ADMIN" ? null : o.cancellation.category,
          issue: o.cancellation.source === "ADMIN" ? null : o.cancellation.issue,
          description: o.cancellation.description,
          decisionNote: o.cancellation.decisionNote,
          requestedAt: o.cancellation.createdAt,
          decidedAt: o.cancellation.decidedAt,
        }
      : null,
    deliveryFeeFils: o.deliveryFeeFils,
    codFeeFils: o.codFeeFils,
    totalFils: o.totalFils,
    vatFils: o.vatFils,
    createdAt: o.createdAt,
    placedAt: o.placedAt,
    // Held by the fraud rules: staff are checking the order before it is prepared. The reasons stay with staff.
    underReview: o.riskStatus === "REVIEW" && o.status === "PLACED",
    // PENDING: the customer still has to confirm this cash on delivery order (code by text message, or a call from staff).
    codConfirmation: o.codConfirmation,
    // While the order waits for payment, when the held stock is let go.
    paymentExpiresAt: o.status === "PENDING_PAYMENT" ? (o.reservations[0]?.expiresAt ?? null) : null,
    address: {
      fullName: o.address.fullName,
      phone: o.address.phone,
      emirate: o.address.emirate,
      area: o.address.area,
      building: o.address.building,
      flat: o.address.flat,
    },
    parcels: o.subOrders.map((s) => ({
      seller: { slug: s.seller.slug, name: s.seller.businessName, isLooma: s.seller.isLooma },
      status: s.status,
      subtotalFils: s.subtotalFils,
      carrier: s.carrier,
      trackingNumber: s.trackingNumber,
      shippedAt: s.shippedAt,
      deliveredAt: s.deliveredAt,
      // Delivered parcels can be returned for 14 days.
      returnableUntil: s.status === "DELIVERED" && s.deliveredAt && canStillReturn(s.deliveredAt) ? returnDeadline(s.deliveredAt) : null,
      items: s.items.map((i) => ({
        offerId: i.offerId,
        title: i.titleSnapshot,
        unitPriceFils: i.unitPriceFils,
        quantity: i.quantity,
        lineTotalFils: i.unitPriceFils * i.quantity,
        // How many of this item can still be sent back (rejected requests do not count).
        returnableQuantity:
          s.status === "DELIVERED" && s.deliveredAt && canStillReturn(s.deliveredAt)
            ? Math.max(0, i.quantity - i.returnItems.filter((r) => r.return.status !== "REJECTED").reduce((n, r) => n + r.quantity, 0))
            : 0,
      })),
    })),
    history: o.history.map((h) => ({ status: h.status, note: h.note, at: h.createdAt })),
  };
}

function isNumberCollision(e: unknown): boolean {
  return (
    e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002" && String(e.meta?.target ?? "").includes("number")
  );
}

@Injectable()
export class OrdersService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(OrdersService.name);
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly db: PrismaService,
    private readonly search: SearchIndexer,
    private readonly notifications: NotificationsService,
    private readonly fraud: FraudService,
    private readonly gateway: PaymentGateway,
    private readonly refunds: RefundService,
    private readonly coupons: CouponsService,
    private readonly cod: CodConfirmationService,
  ) {}

  /** Stock moved, so what the search index shows (availability, buy box, sizes) may have changed. */
  private async touchSearch(orderId: string) {
    try {
      const items = await this.db.orderItem.findMany({ where: { subOrder: { orderId } }, select: { offerId: true } });
      await this.search.queueOffers(items.map((i) => i.offerId));
    } catch (e) {
      this.log.warn(`Could not queue search update for order ${orderId}: ${e}`);
    }
  }

  onModuleInit() {
    // Tests drive the sweep themselves.
    if (process.env.NODE_ENV === "test") return;
    this.timer = setInterval(() => {
      this.expireReservations().catch((e) => this.log.error(`Reservation sweep failed: ${e}`));
    }, SWEEP_EVERY_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  // ───────────────────────────── customer-facing ─────────────────────────────

  /**
   * Turns the cart into an order. Stock is held for the order straight away. Cash on delivery
   * orders are placed at once; online payments wait (PENDING_PAYMENT) until `markPaid` is called
   * or the hold runs out. Starting a new checkout cancels the customer's earlier unpaid orders.
   */
  async checkout(userId: string, input: { addressId: string; paymentMethod: PaymentMethod; couponCode?: string }) {
    if (input.paymentMethod === "PAY_LATER") throw new BadRequestException("Pay later is not available yet");
    if (isOnlineMethod(input.paymentMethod) && !this.gateway.isAvailable()) {
      throw new BadRequestException("Online payment is not available right now. Please choose cash on delivery.");
    }
    await this.expireReservations(); // free stock held by abandoned checkouts first
    for (let attempt = 0; ; attempt++) {
      try {
        const orderId = await this.db.$transaction((tx) => this.checkoutTx(tx, userId, input));
        await this.touchSearch(orderId);
        return this.getById(orderId);
      } catch (e) {
        if (isNumberCollision(e) && attempt < 2) continue; // an order number clashed; try another
        if (e instanceof CheckoutBlocked) await this.fraud.logBlocked(userId, e.reasons).catch(() => undefined);
        throw e;
      }
    }
  }

  async list(userId: string, page: number, limit: number) {
    const [total, rows] = await Promise.all([
      this.db.order.count({ where: { userId } }),
      this.db.order.findMany({
        where: { userId },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (page - 1) * limit,
        take: limit,
        include: { subOrders: { select: { items: { select: { titleSnapshot: true, quantity: true } } } } },
      }),
    ]);
    return {
      total,
      page,
      limit,
      items: rows.map((o) => {
        const items = o.subOrders.flatMap((s) => s.items);
        return {
          number: o.number,
          status: o.status,
          totalFils: o.totalFils,
          createdAt: o.createdAt,
          itemCount: items.reduce((n, i) => n + i.quantity, 0),
          titles: items.slice(0, 3).map((i) => i.titleSnapshot),
        };
      }),
    };
  }

  async get(userId: string, number: string) {
    const order = await this.db.order.findFirst({ where: { number, userId }, include: orderInclude });
    if (!order) throw new NotFoundException("That order does not exist");
    return view(order);
  }

  /**
   * Customer cancellation, with a reason. An order still waiting for payment is cancelled at once.
   * A placed order nobody has started on becomes a request that staff approve or reject; until then nothing is prepared.
   */
  async cancel(userId: string, number: string, reason: CancelReason) {
    const order = await this.db.order.findFirst({ where: { number, userId }, select: { id: true } });
    if (!order) throw new NotFoundException("That order does not exist");

    const outcome = await this.db.$transaction(async (tx) => {
      if (await this.releaseOrder(tx, order.id, "RELEASED", "Cancelled by customer")) {
        await this.recordCancellation(tx, order.id, userId, reason, "APPROVED");
        return "cancelled" as const;
      }
      const open = await tx.order.findFirst({ where: { id: order.id, status: "PLACED", subOrders: { every: { status: "PENDING" } } }, select: { id: true } });
      if (!open) return "closed" as const;
      const existing = await tx.orderCancellation.findUnique({ where: { orderId: order.id } });
      if (existing?.status === "REQUESTED") return "duplicate" as const;
      await this.recordCancellation(tx, order.id, userId, reason, "REQUESTED");
      await tx.orderStatusHistory.create({ data: { orderId: order.id, status: "PLACED", note: `Customer asked to cancel (${reason.issue}). Waiting for Athleap` } });
      return "requested" as const;
    });
    if (outcome === "closed") throw new ConflictException("This order can no longer be cancelled here. Please contact support.");
    if (outcome === "duplicate") throw new ConflictException("You have already asked to cancel this order. We will get back to you soon.");
    if (outcome === "cancelled") await this.touchSearch(order.id);
    return this.get(userId, number);
  }

  /** Saves why an order is being cancelled. A new request replaces an earlier rejected one. */
  private async recordCancellation(tx: Tx, orderId: string, userId: string, r: CancelReason, status: "REQUESTED" | "APPROVED") {
    const data = {
      source: "CUSTOMER" as const,
      status,
      category: r.category,
      issue: r.issue,
      description: r.description,
      requestedById: userId,
      decidedById: null,
      decisionNote: null,
      decidedAt: status === "APPROVED" ? new Date() : null,
    };
    await tx.orderCancellation.upsert({ where: { orderId }, create: { orderId, ...data }, update: { ...data, createdAt: new Date() } });
  }

  // ─────────────────── called by payments and background jobs ───────────────────

  /**
   * Marks an online payment as received: the order is placed, the held stock is taken off the
   * shelf and the customer's cart is emptied. Safe to call twice.
   * "not_payable" means the order was cancelled or expired first; the caller must refund.
   */
  async markPaid(orderId: string, gatewayRef?: string): Promise<"placed" | "already_placed" | "not_payable"> {
    const result = await this.db.$transaction(async (tx) => {
      if (await this.placeOrder(tx, orderId, "Payment received")) {
        await tx.payment.updateMany({
          where: { orderId, status: "PENDING" },
          data: { status: "PAID", ...(gatewayRef ? { gatewayRef } : {}) },
        });
        return "placed";
      }
      const o = await tx.order.findUnique({ where: { id: orderId }, select: { status: true } });
      return o && o.status !== "PENDING_PAYMENT" && o.status !== "CANCELLED" ? "already_placed" : "not_payable";
    });
    if (result === "placed") await this.touchSearch(orderId);
    return result;
  }

  /** Cancels orders whose payment window has passed and releases their held stock. */
  async expireReservations(now = new Date()): Promise<number> {
    const due = await this.db.stockReservation.findMany({
      where: { status: "ACTIVE", expiresAt: { lte: now }, order: { status: "PENDING_PAYMENT" } },
      select: { orderId: true },
      distinct: ["orderId"],
    });
    let expired = 0;
    for (const { orderId } of due) {
      const ok = await this.db.$transaction((tx) => this.releaseOrder(tx, orderId, "EXPIRED", "Payment window expired"));
      if (ok) {
        expired++;
        await this.touchSearch(orderId);
      }
    }
    return expired;
  }

  // ───────────────────────────────── internals ─────────────────────────────────

  private async getById(id: string) {
    return view(await this.db.order.findUniqueOrThrow({ where: { id }, include: orderInclude }));
  }

  private async checkoutTx(
    tx: Tx,
    userId: string,
    input: { addressId: string; paymentMethod: PaymentMethod; couponCode?: string },
  ): Promise<string> {
    const address = await tx.address.findFirst({ where: { id: input.addressId, userId, deletedAt: null } });
    if (!address) throw new NotFoundException("That address does not exist");

    // One checkout at a time per customer.
    await tx.$queryRaw`SELECT "id" FROM "Cart" WHERE "userId" = ${userId} FOR UPDATE`;

    const earlier = await tx.order.findMany({ where: { userId, status: "PENDING_PAYMENT" }, select: { id: true } });
    for (const o of earlier) await this.releaseOrder(tx, o.id, "RELEASED", "Replaced by a new checkout");

    // Sorted so concurrent checkouts lock offers in the same order and cannot deadlock.
    const lines = await tx.cartItem.findMany({
      where: { cart: { userId } },
      orderBy: { offerId: "asc" },
      include: { offer: { include: { seller: true, variant: { include: { product: true } } } } },
    });
    if (lines.length === 0) throw new BadRequestException("Your cart is empty");

    const issues: CheckoutIssue[] = [];
    for (const l of lines) {
      const o = l.offer;
      const buyable =
        o.variant.product.isPublished &&
        isBuyable({ ...o, sellerStatus: o.seller.status, sellerIsLooma: o.seller.isLooma, sellerRating: o.seller.rating });
      const available = buyable ? availableQty(o) : 0;
      if (available === 0) issues.push({ offerId: o.id, issue: "UNAVAILABLE", available });
      else if (l.quantity > available) issues.push({ offerId: o.id, issue: "LOW_STOCK", available });
    }
    if (issues.length) throw new ConflictException({ message: "Some items in your cart changed", errors: issues });

    const subtotal = lines.reduce((n, l) => n + l.offer.priceFils * l.quantity, 0);
    // The coupon is checked again here, inside the transaction, so a code that expired or ran out since the cart page is refused.
    const applied = input.couponCode ? await this.coupons.validate(tx, userId, input.couponCode, subtotal) : null;
    const totals = orderTotals(subtotal, input.paymentMethod, applied?.discountFils ?? 0);
    if (input.paymentMethod === "CASH_ON_DELIVERY" && totals.totalFils > COD_MAX_TOTAL_FILS) {
      throw new BadRequestException(
        `Cash on delivery is available for orders up to AED ${COD_MAX_TOTAL_FILS / 100}. Please pay online.`,
      );
    }

    // Fraud rules: a blocked customer or address is refused; a suspicious order is placed but held for review.
    const risk = await this.fraud.assess(tx, {
      userId,
      address,
      cod: input.paymentMethod === "CASH_ON_DELIVERY",
      totalFils: totals.totalFils,
    });
    if (risk.decision === "BLOCK") throw new CheckoutBlocked(risk.reasons);

    // Hold the stock. The condition makes this safe against two buyers racing for the last unit.
    for (const l of lines) {
      const held = await tx.$executeRaw`
        UPDATE "Offer" SET "reserved" = "reserved" + ${l.quantity}
        WHERE "id" = ${l.offerId} AND "status" = 'ACTIVE' AND "stock" - "reserved" >= ${l.quantity}`;
      if (held === 0) {
        const fresh = await tx.offer.findUnique({ where: { id: l.offerId } });
        throw new ConflictException({
          message: "Some items in your cart changed",
          errors: [{ offerId: l.offerId, issue: "LOW_STOCK", available: fresh ? availableQty(fresh) : 0 } satisfies CheckoutIssue],
        });
      }
    }

    const bySeller = new Map<string, typeof lines>();
    for (const l of lines) bySeller.set(l.offer.sellerId, [...(bySeller.get(l.offer.sellerId) ?? []), l]);

    const order = await tx.order.create({
      data: {
        number: `LM-${randomInt(10_000_000, 100_000_000)}`,
        userId,
        addressId: address.id,
        paymentMethod: input.paymentMethod,
        ...totals,
        couponId: applied?.coupon.id ?? null,
        riskStatus: risk.decision === "REVIEW" ? "REVIEW" : "CLEAR",
        riskReasons: risk.reasons,
        subOrders: {
          create: [...bySeller].map(([sellerId, items]) => {
            const sellerSubtotal = items.reduce((n, l) => n + l.offer.priceFils * l.quantity, 0);
            return {
              sellerId,
              subtotalFils: sellerSubtotal,
              commissionFils: Math.round((sellerSubtotal * items[0].offer.seller.commissionBps) / 10_000),
              items: {
                create: items.map((l) => ({
                  offerId: l.offerId,
                  titleSnapshot: `${l.offer.variant.product.title} (${l.offer.variant.colour}, ${l.offer.variant.size})`,
                  unitPriceFils: l.offer.priceFils,
                  quantity: l.quantity,
                })),
              },
            };
          }),
        },
      },
    });
    const expiresAt = new Date(Date.now() + RESERVATION_MINUTES * 60_000);
    await tx.stockReservation.createMany({
      data: lines.map((l) => ({ orderId: order.id, offerId: l.offerId, quantity: l.quantity, expiresAt })),
    });
    if (applied) await this.coupons.redeem(tx, applied.coupon.id, userId, order.id);
    await tx.payment.create({ data: { orderId: order.id, method: input.paymentMethod, amountFils: totals.totalFils } });
    await tx.orderStatusHistory.create({
      data: { orderId: order.id, status: "PENDING_PAYMENT", note: "Order created, stock held" },
    });

    if (input.paymentMethod === "CASH_ON_DELIVERY") {
      await this.placeOrder(tx, order.id, "Cash on delivery order placed");
      await this.cod.start(tx, { id: order.id, number: order.number, userId });
    }
    return order.id;
  }

  /** PENDING_PAYMENT -> PLACED: stock leaves the shelf for good and the cart is emptied. */
  private async placeOrder(tx: Tx, orderId: string, note: string): Promise<boolean> {
    const flipped = await tx.order.updateMany({
      where: { id: orderId, status: "PENDING_PAYMENT" },
      data: { status: "PLACED", placedAt: new Date() },
    });
    if (flipped.count === 0) return false;

    const held = await tx.stockReservation.findMany({
      where: { orderId, status: "ACTIVE" },
      orderBy: { offerId: "asc" },
    });
    for (const r of held) {
      const n = await tx.$executeRaw`
        UPDATE "Offer" SET "stock" = "stock" - ${r.quantity}, "reserved" = "reserved" - ${r.quantity}
        WHERE "id" = ${r.offerId} AND "reserved" >= ${r.quantity} AND "stock" >= ${r.quantity}`;
      if (n === 0) throw new Error(`Stock hold for offer ${r.offerId} is inconsistent (order ${orderId})`);
      await tx.stockReservation.update({ where: { id: r.id }, data: { status: "CONSUMED" } });
    }
    await tx.orderStatusHistory.create({ data: { orderId, status: "PLACED", note } });
    const order = await tx.order.findUniqueOrThrow({
      where: { id: orderId },
      select: { userId: true, number: true, totalFils: true, paymentMethod: true, riskStatus: true, subOrders: { select: { sellerId: true, subtotalFils: true, items: { select: { quantity: true } } } } },
    });
    await tx.cartItem.deleteMany({ where: { cart: { userId: order.userId } } });
    await this.notifications.toUser(tx, order.userId, { name: "ORDER_PLACED", orderNumber: order.number, totalFils: order.totalFils, cod: order.paymentMethod === "CASH_ON_DELIVERY" }, `placed:${orderId}`);
    // Sellers hear about a held order only once staff approve it.
    if (order.riskStatus !== "REVIEW") await this.notifySellers(tx, orderId);
    return true;
  }

  /** Tells each seller in the order that they have a new parcel to prepare. */
  async notifySellers(tx: Tx, orderId: string): Promise<void> {
    const order = await tx.order.findUniqueOrThrow({
      where: { id: orderId },
      select: { number: true, subOrders: { select: { sellerId: true, subtotalFils: true, items: { select: { quantity: true } } } } },
    });
    for (const s of order.subOrders) {
      const itemCount = s.items.reduce((n, i) => n + i.quantity, 0);
      await this.notifications.toSeller(tx, s.sellerId, { name: "SELLER_NEW_ORDER", orderNumber: order.number, itemCount, subtotalFils: s.subtotalFils }, `new-order:${orderId}`);
    }
  }

  /** PENDING_PAYMENT -> CANCELLED, giving the held stock back. False if the order was not waiting. */
  private async releaseOrder(
    tx: Tx,
    orderId: string,
    as: "RELEASED" | "EXPIRED",
    note: string,
  ): Promise<boolean> {
    const flipped = await tx.order.updateMany({
      where: { id: orderId, status: "PENDING_PAYMENT" },
      data: { status: "CANCELLED" },
    });
    if (flipped.count === 0) return false;

    const held = await tx.stockReservation.findMany({
      where: { orderId, status: "ACTIVE" },
      orderBy: { offerId: "asc" },
    });
    for (const r of held) {
      await tx.$executeRaw`
        UPDATE "Offer" SET "reserved" = "reserved" - ${r.quantity}
        WHERE "id" = ${r.offerId} AND "reserved" >= ${r.quantity}`;
      await tx.stockReservation.update({ where: { id: r.id }, data: { status: as } });
    }
    await tx.subOrder.updateMany({ where: { orderId }, data: { status: "CANCELLED" } });
    await this.coupons.release(tx, orderId);
    await tx.payment.updateMany({ where: { orderId, status: "PENDING" }, data: { status: "FAILED" } });
    await tx.orderStatusHistory.create({ data: { orderId, status: "CANCELLED" satisfies OrderStatus, note } });
    return true;
  }
}
