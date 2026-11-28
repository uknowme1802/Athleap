/** Customers can return delivered items for this many days (the shop promises "14-day free returns"). */
export const RETURN_WINDOW_DAYS = 14;

/** Why a customer is sending something back. */
export const RETURN_REASONS = ["WRONG_ITEM", "DEFECTIVE", "SIZE_FIT", "NOT_AS_DESCRIBED", "CHANGED_MIND", "OTHER"] as const;
export type ReturnReason = (typeof RETURN_REASONS)[number];

/** The last moment a delivered parcel can be returned. */
export function returnDeadline(deliveredAt: Date | string): Date {
  const d = new Date(deliveredAt);
  d.setDate(d.getDate() + RETURN_WINDOW_DAYS);
  return d;
}

export function canStillReturn(deliveredAt: Date | string | null | undefined, now = new Date()): boolean {
  return !!deliveredAt && now.getTime() <= returnDeadline(deliveredAt).getTime();
}
