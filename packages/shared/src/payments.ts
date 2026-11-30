/** Ways to pay that go through the payment provider. Cash on delivery is settled with the courier instead. */
export const ONLINE_PAYMENT_METHODS = ["CARD", "UPI"] as const;
export type OnlinePaymentMethod = (typeof ONLINE_PAYMENT_METHODS)[number];

export function isOnlineMethod(method: string): method is OnlinePaymentMethod {
  return (ONLINE_PAYMENT_METHODS as readonly string[]).includes(method);
}

// ───────────────────────────────── cards ─────────────────────────────────

/** Card number check (Luhn): catches a mistyped digit before the card is sent anywhere. */
export function luhnValid(number: string): boolean {
  const digits = number.replace(/[\s-]/g, "");
  if (!/^\d{12,19}$/.test(digits)) return false;
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = Number(digits[i]);
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return sum % 10 === 0;
}

export type CardBrand = "Visa" | "Mastercard" | "American Express" | "Card";

export function cardBrand(number: string): CardBrand {
  const n = number.replace(/[\s-]/g, "");
  if (/^4/.test(n)) return "Visa";
  if (/^(5[1-5]|2(2[2-9]|[3-6]\d|7[01]|720))/.test(n)) return "Mastercard";
  if (/^3[47]/.test(n)) return "American Express";
  return "Card";
}

/** True while the card is still valid: it works through the last day of its expiry month. */
export function cardNotExpired(expMonth: number, expYear: number, now = new Date()): boolean {
  const year = expYear < 100 ? 2000 + expYear : expYear;
  if (expMonth < 1 || expMonth > 12) return false;
  return year > now.getUTCFullYear() || (year === now.getUTCFullYear() && expMonth >= now.getUTCMonth() + 1);
}

// ───────────────────────────────── UPI ─────────────────────────────────

/** The rupee amount, in paise, for a dirham amount at the given rate. UPI only accepts rupees. */
export function inrPaise(amountFils: number, aedToInr: number): number {
  return Math.round(amountFils * aedToInr);
}

/**
 * The text a UPI QR code carries. Any UPI app that scans it opens a payment of exactly this amount to
 * the shop's UPI address, with the order number as the reference so the payment can be matched.
 */
export function upiUri(p: { vpa: string; merchantName: string; amountPaise: number; orderNumber: string }): string {
  const q = new URLSearchParams({
    pa: p.vpa,
    pn: p.merchantName,
    am: (p.amountPaise / 100).toFixed(2),
    cu: "INR",
    tr: p.orderNumber,
    tn: `Athleap order ${p.orderNumber}`,
  });
  // URLSearchParams writes spaces as "+"; UPI apps expect "%20".
  return `upi://pay?${q.toString().replace(/\+/g, "%20")}`;
}
