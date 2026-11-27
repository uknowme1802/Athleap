import { Injectable, Logger } from "@nestjs/common";
import { z } from "zod";
import { CatalogService } from "../catalog/catalog.service";
import { listProductsQuery } from "../catalog/catalog.dto";
import { MeiliClient } from "./meili.client";
import { PRODUCTS_INDEX, ProductDoc } from "./search.indexer";

/** Same filters as the product listing, plus ranking by relevance (the default when searching by text). */
export const searchQuery = listProductsQuery.omit({ sort: true }).extend({
  sort: z.enum(["relevance", "newest", "price_asc", "price_desc"]).optional(),
});
export type SearchQuery = z.infer<typeof searchQuery>;

export const suggestQuery = z.object({ q: z.string().trim().min(1).max(60) });

const FACETS = ["brandSlug", "categorySlug", "gender", "sizes", "sellerSlugs"];

/** A Meilisearch string literal. Values come from users, so quotes and backslashes are escaped. */
const lit = (v: string) => `"${v.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
const inList = (attr: string, values: string[]) => `${attr} IN [${values.map(lit).join(", ")}]`;

export function buildFilter(q: SearchQuery): string[] {
  const f: string[] = [];
  if (q.gender?.length) f.push(inList("gender", q.gender.map((g) => g.toUpperCase())));
  if (q.category?.length) f.push(inList("categorySlug", q.category));
  if (q.brand?.length) f.push(inList("brandSlug", q.brand));
  if (q.seller?.length) f.push(inList("sellerSlugs", q.seller));
  if (q.slug?.length) f.push(inList("slug", q.slug));
  if (q.size?.length) f.push(inList("sizes", q.size));
  if (q.minPrice !== undefined) f.push(`priceFils >= ${Math.round(q.minPrice * 100)}`);
  if (q.maxPrice !== undefined) f.push(`priceFils <= ${Math.round(q.maxPrice * 100)}`);
  if (q.sale) f.push("onSale = true");
  if (q.express) f.push("express = true");
  return f;
}

export function buildSort(q: SearchQuery): string[] | undefined {
  const sort = q.sort ?? (q.q ? "relevance" : "newest");
  if (sort === "relevance") return undefined; // Meilisearch's own ranking
  if (sort === "price_asc") return ["priceFils:asc"];
  if (sort === "price_desc") return ["priceFils:desc"];
  return ["createdAtTs:desc"];
}

function toItem(d: ProductDoc) {
  return {
    slug: d.slug,
    title: d.title,
    gender: d.gender,
    brand: { slug: d.brandSlug, name: d.brandName },
    category: { slug: d.categorySlug, name: d.categoryName },
    images: d.images,
    colour: d.colour,
    priceFils: d.priceFils,
    wasPriceFils: d.wasPriceFils,
    buyBoxSeller: d.buyBoxSeller,
    sellerCount: d.sellerCount,
    express: d.express,
    sizesInStock: d.sizes,
  };
}

@Injectable()
export class SearchService {
  private readonly log = new Logger(SearchService.name);

  constructor(
    private readonly meili: MeiliClient,
    private readonly catalog: CatalogService,
  ) {}

  /** Meilisearch when it is running, the database listing otherwise. `engine` says which answered. */
  async search(q: SearchQuery) {
    if (this.meili.enabled) {
      try {
        const r = await this.meili.search<ProductDoc>(PRODUCTS_INDEX, {
          q: q.q,
          filter: buildFilter(q),
          sort: buildSort(q),
          facets: FACETS,
          page: q.page,
          hitsPerPage: q.limit,
        });
        return {
          engine: "meilisearch" as const,
          total: r.totalHits,
          page: q.page,
          limit: q.limit,
          items: r.hits.map(toItem),
          facets: r.facetDistribution ?? {},
        };
      } catch (e) {
        this.log.warn(`Meilisearch unavailable, answering from the database: ${e}`);
      }
    }
    const sort = q.sort === "relevance" || !q.sort ? "newest" : q.sort;
    const r = await this.catalog.listProducts({ ...q, sort });
    return { engine: "database" as const, ...r, facets: {} };
  }

  /** Quick matches for the search box. */
  async suggest(text: string) {
    const r = await this.search({ q: text, page: 1, limit: 6 });
    return {
      engine: r.engine,
      items: r.items.map((i) => ({ slug: i.slug, title: i.title, brand: i.brand.name, image: i.images[0] ?? null })),
    };
  }
}
