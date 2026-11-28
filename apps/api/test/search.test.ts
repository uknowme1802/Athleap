import { INestApplication } from "@nestjs/common";
import { PrismaClient } from "@prisma/client";
import request from "supertest";
import { MeiliClient, MeiliSearchBody } from "../src/search/meili.client";
import { SearchIndexer } from "../src/search/search.indexer";
import { buildFilter, buildSort, searchQuery } from "../src/search/search.service";
import { bootApp, TestApp } from "./helpers";

const parse = (q: Record<string, string>) => searchQuery.parse(q);

describe("search query building", () => {
  it("turns filters into Meilisearch filter strings", () => {
    const f = buildFilter(
      parse({ gender: "men,women", brand: "nike", size: "42", minPrice: "100", maxPrice: "250.5", sale: "true", express: "true" }),
    );
    expect(f).toEqual([
      'gender IN ["MEN", "WOMEN"]',
      'brandSlug IN ["nike"]',
      'sizes IN ["42"]',
      "priceFils >= 10000",
      "priceFils <= 25050",
      "onSale = true",
      "express = true",
    ]);
  });

  it("escapes quotes and backslashes so a value cannot break out of the filter", () => {
    const [f] = buildFilter(parse({ brand: 'a" OR brandSlug != "x,b\\c' }));
    expect(f).toBe('brandSlug IN ["a\\" OR brandSlug != \\"x", "b\\\\c"]');
  });

  it("ignores false flags and picks sort by intent", () => {
    expect(buildFilter(parse({ sale: "false" }))).toEqual([]);
    expect(buildSort(parse({ q: "nike" }))).toBeUndefined(); // relevance
    expect(buildSort(parse({}))).toEqual(["createdAtTs:desc"]);
    expect(buildSort(parse({ q: "nike", sort: "price_asc" }))).toEqual(["priceFils:asc"]);
    expect(buildSort(parse({ sort: "price_desc" }))).toEqual(["priceFils:desc"]);
  });
});

/** A stand-in for Meilisearch that records what it is asked. */
class FakeMeili extends MeiliClient {
  override enabled = true;
  searches: MeiliSearchBody[] = [];
  added: { id: string }[] = [];
  deleted: string[] = [];
  configured: string[] = [];
  fail = false;
  failAdd = false;
  ids: string[] = [];
  async search<T>(_i: string, body: MeiliSearchBody) {
    this.searches.push(body);
    if (this.fail) throw new Error("connection refused");
    return {
      hits: [
        {
          id: "p1", slug: "air-max", title: "Air Max", gender: "MEN", brandSlug: "nike", brandName: "Nike",
          categorySlug: "shoes", categoryName: "Shoes", images: ["a.webp"], colour: "Black", priceFils: 40000,
          wasPriceFils: 50000, onSale: true, buyBoxSeller: "athleap", sellerSlugs: ["athleap"], sellerCount: 1,
          express: true, sizes: ["42"], createdAtTs: 1,
        },
      ] as unknown as T[],
      totalHits: 41,
      facetDistribution: { brandSlug: { nike: 41 } },
    };
  }
  async configure(index: string) {
    this.configured.push(index);
  }
  async addDocuments(_i: string, docs: object[]) {
    if (this.failAdd) throw new Error("down");
    this.added.push(...(docs as { id: string }[]));
  }
  async deleteDocuments(_i: string, ids: string[]) {
    this.deleted.push(...ids);
  }
  async listIds() {
    return this.ids;
  }
}

