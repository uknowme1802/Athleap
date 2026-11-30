import { BadRequestException, ConflictException, HttpException, Injectable, Logger, NotFoundException } from "@nestjs/common";
import QRCode from "qrcode";
import { z } from "zod";
import { cardNotExpired, inrPaise, luhnValid, upiUri } from "@looma/shared";
import { loadConfig } from "../config";
import { OrdersService } from "../orders/orders.service";
import { PrismaService } from "../prisma/prisma.service";
import { FakeGateway, PaymentEvent, PaymentGateway } from "./payment.gateway";
import { RefundService } from "./refund.service";

export const cardBody = z.object({
  number: z.string().trim().min(12).max(23),
  expMonth: z.coerce.number().int().min(1).max(12),
  expYear: z.coerce.number().int().min(0).max(2100),
  cvc: z.string().trim().regex(/^\d{3,4}$/, "Enter the 3 or 4 digit security code"),
  name: z.string().trim().min(2).max(80),
});

export const simulateBody = z.object({ outcome: z.enum(["PAID", "FAILED"]) });

export type PaymentSessionStatus = "PENDING" | "PAID" | "EXPIRED";

/** A customer's payment for one order, with what the page needs to take it (a QR code for UPI). */
export interface PaymentSession {
  orderNumber: string;
  method: "CARD" | "UPI";
  status: PaymentSessionStatus;
  amountFils: number;
  /** When the held stock is let go and the order can no longer be paid. */
  expiresAt: Date | null;
  failureReason: string | null;
  card: { brand: string; last4: string } | null;
  upi: { uri: string; qrDataUrl: string; amountPaise: number; vpa: string; rate: number } | null;
  /** True with the stand-in provider: the page shows the demo card form and a "simulate" button. */
  sandbox: boolean;
}

@Injectable()
export class PaymentsService {
  private readonly log = new Logger(PaymentsService.name);
  private readonly cfg = loadConfig();

  constructor(
    private readonly db: PrismaService,
    private readonly gateway: PaymentGateway,
    private readonly orders: OrdersService,
    private readonly refunds: RefundService,
  ) {}

  /** Which online ways to pay are on offer. */
  options() {
    const on = this.gateway.isAvailable();
    return { card: on, upi: on, sandbox: this.gateway.isFake, aedToInr: this.cfg.UPI_AED_TO_INR };
  }

  async session(userId: string, number: string): Promise<PaymentSession> {
    const { order, payment } = await this.load(userId, number);
    return this.view(order, await this.withReference(payment, order.number));
  }

  /** Takes a card payment. Only with the stand-in provider; a real provider takes the card on its own page. */
  async payCard(userId: string, number: string, input: z.infer<typeof cardBody>): Promise<PaymentSession> {
    if (!(this.gateway instanceof FakeGateway)) throw new NotFoundException("Card details are entered on the payment provider's page");
    const { order, payment: loaded } = await this.load(userId, number);
    if (loaded.method !== "CARD") throw new BadRequestException("This order is paid with UPI");
    if (order.status !== "PENDING_PAYMENT") throw new ConflictException("This order is no longer waiting for payment");
    if (!luhnValid(input.number)) throw new BadRequestException("That card number is not valid");
    if (!cardNotExpired(input.expMonth, input.expYear)) throw new BadRequestException("That card has expired");

    const payment = await this.withReference(loaded, order.number);
    const result = this.gateway.charge({ ...input });
    if (!result.ok) {
      await this.db.payment.update({ where: { id: payment.id }, data: { failureReason: result.reason } });
      throw new HttpException(result.reason, 402);
    }
    await this.db.payment.update({ where: { id: payment.id }, data: { cardBrand: result.brand, cardLast4: result.last4, failureReason: null } });
    await this.settle(payment.id);
    return this.session(userId, number);
  }

  /**
   * Stand-in only: plays the part of the provider's webhook, signed the same way, so the "customer paid in
   * their UPI app" step can be tried without a phone. It goes through the same code as a real webhook.
   */
  async simulate(userId: string, number: string, outcome: "PAID" | "FAILED"): Promise<PaymentSession> {
    if (!(this.gateway instanceof FakeGateway) || !this.gateway.isAvailable()) throw new NotFoundException("Not available");
    const { order, payment: loaded } = await this.load(userId, number);
    const payment = await this.withReference(loaded, order.number);
    const body = { ref: payment.gatewayRef!, status: outcome, externalId: `sim_${Date.now()}`, amountFils: payment.amountFils, reason: outcome === "FAILED" ? "The payment was not completed in the UPI app." : undefined };
    const headers = { "x-payment-signature": this.gateway.sign({ ref: body.ref, status: body.status, externalId: body.externalId, amountFils: body.amountFils }) };
    await this.applyEvent(this.gateway.parseWebhook(headers, body));
    return this.session(userId, number);
  }

