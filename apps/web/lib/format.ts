export function aed(n: number) {
  return "AED " + n.toLocaleString("en-AE", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
}
export function discountPct(price: number, was?: number) {
  if (!was || was <= price) return 0;
  return Math.round((1 - price / was) * 100);
}
