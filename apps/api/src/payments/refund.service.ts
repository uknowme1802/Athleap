import { ConflictException, Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PaymentGateway } from "./payment.gateway";

type Tx = Prisma.TransactionClient;

/**
 * Sends money back for a payment. Payments taken online go back through the payment provider; cash on
 * delivery payments have no provider, so the refund is only recorded (staff send the bank transfer).
 * One place does it, so every refund respects the same limit: never more than the customer paid.
 */
@Injectable()
export class RefundService {
  constructor(private readonly gateway: PaymentGateway) {}

  /** Runs inside the caller's transaction. A failed provider call throws, which undoes the caller's work. */
  async refund(tx: Tx, input: { paymentId: string; amountFils: number; reason: string; returnId?: string; idempotencyKey: string }) {
    // Lock the payment so two refunds at once cannot pay out more than the customer paid.
    await tx.$queryRaw`SELECT "id" FROM "Payment" WHERE "id" = ${input.paymentId} FOR UPDATE`;
    const payment = await tx.payment.findUniqueOrThrow({ where: { id: input.paymentId } });
    if (payment.status !== "PAID" && payment.status !== "PARTIALLY_REFUNDED") {
      throw new ConflictException("This order has no payment to refund yet");
    }
    const prior = await tx.refund.aggregate({ where: { paymentId: payment.id, status: { in: ["PENDING", "COMPLETED"] } }, _sum: { amountFils: true } });
    const total = (prior._sum.amountFils ?? 0) + input.amountFils;
    if (total > payment.amountFils) throw new ConflictException("That would refund more than the customer paid");

    let gatewayRef: string | null = null;
    if (payment.method !== "CASH_ON_DELIVERY") {
      if (!payment.gateway || !payment.gatewayRef) throw new ConflictException("This payment has no provider reference to refund against");
      if (payment.gateway !== this.gateway.key) {
        throw new ConflictException(`This payment was taken through ${payment.gateway}, which is not connected now. Refund it from that provider's dashboard.`);
      }
      gatewayRef = (await this.gateway.refund({ ref: payment.gatewayRef, amountFils: input.amountFils, idempotencyKey: input.idempotencyKey })).ref;
    }

    const refund = await tx.refund.create({
      data: {
        paymentId: payment.id,
        returnId: input.returnId ?? null,
        amountFils: input.amountFils,
        status: "COMPLETED",
        completedAt: new Date(),
        reason: input.reason,
        gatewayRef,
      },
    });
    await tx.payment.update({ where: { id: payment.id }, data: { status: total >= payment.amountFils ? "REFUNDED" : "PARTIALLY_REFUNDED" } });
    return refund;
  }
}
