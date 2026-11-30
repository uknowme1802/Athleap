import { Injectable, ServiceUnavailableException, UnauthorizedException } from "@nestjs/common";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { cardBrand, luhnValid } from "@looma/shared";

export interface PaymentRequest {
  paymentId: string;
  orderNumber: string;
  amountFils: number;
  method: "CARD" | "UPI";
}

/** A payment update from the provider, in the provider-neutral form the platform uses. */
export interface PaymentEvent {
  /** The provider's reference for the payment, saved on the payment when it was started. */
  ref: string;
  status: "PAID" | "FAILED";
  /** The provider's own id for this update. */
  externalId: string;
  amountFils: number;
  reason: string | null;
}

export interface CardDetails {
  number: string;
  expMonth: number;
  expYear: number;
  cvc: string;
  name: string;
}

export type ChargeResult = { ok: true; brand: string; last4: string } | { ok: false; reason: string };

/**
 * What the platform needs from a payment provider. A real provider (Telr, Network International,
 * Checkout.com, Stripe...) gets one implementation: it starts a payment, tells us by signed webhook
 * when it is paid, and sends money back on a refund. Card numbers belong on the provider's own page, so a
 * real implementation never sees them; only the stand-in takes a card form, to let the flow be built and tested.
 */
export abstract class PaymentGateway {
  /** Saved on every payment so it is clear who took the money. */
  abstract readonly key: string;
  abstract readonly name: string;
  /** True for the stand-in: it takes card details itself and the customer gets a "simulate" button for UPI. */
  abstract readonly isFake: boolean;
  /** False when online payments must not be offered (for example the stand-in in production). */
  abstract isAvailable(): boolean;
  /** Registers the payment with the provider and returns its reference. */
  abstract createPayment(req: PaymentRequest): Promise<{ ref: string }>;
  /** Returns money to the customer. `idempotencyKey` makes a retry safe: the same key never refunds twice. */
  abstract refund(req: { ref: string; amountFils: number; idempotencyKey: string }): Promise<{ ref: string }>;
  /** Checks a webhook call really came from the provider and returns what it says. Throws if not. */
  abstract parseWebhook(headers: Record<string, string | string[] | undefined>, body: unknown): PaymentEvent;
}

/**
 * A pretend payment provider. Test cards behave like a real provider's: 4242 4242 4242 4242 is paid,
 * 4000 0000 0000 0002 is declined, 4000 0000 0000 9995 has no funds. Its webhooks are signed with a shared secret.
 */
@Injectable()
export class FakeGateway extends PaymentGateway {
  readonly key = "fake-pay";
  readonly name = "Demo payments";
  readonly isFake = true;

  constructor(private readonly secret = process.env.PAYMENT_WEBHOOK_SECRET || "dev-payment-webhook-secret") {
    super();
  }

  isAvailable(): boolean {
    return process.env.NODE_ENV !== "production" || process.env.ALLOW_FAKE_GATEWAY === "true";
  }

  private guard() {
    if (!this.isAvailable()) {
      throw new ServiceUnavailableException("No payment provider is connected. Payments would be pretend.");
    }
  }

  async createPayment(): Promise<{ ref: string }> {
    this.guard();
    return { ref: `pay_${randomBytes(9).toString("hex")}` };
  }

  /** Takes the card form the way a provider's hosted page would, and says whether the card was accepted. */
  charge(card: CardDetails): ChargeResult {
    this.guard();
    const n = card.number.replace(/[\s-]/g, "");
    if (!luhnValid(n)) return { ok: false, reason: "That card number is not valid." };
    if (n.endsWith("0002")) return { ok: false, reason: "Your card was declined. Please try another card." };
    if (n.endsWith("9995")) return { ok: false, reason: "Your card has insufficient funds." };
    return { ok: true, brand: cardBrand(n), last4: n.slice(-4) };
  }

  async refund(req: { ref: string; amountFils: number; idempotencyKey: string }): Promise<{ ref: string }> {
    this.guard();
    // The same key always gives the same refund reference, as a real provider's idempotency does.
    return { ref: `re_${createHmac("sha256", this.secret).update(`${req.ref}|${req.idempotencyKey}`).digest("hex").slice(0, 18)}` };
  }

  /** The signature a real provider would compute over the fields of an update. */
  sign(e: { ref: string; status: string; externalId: string; amountFils: number }): string {
    return createHmac("sha256", this.secret).update(`${e.ref}|${e.status}|${e.externalId}|${e.amountFils}`).digest("hex");
  }

  parseWebhook(headers: Record<string, string | string[] | undefined>, body: unknown): PaymentEvent {
    const b = (body ?? {}) as Record<string, unknown>;
    const str = (v: unknown) => (typeof v === "string" ? v : "");
    const amount = typeof b.amountFils === "number" && Number.isInteger(b.amountFils) ? b.amountFils : -1;
    const given = String(headers["x-payment-signature"] ?? "");
    const expected = this.sign({ ref: str(b.ref), status: str(b.status), externalId: str(b.externalId), amountFils: amount });
    const ok = given.length === expected.length && timingSafeEqual(Buffer.from(given), Buffer.from(expected));
    if (!ok) throw new UnauthorizedException("Bad payment signature");
    const status = str(b.status);
    if (!str(b.ref) || !str(b.externalId) || amount < 0 || (status !== "PAID" && status !== "FAILED")) {
      throw new UnauthorizedException("Malformed payment update");
    }
    return { ref: str(b.ref), status, externalId: str(b.externalId), amountFils: amount, reason: str(b.reason) || null };
  }
}

/** Picks the payment provider. Only the pretend one exists so far; connect a real one before taking real money. */
export function gatewayFor(): PaymentGateway {
  return new FakeGateway();
}
