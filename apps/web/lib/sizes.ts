const APPAREL_ORDER = ["XXS", "XS", "S", "M", "L", "XL", "XXL", "XXXL", "4-5Y", "6-7Y", "8-9Y", "10-11Y", "12-13Y"];

/** Numbers sort as numbers, clothing sizes in size order, anything else alphabetically. */
export function compareSizes(a: string, b: string): number {
  const na = Number(a);
  const nb = Number(b);
  if (!Number.isNaN(na) && !Number.isNaN(nb)) return na - nb;
  const ia = APPAREL_ORDER.indexOf(a.toUpperCase());
  const ib = APPAREL_ORDER.indexOf(b.toUpperCase());
  if (ia >= 0 && ib >= 0) return ia - ib;
  return a.localeCompare(b);
}