describe.skipIf(!process.env.DATABASE_URL)("search API", () => {
  let t: TestApp;
  let app: INestApplication;
  let meili: FakeMeili;
  const db = new PrismaClient();

  beforeAll(async () => {
    meili = new FakeMeili({} as never);
    t = await bootApp((b) => b.overrideProvider(MeiliClient).useValue(meili));
    app = t.app;
  });
  afterAll(async () => {
    await app.close();
    await db.$disconnect();
  });
  beforeEach(() => {
    meili.searches = [];
    meili.added = [];
    meili.deleted = [];
    meili.fail = false;
    meili.failAdd = false;
  });

  it("answers from Meilisearch in the same shape as the product listing", async () => {
    const res = await request(t.http).get("/search?q=air&brand=nike&page=2&limit=10").expect(200);
    expect(res.body).toMatchObject({
      engine: "meilisearch",
      total: 41,
      page: 2,
      limit: 10,
      facets: { brandSlug: { nike: 41 } },
      items: [
        {
          slug: "air-max",
          brand: { slug: "nike", name: "Nike" },
          category: { slug: "shoes", name: "Shoes" },
          priceFils: 40000,
          sizesInStock: ["42"],
        },
      ],
    });
    expect(meili.searches[0]).toMatchObject({ q: "air", filter: ['brandSlug IN ["nike"]'], page: 2, hitsPerPage: 10 });
  });

  it("falls back to the database when Meilisearch is down", async () => {
    meili.fail = true;
    const res = await request(t.http).get("/search?limit=5").expect(200);
    expect(res.body.engine).toBe("database");
    expect(res.body.items.length).toBeGreaterThan(0);
    expect(res.body.items[0]).toHaveProperty("priceFils");
  });

  it("applies filters in the database fallback too", async () => {
    meili.fail = true;
    const all = await request(t.http).get("/search?limit=60").expect(200);
    const brand = all.body.items[0].brand.slug;
    const res = await request(t.http).get(`/search?brand=${brand}&limit=60`).expect(200);
    expect(res.body.items.length).toBeGreaterThan(0);
    expect(res.body.items.every((i: { brand: { slug: string } }) => i.brand.slug === brand)).toBe(true);
  });

  it("rejects bad parameters", async () => {
    await request(t.http).get("/search?limit=1000").expect(400);
    await request(t.http).get("/search?sort=bogus").expect(400);
  });

  it("suggests products for the search box", async () => {
    const res = await request(t.http).get("/search/suggest?q=air").expect(200);
    expect(res.body.items[0]).toEqual({ slug: "air-max", title: "Air Max", brand: "Nike", image: "a.webp" });
    await request(t.http).get("/search/suggest").expect(400);
  });

  describe("index sync", () => {
    it("rebuilds the index: documents for listable products, removal of stale ones", async () => {
      const indexer = app.get(SearchIndexer);
      meili.ids = ["gone-product"];
      const r = await indexer.reindexAll();
      expect(meili.configured).toContain("products");
      expect(r.indexed).toBeGreaterThan(0);
      expect(r.removed).toBe(1);
      expect(meili.deleted).toEqual(["gone-product"]);
      const doc = meili.added[0] as unknown as Record<string, unknown>;
      expect(doc).toMatchObject({ priceFils: expect.any(Number), sellerCount: expect.any(Number) });
      expect((doc.sizes as string[]).length).toBeGreaterThan(0);
    });

    it("updates one product when its offers change, and removes it when nothing is buyable", async () => {
      const indexer = app.get(SearchIndexer);
      const product = await db.product.findFirstOrThrow({
        where: { isPublished: true, variants: { some: { offers: { some: { status: "ACTIVE", stock: { gt: 0 } } } } } },
        include: { variants: { include: { offers: true } } },
      });
      indexer.queueProducts([product.id]);
      await indexer.flush();
      expect(meili.added.map((d) => d.id)).toEqual([product.id]);
      expect(meili.deleted).toEqual([]);

      const offerIds = product.variants.flatMap((v) => v.offers.map((o) => o.id));
      const before = await db.offer.findMany({ where: { id: { in: offerIds } }, select: { id: true, status: true } });
      await db.offer.updateMany({ where: { id: { in: offerIds } }, data: { status: "PAUSED" } });
      try {
        meili.added = [];
        indexer.queueProducts([product.id]);
        await indexer.flush();
        expect(meili.added).toEqual([]);
        expect(meili.deleted).toEqual([product.id]);
      } finally {
        for (const o of before) await db.offer.update({ where: { id: o.id }, data: { status: o.status } });
      }
    });

    it("keeps queued changes when Meilisearch fails, so the next flush retries them", async () => {
      const indexer = app.get(SearchIndexer);
      const product = await db.product.findFirstOrThrow({ where: { isPublished: true } });
      meili.failAdd = true;
      indexer.queueProducts([product.id]);
      await expect(indexer.flush()).rejects.toThrow("down");
      meili.failAdd = false;
      await indexer.flush();
      expect(meili.added.map((d) => d.id)).toContain(product.id);
    });
  });
});
