import { Test } from "@nestjs/testing";
import { INestApplication } from "@nestjs/common";
import request from "supertest";
import { AppModule } from "../src/app.module";

// Needs a migrated and seeded database (pnpm infra:up, db:deploy, db:seed).
describe.skipIf(!process.env.DATABASE_URL)("catalog API", () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication["getHttpServer"]>;

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    await app.init();
    http = app.getHttpServer();
  });
  afterAll(() => app.close());

  it("lists brands and categories with counts", async () => {
    const brands = (await request(http).get("/brands").expect(200)).body;
    expect(brands).toHaveLength(8);
    expect(brands[0]).toMatchObject({ slug: expect.any(String), productCount: expect.any(Number) });

    const cats = (await request(http).get("/categories").expect(200)).body;
    expect(cats.map((c: { slug: string }) => c.slug)).toContain("shoes");
  });

  it("lists products with pagination", async () => {
    const res = (await request(http).get("/products?limit=10&page=2").expect(200)).body;
    expect(res.limit).toBe(10);
    expect(res.page).toBe(2);
    expect(res.items).toHaveLength(10);
    expect(res.total).toBeGreaterThan(20);
  });

  it("looks up products by exact slug, in any order", async () => {
    const all = (await request(http).get("/products?limit=5").expect(200)).body.items as { slug: string }[];
    const slugs = all.slice(0, 3).map((p) => p.slug);
    const res = (await request(http).get(`/products?slug=${slugs.join(",")}&limit=60`).expect(200)).body;
    expect(res.items.map((p: { slug: string }) => p.slug).sort()).toEqual([...slugs].sort());
    expect((await request(http).get("/products?slug=no-such-product").expect(200)).body.items).toEqual([]);
  });

  it("filters by category, gender, brand and size", async () => {
    const res = (await request(http).get("/products?category=shoes&gender=men&brand=velox&limit=60").expect(200)).body;
    expect(res.items.length).toBeGreaterThan(0);
    for (const p of res.items) {
      expect(p.category.slug).toBe("shoes");
      expect(p.gender).toBe("MEN");
      expect(p.brand.slug).toBe("velox");
    }
    const sized = (await request(http).get("/products?category=shoes&size=42&limit=60").expect(200)).body;
    for (const p of sized.items) expect(p.sizesInStock).toContain("42");
  });

  it("filters by price range (AED) using the buy-box price", async () => {
    const res = (await request(http).get("/products?minPrice=100&maxPrice=300&limit=60").expect(200)).body;
    expect(res.items.length).toBeGreaterThan(0);
    for (const p of res.items) {
      expect(p.priceFils).toBeGreaterThanOrEqual(10000);
      expect(p.priceFils).toBeLessThanOrEqual(30000);
    }
  });

  it("filters sale and express", async () => {
    const sale = (await request(http).get("/products?sale=true&limit=60").expect(200)).body;
    expect(sale.items.length).toBeGreaterThan(0);
    for (const p of sale.items) expect(p.wasPriceFils).toBeGreaterThan(p.priceFils);

    const express = (await request(http).get("/products?express=true&limit=60").expect(200)).body;
    for (const p of express.items) expect(p.express).toBe(true);
  });

  it("sorts by price", async () => {
    const asc = (await request(http).get("/products?sort=price_asc&limit=60").expect(200)).body.items;
    const prices = asc.map((p: { priceFils: number }) => p.priceFils);
    expect(prices).toEqual([...prices].sort((a, b) => a - b));
    const desc = (await request(http).get("/products?sort=price_desc&limit=60").expect(200)).body.items;
    expect(desc[0].priceFils).toBeGreaterThanOrEqual(desc[desc.length - 1].priceFils);
  });

  it("rejects invalid query parameters", async () => {
    const res = await request(http).get("/products?limit=500&sort=cheapest").expect(400);
    expect(res.body.errors.map((e: { field: string }) => e.field).sort()).toEqual(["limit", "sort"]);
  });

  it("returns product detail whose buy box is the cheapest buyable offer", async () => {
    const first = (await request(http).get("/products?limit=1").expect(200)).body.items[0];
    const p = (await request(http).get(`/products/${first.slug}`).expect(200)).body;
    expect(p.variants.length).toBeGreaterThan(0);
    for (const v of p.variants) {
      if (!v.inStock) continue;
      const cheapest = Math.min(...v.offers.map((o: { priceFils: number }) => o.priceFils));
      expect(v.buyBox.priceFils).toBe(cheapest);
    }
  });

  it("returns 404 for unknown product and seller", async () => {
    await request(http).get("/products/does-not-exist").expect(404);
    await request(http).get("/sellers/does-not-exist").expect(404);
  });

  it("returns a seller profile", async () => {
    const s = (await request(http).get("/sellers/athleap").expect(200)).body;
    expect(s).toMatchObject({ slug: "athleap", isLooma: true });
    expect(s.productCount).toBeGreaterThan(0);
  });
});
