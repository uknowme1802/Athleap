/** The fields of an offer that matter for buy-box selection. */
export interface OfferLike {
  id: string;
  priceFils: number;
  stock: number;
  reserved: number;
  express: boolean;
  status: string; // OfferStatus
  sellerStatus: string; // SellerStatus
  sellerIsLooma: boolean;
  sellerRating: number | null;
}

export const availableQty = (o: Pick<OfferLike, "stock" | "reserved">): number =>
  Math.max(0, o.stock - o.reserved);

/** Only active offers from approved sellers with unreserved stock can be bought. */
export const isBuyable = (o: OfferLike): boolean =>
  o.status === "ACTIVE" && o.sellerStatus === "APPROVED" && availableQty(o) > 0;

/**
 * The offer that wins the main "Add to cart" button: the lowest price among buyable offers.
 * Ties go to express delivery, then Athleap-owned stock, then the higher-rated seller, then id
 * (so the result is always deterministic).
 */
export function pickBuyBox<T extends OfferLike>(offers: readonly T[]): T | null {
  let best: T | null = null;
  for (const o of offers) {
    if (!isBuyable(o)) continue;
    if (!best || compare(o, best) < 0) best = o;
  }
  return best;
}

function compare(a: OfferLike, b: OfferLike): number {
  return (
    a.priceFils - b.priceFils ||
    Number(b.express) - Number(a.express) ||
    Number(b.sellerIsLooma) - Number(a.sellerIsLooma) ||
    (b.sellerRating ?? 0) - (a.sellerRating ?? 0) ||
    a.id.localeCompare(b.id)
  );
}
