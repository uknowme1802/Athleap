export type CancelAudience = "customer" | "staff";

/** Why a customer cancels: their own reasons. */
export const CUSTOMER_CANCEL_REASONS: Record<string, readonly string[]> = {
  "Changed my mind": ["No longer need it", "Found a better price", "Ordered by mistake", "Ordered the wrong size or colour"],
  Delivery: ["Delivery is too slow", "Wrong delivery address", "Cannot be home to receive it"],
  Payment: ["Want a different payment method", "Coupon or price issue", "Payment problem"],
  Other: ["Other"],
};

/** Why Athleap staff cancel an order: operational reasons, in the terms the team works with. */
export const STAFF_CANCEL_REASONS: Record<string, readonly string[]> = {
  "Payment issue": ["Payment reversed or charged back", "Payment failed or not received", "Amount mismatch with the provider", "Suspected payment fraud"],
  "Stock and fulfilment": ["Out of stock", "Damaged or faulty stock", "Seller unable to fulfil", "Pricing or listing error"],
  "Risk and compliance": ["Failed customer verification", "Suspected fraud", "Blocked customer or address", "Policy violation"],
  "Delivery and logistics": ["Address not serviceable", "Courier unable to deliver", "Delivery details incorrect"],
  "Customer request": ["Customer asked to cancel", "Duplicate order"],
  Other: ["Other"],
};

export function cancelReasonsFor(audience: CancelAudience): Record<string, readonly string[]> {
  return audience === "staff" ? STAFF_CANCEL_REASONS : CUSTOMER_CANCEL_REASONS;
}

export function isValidCancelReason(audience: CancelAudience, category: string, issue: string): boolean {
  const issues = cancelReasonsFor(audience)[category];
  return !!issues && issues.includes(issue);
}

export const CANCEL_DESCRIPTION_MIN = 5;
export const CANCEL_DESCRIPTION_MAX = 500;
