import { describe, expect, it } from "vitest";
import { artFor, brandColor, colorsFor } from "../lib/art";
import { compareSizes } from "../lib/sizes";
import { toProductQuery } from "../lib/shop-query";

describe("shop URL to API query", () => {
  it("maps filters, flags and prices", () => {
    expect(toProductQuery({ brand: "velox,halo", category: "shoes", gender: "men", size: "42", min: "100", max: "500", sale: "1", express: "1", sort: "price-asc", page: "3" })).toMatchObject({
      brand: ["velox", "halo"],
      category: ["shoes"],
      gender: ["men"],
      size: ["42"],
      minPrice: 100,
      maxPrice: 500,
      sale: true,
      express: true,
      sort: "price_asc",
      page: 3,
      limit: 24,
    });
  });

  it("uses relevance for text searches and newest otherwise", () => {
    expect(toProductQuery({ q: "  aero  " })).toMatchObject({ q: "aero", sort: "relevance" });
    expect(toProductQuery({})).toMatchObject({ q: undefined, sort: "newest", page: 1, sale: undefined });
    expect(toProductQuery({ q: "aero", sort: "new" }).sort).toBe("newest");
  });

  it("ignores junk values instead of failing", () => {
    const q = toProductQuery({ min: "abc", max: "-5", page: "0", sale: "0", sort: "bogus" });
    expect(q).toMatchObject({ minPrice: undefined, maxPrice: undefined, page: 1, sale: undefined, sort: "newest" });
  });

  it("takes the first value when a parameter is repeated", () => {
    expect(toProductQuery({ q: ["a", "b"] }).q).toBe("a");
  });
});

describe("sizes", () => {
  it("sorts numbers, clothing sizes and kids sizes sensibly", () => {
    expect(["44", "9", "40", "100"].sort(compareSizes)).toEqual(["9", "40", "44", "100"]);
    expect(["XL", "S", "XXL", "M", "XS"].sort(compareSizes)).toEqual(["XS", "S", "M", "XL", "XXL"]);
    expect(["10-11Y", "4-5Y", "6-7Y"].sort(compareSizes)).toEqual(["4-5Y", "6-7Y", "10-11Y"]);
  });
});

describe("artwork", () => {
  it("colours products by colour name and is stable for unknown names", () => {
    expect(colorsFor("Ocean Blue")[0]).toBe("#2b5fd9");
    expect(colorsFor("Black / White")[0]).toBe("#1d1d24");
    expect(colorsFor("Mystery Hue")).toEqual(colorsFor("Mystery Hue"));
    expect(colorsFor(null)).toHaveLength(2);
  });
  it("falls back to a plain tee for unknown categories", () => {
    expect(artFor("shoes")).toBe("shoes");
    expect(artFor("socks")).toBe("tshirts");
    expect(artFor(undefined)).toBe("tshirts");
  });
  it("gives each brand a stable accent colour", () => {
    expect(brandColor("velox")).toBe(brandColor("velox"));
    expect(brandColor("velox")).toMatch(/^#[0-9a-f]{6}$/);
  });
});