  /** A payment update from the provider. Safe to receive twice. */
  async applyEvent(event: PaymentEvent): Promise<{ applied: boolean }> {
    const payment = await this.db.payment.findFirst({ where: { gateway: this.gateway.key, gatewayRef: event.ref } });
    if (!payment) {
      this.log.warn(`Payment update for an unknown reference ${event.ref}`);
      return { applied: false };
    }
    if (event.amountFils !== payment.amountFils) {
      // Never mark an order paid for a different amount than it costs.
      this.log.error(`Payment ${payment.id}: provider reported ${event.amountFils} fils but the order is ${payment.amountFils}`);
      throw new BadRequestException("The amount does not match the order");
    }
    if (event.status === "FAILED") {
      if (payment.status === "PENDING") await this.db.payment.update({ where: { id: payment.id }, data: { failureReason: event.reason ?? "The payment did not go through." } });
      return { applied: payment.status === "PENDING" };
    }
    return { applied: (await this.settle(payment.id)) === "placed" };
  }

  // ───────────────────────────────── internals ─────────────────────────────────

  /** The order is paid. If it had already been cancelled or had expired, the money goes straight back. */
  private async settle(paymentId: string): Promise<"placed" | "already_placed" | "refunded"> {
    const payment = await this.db.payment.findUniqueOrThrow({ where: { id: paymentId } });
    if (payment.status === "REFUNDED") return "refunded";
    const result = await this.orders.markPaid(payment.orderId, payment.gatewayRef ?? undefined);
    if (result !== "not_payable") return result;

    this.log.warn(`Payment ${payment.id} arrived after order ${payment.orderId} was cancelled; refunding it`);
    await this.db.$transaction(async (tx) => {
      const moved = await tx.payment.updateMany({ where: { id: payment.id, status: { in: ["PENDING", "FAILED"] } }, data: { status: "PAID" } });
      if (moved.count === 0) return; // another call already handled it
      await this.refunds.refund(tx, { paymentId: payment.id, amountFils: payment.amountFils, reason: "Paid after the order was cancelled or expired", idempotencyKey: `late-${payment.id}` });
    });
    return "refunded";
  }

  private async load(userId: string, number: string) {
    const order = await this.db.order.findFirst({
      where: { number, userId },
      include: { payments: { orderBy: { createdAt: "desc" } }, reservations: { where: { status: "ACTIVE" }, select: { expiresAt: true }, take: 1 } },
    });
    if (!order) throw new NotFoundException("That order does not exist");
    const payment = order.payments.find((p) => p.method === "CARD" || p.method === "UPI");
    if (!payment) throw new BadRequestException("This order is not paid online");
    return { order, payment };
  }

  /** Registers the payment with the provider the first time it is needed. */
  private async withReference<P extends { id: string; gatewayRef: string | null; amountFils: number; method: string }>(payment: P, orderNumber: string): Promise<P & { gatewayRef: string }> {
    if (payment.gatewayRef) return payment as P & { gatewayRef: string };
    const { ref } = await this.gateway.createPayment({ paymentId: payment.id, orderNumber, amountFils: payment.amountFils, method: payment.method as "CARD" | "UPI" });
    // Two page loads at once must not both register; the one that loses uses the winner's reference.
    const won = await this.db.payment.updateMany({ where: { id: payment.id, gatewayRef: null }, data: { gateway: this.gateway.key, gatewayRef: ref } });
    if (won.count === 1) return { ...payment, gatewayRef: ref };
    const fresh = await this.db.payment.findUniqueOrThrow({ where: { id: payment.id } });
    return { ...payment, gatewayRef: fresh.gatewayRef! };
  }

  private async view(
    order: { number: string; status: string; reservations: { expiresAt: Date }[] },
    payment: { method: string; amountFils: number; failureReason: string | null; cardBrand: string | null; cardLast4: string | null },
  ): Promise<PaymentSession> {
    const expiresAt = order.status === "PENDING_PAYMENT" ? (order.reservations[0]?.expiresAt ?? null) : null;
    const status: PaymentSessionStatus =
      order.status === "PENDING_PAYMENT" ? (expiresAt && expiresAt.getTime() <= Date.now() ? "EXPIRED" : "PENDING") : order.status === "CANCELLED" ? "EXPIRED" : "PAID";
    const method = payment.method as "CARD" | "UPI";
    let upi: PaymentSession["upi"] = null;
    if (method === "UPI" && status === "PENDING") {
      const amountPaise = inrPaise(payment.amountFils, this.cfg.UPI_AED_TO_INR);
      const uri = upiUri({ vpa: this.cfg.UPI_VPA, merchantName: this.cfg.UPI_MERCHANT_NAME, amountPaise, orderNumber: order.number });
      upi = { uri, qrDataUrl: await QRCode.toDataURL(uri, { margin: 1, width: 320, errorCorrectionLevel: "M" }), amountPaise, vpa: this.cfg.UPI_VPA, rate: this.cfg.UPI_AED_TO_INR };
    }
    return {
      orderNumber: order.number,
      method,
      status,
      amountFils: payment.amountFils,
      expiresAt,
      failureReason: status === "PENDING" ? payment.failureReason : null,
      card: payment.cardLast4 ? { brand: payment.cardBrand ?? "Card", last4: payment.cardLast4 } : null,
      upi,
      sandbox: this.gateway.isFake,
    };
  }
}
