/** Fils (integer, 100 per dirham) to a display string: whole dirhams drop the decimals ("AED 250"), anything else shows two ("AED 249.50"). */
export function aed(fils: number): string {
  const dirhams = fils / 100;
  const decimals = fils % 100 === 0 ? 0 : 2;
  return "AED " + dirhams.toLocaleString("en-AE", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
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
