/**
 * Order fraud rules. `assessRisk` is a pure function so the rules can be tested without a database;
 * the API gathers the signals and acts on the answer.
 *
 * BLOCK refuses the checkout. REVIEW lets the order be placed but holds it: nothing ships and the
 * seller is not told until Athleap staff approve it (or reject it, which cancels the order).
 */

export const FRAUD_LIMITS = {
  /** Orders already placed in the last 24 hours: this many or more holds the next one, double blocks it. */
  ordersPerDayReview: 4,
  ordersPerDayBlock: 10,
  /** Cash on delivery orders not yet delivered. */
  openCodReview: 3,
  openCodBlock: 6,
  /** Cash on delivery orders the customer or staff cancelled after placing, in the last 30 days. */
  cancelledCodReview: 3,
  /** A new account's cash on delivery order above this is held. */
  newAccountHours: 24,
  newAccountCodFils: 50_000,
  /** Other accounts that ordered to the same flat in the last 7 days. */
  sharedAddressReview: 3,
} as const;

export const RISK_REASON_LABELS = {
  BLOCKED_PHONE: "Phone number is on the block list",
  BLOCKED_ADDRESS: "Delivery address is on the block list",
  TOO_MANY_ORDERS_BLOCK: "Far too many orders in 24 hours",
  TOO_MANY_OPEN_COD_BLOCK: "Far too many undelivered cash on delivery orders",
  TOO_MANY_ORDERS: "Many orders in 24 hours",
  TOO_MANY_OPEN_COD: "Several undelivered cash on delivery orders",
  CANCELLED_COD_HISTORY: "Repeated cancelled cash on delivery orders",
  NEW_ACCOUNT_LARGE_COD: "New account with a large cash on delivery order",
  SHARED_ADDRESS: "Several accounts order to this address",
} as const;
export type RiskReason = keyof typeof RISK_REASON_LABELS;

export interface RiskSignals {
  cod: boolean;
  totalFils: number;
  blockedPhone: boolean;
  blockedAddress: boolean;
  ordersLast24h: number;
  openCodOrders: number;
  cancelledCod30d: number;
  accountAgeHours: number;
  /** Other accounts (not this customer) that ordered to the same address in the last 7 days. */
  otherAccountsAtAddress: number;
}

export type RiskDecision = "ALLOW" | "REVIEW" | "BLOCK";

export function assessRisk(s: RiskSignals): { decision: RiskDecision; reasons: RiskReason[] } {
  const block: RiskReason[] = [];
  const review: RiskReason[] = [];
  const L = FRAUD_LIMITS;

  if (s.blockedPhone) block.push("BLOCKED_PHONE");
  if (s.blockedAddress) block.push("BLOCKED_ADDRESS");

  if (s.ordersLast24h >= L.ordersPerDayBlock) block.push("TOO_MANY_ORDERS_BLOCK");
  else if (s.ordersLast24h >= L.ordersPerDayReview) review.push("TOO_MANY_ORDERS");

  if (s.cod) {
    if (s.openCodOrders >= L.openCodBlock) block.push("TOO_MANY_OPEN_COD_BLOCK");
    else if (s.openCodOrders >= L.openCodReview) review.push("TOO_MANY_OPEN_COD");
    if (s.cancelledCod30d >= L.cancelledCodReview) review.push("CANCELLED_COD_HISTORY");
    if (s.accountAgeHours < L.newAccountHours && s.totalFils > L.newAccountCodFils) review.push("NEW_ACCOUNT_LARGE_COD");
  }
  if (s.otherAccountsAtAddress >= L.sharedAddressReview) review.push("SHARED_ADDRESS");

  if (block.length) return { decision: "BLOCK", reasons: [...block, ...review] };
  if (review.length) return { decision: "REVIEW", reasons: review };
  return { decision: "ALLOW", reasons: [] };
}

/** One text for "the same address": lower case, single spaces. Without a flat number we cannot tell households apart. */
export function addressKey(a: { emirate: string; area: string; building: string; flat?: string | null }): string | null {
  const flat = a.flat?.trim();
  if (!flat) return null;
  return [a.emirate, a.area, a.building, flat].map((p) => p.trim().toLowerCase().replace(/\s+/g, " ")).join("|");
}
