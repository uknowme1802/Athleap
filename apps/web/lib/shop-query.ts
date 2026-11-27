import type { ProductQuery } from "@looma/api-client";
import { PAGE_SIZE } from "./constants";

type Params = Record<string, string | string[] | undefined>;

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const list = (v: string | string[] | undefined) =>
  (first(v) ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
const num = (v: string | string[] | undefined) => {
  const n = Number(first(v));
  return first(v) && Number.isFinite(n) && n >= 0 ? n : undefined;
};

/** The shop page's URL (`?brand=velox&sort=price-asc&sale=1`) as an API query. */
export function toProductQuery(p: Params): ProductQuery {
  const sort = first(p.sort);
  const q = first(p.q)?.trim();
  const page = Math.max(1, Math.floor(Number(first(p.page)) || 1));
  return {
    q: q || undefined,
    gender: list(p.gender),
    category: list(p.category),
    brand: list(p.brand),
    size: list(p.size),
    minPrice: num(p.min),
    maxPrice: num(p.max),
    sale: first(p.sale) === "1" ? true : undefined,
    express: first(p.express) === "1" ? true : undefined,
    sort: sort === "new" ? "newest" : sort === "price-asc" ? "price_asc" : sort === "price-desc" ? "price_desc" : q ? "relevance" : "newest",
    page,
    limit: PAGE_SIZE,
  };
}
