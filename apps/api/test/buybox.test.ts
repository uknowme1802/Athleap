import { OfferLike, pickBuyBox } from "@looma/shared";

const offer = (over: Partial<OfferLike> & { id: string }): OfferLike => ({
  priceFils: 10000,
  stock: 5,
  reserved: 0,
  express: false,
  status: "ACTIVE",
  sellerStatus: "APPROVED",
  sellerIsLooma: false,
  sellerRating: 4.5,
  ...over,
});

describe("pickBuyBox", () => {
  it("picks the lowest price", () => {
    const win = pickBuyBox([offer({ id: "a", priceFils: 12000 }), offer({ id: "b", priceFils: 9000 }), offer({ id: "c" })]);
    expect(win?.id).toBe("b");
  });

  it("skips offers that cannot be bought", () => {
    const win = pickBuyBox([
      offer({ id: "cheap-paused", priceFils: 1000, status: "PAUSED" }),
      offer({ id: "cheap-pending-review", priceFils: 1000, status: "PENDING_REVIEW" }),
      offer({ id: "cheap-suspended-seller", priceFils: 1000, sellerStatus: "SUSPENDED" }),
      offer({ id: "cheap-out-of-stock", priceFils: 1000, stock: 0 }),
      offer({ id: "cheap-all-reserved", priceFils: 1000, stock: 3, reserved: 3 }),
      offer({ id: "ok", priceFils: 5000 }),
    ]);
    expect(win?.id).toBe("ok");
  });

  it("returns null when nothing is buyable", () => {
    expect(pickBuyBox([offer({ id: "a", stock: 0 })])).toBeNull();
    expect(pickBuyBox([])).toBeNull();
  });

  it("breaks price ties by express, then Athleap stock, then rating, then id", () => {
    expect(pickBuyBox([offer({ id: "a" }), offer({ id: "b", express: true })])?.id).toBe("b");
    expect(pickBuyBox([offer({ id: "a" }), offer({ id: "b", sellerIsLooma: true })])?.id).toBe("b");
    expect(pickBuyBox([offer({ id: "a", sellerRating: 4.1 }), offer({ id: "b", sellerRating: 4.9 })])?.id).toBe("b");
    expect(pickBuyBox([offer({ id: "b" }), offer({ id: "a" })])?.id).toBe("a");
  });

  it("is independent of input order", () => {
    const offers = [offer({ id: "a" }), offer({ id: "b", express: true }), offer({ id: "c", priceFils: 9000 })];
    expect(pickBuyBox(offers)?.id).toBe(pickBuyBox([...offers].reverse())?.id);
  });
});
