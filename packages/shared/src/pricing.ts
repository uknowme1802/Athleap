import { vatIncluded } from "./money";

/** Delivery is free once the items add up to this much (AED 150). Charged once per order. */
export const FREE_DELIVERY_FROM_FILS = 15_000;
/** Delivery fee below the free-delivery amount (AED 15). */
export const DELIVERY_FEE_FILS = 1_500;
/** Extra fee for cash on delivery (AED 10). */
export const COD_FEE_FILS = 1_000;
/** Largest order total accepted for cash on delivery (AED 1,000). */
export const COD_MAX_TOTAL_FILS = 100_000;

export interface OrderTotals {
  subtotalFils: number;
  /** Coupon discount taken off the items. */
  discountFils: number;
  deliveryFeeFils: number;
  codFeeFils: number;
  totalFils: number;
  /** VAT portion already included in the total. */
  vatFils: number;
}

/** Totals for an order. Item prices already include VAT, and so do the fees. A coupon takes money off the items only; delivery stays based on the items before the coupon. */
export function orderTotals(subtotalFils: number, paymentMethod: string, discountFils = 0): OrderTotals {
  const discount = Math.min(Math.max(0, discountFils), subtotalFils);
  const deliveryFeeFils = subtotalFils >= FREE_DELIVERY_FROM_FILS ? 0 : DELIVERY_FEE_FILS;
  const codFeeFils = paymentMethod === "CASH_ON_DELIVERY" ? COD_FEE_FILS : 0;
  const totalFils = subtotalFils - discount + deliveryFeeFils + codFeeFils;
  return { subtotalFils, discountFils: discount, deliveryFeeFils, codFeeFils, totalFils, vatFils: vatIncluded(totalFils) };
}

export interface CouponRule {
  type: "PERCENT" | "FIXED";
  value: number;
  maxDiscountFils: number | null;
  minSubtotalFils: number | null;
  maxUses: number | null;
  usedCount: number;
  startsAt: Date | null;
  endsAt: Date | null;
  isActive: boolean;
}

/** Why a coupon cannot be used right now, or null if it can. The messages are shown to customers. */
export function couponProblem(c: CouponRule, subtotalFils: number, now = new Date()): string | null {
  if (!c.isActive) return "This coupon is not active";
  if (c.startsAt && now < c.startsAt) return "This coupon is not valid yet";
  if (c.endsAt && now > c.endsAt) return "This coupon has expired";
  if (c.maxUses !== null && c.usedCount >= c.maxUses) return "This coupon has been fully used";
  if (c.minSubtotalFils !== null && subtotalFils < c.minSubtotalFils) {
    return `Add items worth AED ${(c.minSubtotalFils / 100).toFixed(2).replace(/\.00$/, "")} or more to use this coupon`;
  }
  return null;
}

/** How much a coupon takes off a cart of this size. Never more than the items cost. */
export function couponDiscount(c: Pick<CouponRule, "type" | "value" | "maxDiscountFils">, subtotalFils: number): number {
  let d = c.type === "PERCENT" ? Math.floor((subtotalFils * c.value) / 100) : c.value;
  if (c.type === "PERCENT" && c.maxDiscountFils !== null) d = Math.min(d, c.maxDiscountFils);
  return Math.max(0, Math.min(d, subtotalFils));
}
