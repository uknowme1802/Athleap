import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { isBuyable, OfferLike, pickBuyBox } from "@looma/shared";
import { PrismaService } from "../prisma/prisma.service";
import { MeiliClient } from "./meili.client";

export const PRODUCTS_INDEX = "products";

/** One product as stored in the search index. Also what a search result item is made from. */
export interface ProductDoc {
  id: string;
  slug: string;
  title: string;
  description: string | null;
  gender: string;
  brandSlug: string;
  brandName: string;
  categorySlug: string;
  categoryName: string;
  images: string[];
  colour: string | null;
  priceFils: number;
  wasPriceFils: number | null;
  onSale: boolean;
  buyBoxSeller: string;
  sellerSlugs: string[];
  sellerCount: number;
  express: boolean;
  sizes: string[];
  createdAtTs: number;
}

export const INDEX_SETTINGS = {
  searchableAttributes: ["title", "brandName", "categoryName", "colour", "description"],
  filterableAttributes: ["slug", "gender", "brandSlug", "categorySlug", "sellerSlugs", "sizes", "priceFils", "onSale", "express"],
  sortableAttributes: ["priceFils", "createdAtTs"],
  // Brand and product names are often short; allow one typo from 4 letters, two from 8.
  typoTolerance: { minWordSizeForTypos: { oneTypo: 4, twoTypos: 8 } },
} as const;

const productInclude = {
  brand: { select: { slug: true, name: true } },
  category: { select: { slug: true, name: true } },
  variants: {
    orderBy: { size: "asc" },
    include: { offers: { include: { seller: { select: { slug: true, status: true, isLooma: true, rating: true } } } } },
  },
} satisfies Prisma.ProductInclude;
type ProductRow = Prisma.ProductGetPayload<{ include: typeof productInclude }>;

/** The search document for a product, or null when it cannot currently be bought (so it is not listed). */
export function buildDoc(p: ProductRow): ProductDoc | null {
  if (!p.isPublished) return null;
  const offers = p.variants.flatMap((v) =>
    v.offers.map((o) => ({
      ...o,
      sellerStatus: o.seller.status,
      sellerIsLooma: o.seller.isLooma,
      sellerRating: o.seller.rating,
    })),
  );
  const buyable = offers.filter((o) => isBuyable(o as OfferLike));
  const bb = pickBuyBox(offers);
  if (!bb) return null;
  const sizes = p.variants
    .filter((v) => v.offers.some((o) => buyable.some((b) => b.id === o.id)))
    .map((v) => v.size);
  return {
    id: p.id,
    slug: p.slug,
    title: p.title,
    description: p.description,
    gender: p.gender,
    brandSlug: p.brand.slug,
    brandName: p.brand.name,
    categorySlug: p.category.slug,
    categoryName: p.category.name,
    images: p.images,
    colour: p.variants[0]?.colour ?? null,
    priceFils: bb.priceFils,
    wasPriceFils: bb.wasPriceFils,
    onSale: !!bb.wasPriceFils && bb.wasPriceFils > bb.priceFils,
    buyBoxSeller: bb.seller.slug,
    sellerSlugs: [...new Set(buyable.map((o) => o.seller.slug))],
    sellerCount: new Set(buyable.map((o) => o.sellerId)).size,
    express: buyable.some((o) => o.express),
    sizes: [...new Set(sizes)],
    createdAtTs: p.createdAt.getTime(),
  };
}

const FLUSH_AFTER_MS = 500;
const FULL_REINDEX_EVERY_MS = 15 * 60_000;

/**
 * Keeps the search index in step with the database. Other modules call `queueVariants` or
 * `queueProducts` after changing offers; changes are batched and applied shortly after. A full
 * rebuild runs on a timer as a safety net. Every method is best-effort: a search outage never
 * fails the request that changed the data.
 */
@Injectable()
export class SearchIndexer implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(SearchIndexer.name);
  private pending = new Set<string>();
  private flushTimer?: NodeJS.Timeout;
  private fullTimer?: NodeJS.Timeout;

  constructor(
    private readonly db: PrismaService,
    private readonly meili: MeiliClient,
  ) {}

  get enabled() {
    return this.meili.enabled;
  }

  onModuleInit() {
    if (!this.meili.enabled) return;
    this.reindexAll().catch((e) => this.log.warn(`Initial search index build skipped (is Meilisearch running?): ${e}`));
    this.fullTimer = setInterval(() => {
      this.reindexAll().catch((e) => this.log.error(`Search reindex failed: ${e}`));
    }, FULL_REINDEX_EVERY_MS);
    this.fullTimer.unref();
  }

  onModuleDestroy() {
    if (this.flushTimer) clearTimeout(this.flushTimer);
    if (this.fullTimer) clearInterval(this.fullTimer);
  }

  queueProducts(productIds: Iterable<string>) {
    for (const id of productIds) this.pending.add(id);
    if (this.pending.size === 0 || !this.meili.enabled || this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = undefined;
      this.flush().catch((e) => this.log.error(`Search update failed: ${e}`));
    }, FLUSH_AFTER_MS);
    this.flushTimer.unref();
  }

  async queueVariants(variantIds: string[]) {
    if (!this.meili.enabled || variantIds.length === 0) return;
    const rows = await this.db.variant.findMany({ where: { id: { in: variantIds } }, select: { productId: true } });
    this.queueProducts(rows.map((r) => r.productId));
  }

  async queueOffers(offerIds: string[]) {
    if (!this.meili.enabled || offerIds.length === 0) return;
    const rows = await this.db.offer.findMany({
      where: { id: { in: offerIds } },
      select: { variant: { select: { productId: true } } },
    });
    this.queueProducts(rows.map((r) => r.variant.productId));
  }

  /** Applies queued changes now. */
  async flush(): Promise<void> {
    const ids = [...this.pending];
    this.pending.clear();
    if (ids.length === 0 || !this.meili.enabled) return;
    try {
      await this.syncProducts(ids);
    } catch (e) {
      for (const id of ids) this.pending.add(id); // try again on the next change or full rebuild
      throw e;
    }
  }

  private async syncProducts(ids: string[]) {
    const rows = await this.db.product.findMany({ where: { id: { in: ids } }, include: productInclude });
    const docs = rows.map(buildDoc).filter((d): d is ProductDoc => d !== null);
    const live = new Set(docs.map((d) => d.id));
    await this.meili.addDocuments(PRODUCTS_INDEX, docs);
    await this.meili.deleteDocuments(PRODUCTS_INDEX, ids.filter((id) => !live.has(id)));
  }

  /** Rebuilds the whole index: settings, every listable product, and removal of stale entries. */
  async reindexAll(): Promise<{ indexed: number; removed: number }> {
    await this.meili.configure(PRODUCTS_INDEX, INDEX_SETTINGS);
    const liveIds = new Set<string>();
    for (let cursor: string | undefined; ; ) {
      const rows = await this.db.product.findMany({
        where: { isPublished: true },
        include: productInclude,
        orderBy: { id: "asc" },
        take: 200,
        ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
      });
      if (rows.length === 0) break;
      const docs = rows.map(buildDoc).filter((d): d is ProductDoc => d !== null);
      await this.meili.addDocuments(PRODUCTS_INDEX, docs);
      for (const d of docs) liveIds.add(d.id);
      cursor = rows[rows.length - 1].id;
    }
    const stale = (await this.meili.listIds(PRODUCTS_INDEX)).filter((id) => !liveIds.has(id));
    await this.meili.deleteDocuments(PRODUCTS_INDEX, stale);
    return { indexed: liveIds.size, removed: stale.length };
  }
}
