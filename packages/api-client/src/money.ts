/** Fils (integer, 100 per dirham) to a display string: 24950 gives "AED 249.5", 25000 gives "AED 250". */
export function aed(fils: number): string {
  const dirhams = fils / 100;
  return "AED " + dirhams.toLocaleString("en-AE", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
}

/** Same, but always two decimals, for statements and payments where cents matter: 50830 gives "AED 508.30". */
export function aedExact(fils: number): string {
  return "AED " + (fils / 100).toLocaleString("en-AE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** Percentage off, rounded: (price, was) gives 29, or 0 when there is no discount. */
export function discountPct(priceFils: number, wasFils?: number | null): number {
  if (!wasFils || wasFils <= priceFils) return 0;
  return Math.round((1 - priceFils / wasFils) * 100);
}
