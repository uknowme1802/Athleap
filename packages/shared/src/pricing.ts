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
  deliveryFeeFils: number;
  codFeeFils: number;
  totalFils: number;
  /** VAT portion already included in the total. */
  vatFils: number;
}

/** Totals for an order. Item prices already include VAT, and so do the fees. */
export function orderTotals(subtotalFils: number, paymentMethod: string): OrderTotals {
  const deliveryFeeFils = subtotalFils >= FREE_DELIVERY_FROM_FILS ? 0 : DELIVERY_FEE_FILS;
  const codFeeFils = paymentMethod === "CASH_ON_DELIVERY" ? COD_FEE_FILS : 0;
  const totalFils = subtotalFils + deliveryFeeFils + codFeeFils;
  return { subtotalFils, deliveryFeeFils, codFeeFils, totalFils, vatFils: vatIncluded(totalFils) };
}
