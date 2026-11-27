import { INestApplication } from "@nestjs/common";
import { PrismaClient } from "@prisma/client";
import request from "supertest";
import { parseCsv } from "../src/sellers/csv";
import { parseOfferRow } from "../src/sellers/sellers.dto";
import { bootApp, TestApp } from "./helpers";

describe("csv reader", () => {
  it("reads headers, quotes, doubled quotes, CRLF and a byte-order mark", () => {
    const rows = parseCsv('﻿SKU, Price_AED ,stock\r\n"A,1",10,5\r\n"say ""hi""",20,\r\n\r\n');
    expect(rows).toEqual([
      { sku: "A,1", price_aed: "10", stock: "5" },
      { sku: 'say "hi"', price_aed: "20", stock: "" },
    ]);
  });

  it("supports line breaks inside quotes and a missing final newline", () => {
    expect(parseCsv('a,b\n"x\ny",2')).toEqual([{ a: "x\ny", b: "2" }]);
  });

  it("returns nothing for an empty file and rejects an unclosed quote", () => {
    expect(parseCsv("")).toEqual([]);
    expect(parseCsv("a,b\n")).toEqual([]);
    expect(() => parseCsv('a\n"oops')).toThrow();
  });
});

describe("offer rows", () => {
  const row = (o: Record<string, string>) => parseOfferRow({ sku: "S1", price_aed: "249", stock: "5", ...o });

  it("reads AED amounts into fils", () => {
    expect(row({})).toMatchObject({ ok: true, value: { sku: "S1", priceFils: 24900, stock: 5, express: false, wasPriceFils: null } });
    expect(row({ price_aed: "1,249.50", was_price_aed: "AED 1,999", express: "Yes" })).toMatchObject({
      ok: true,
      value: { priceFils: 124950, wasPriceFils: 199900, express: true },
    });
  });

  it("explains what is wrong in plain words", () => {
    expect(row({ sku: "" })).toEqual({ ok: false, error: "sku is missing" });
    expect(row({ price_aed: "abc" })).toMatchObject({ ok: false, error: expect.stringContaining("price_aed") });
    expect(row({ price_aed: "0" })).toMatchObject({ ok: false });
    expect(row({ stock: "-1" })).toMatchObject({ ok: false, error: expect.stringContaining("stock") });
    expect(row({ stock: "2.5" })).toMatchObject({ ok: false });
    expect(row({ express: "maybe" })).toMatchObject({ ok: false, error: expect.stringContaining("express") });
    expect(row({ was_price_aed: "100" })).toMatchObject({ ok: false, error: expect.stringContaining("original price") });
  });
});

const application = {
  businessName: "Test Sports Trading LLC",
  tradeLicenceNo: "TL-123456",
  vatNumber: "100123456700003",
  bankName: "Emirates NBD",
  iban: "ae07 0331 2345 6789 0123 456",
};

describe.skipIf(!process.env.DATABASE_URL)("seller centre and admin", () => {
  let t: TestApp;
  let app: INestApplication;
  const db = new PrismaClient();
  const sellerIds: string[] = [];
  const userIds: string[] = [];
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  let admin: { auth: Record<string, string> };
  let brand: { id: string; slug: string };
  let variants: { id: string; sku: string }[] = [];
  let otherBrandVariant: { sku: string };

  /** Signs in a new user and has them apply as a seller. */
  async function newSeller(name = application.businessName) {
    const u = await t.signIn();
    userIds.push(u.userId);
    const res = await request(t.http).post("/seller/apply").set(u.auth).send({ ...application, businessName: name }).expect(201);
    const s = await db.seller.findUniqueOrThrow({ where: { slug: res.body.slug } });
    sellerIds.push(s.id);
    return { ...u, sellerId: s.id, slug: s.slug };
  }

  async function approvedSeller(name?: string) {
    const s = await newSeller(name);
    await request(t.http).post(`/admin/sellers/${s.sellerId}/status`).set(admin.auth).send({ status: "APPROVED" }).expect(200);
    return s;
  }

  async function authorise(s: { auth: Record<string, string> }) {
    const r = await request(t.http).post("/seller/brand-requests").set(s.auth).send({ brandSlug: brand.slug, evidenceUrl: "https://example.com/letter.pdf" }).expect(201);
    await request(t.http).post(`/admin/brand-requests/${r.body.id}/review`).set(admin.auth).send({ decision: "APPROVE" }).expect(200);
  }

  beforeAll(async () => {
    t = await bootApp();
    app = t.app;

    // The seeded admin signs in like anyone else, with an SMS code.
    const phone = "+971500000000";
    await request(t.http).post("/auth/otp/request").send({ phone }).expect(200);
    const res = await request(t.http).post("/auth/otp/verify").send({ phone, code: t.sms.lastCode(phone) }).expect(200);
    admin = { auth: auth(res.body.accessToken) };

    const product = await db.product.findFirstOrThrow({
      where: { isPublished: true, variants: { some: {} } },
      orderBy: { slug: "asc" },
      include: { brand: true, variants: { orderBy: { sku: "asc" } } },
    });
    brand = { id: product.brand.id, slug: product.brand.slug };
    variants = product.variants.slice(0, 4).map((v) => ({ id: v.id, sku: v.sku }));
    if (variants.length < 4) throw new Error("seed product has too few variants");
    otherBrandVariant = await db.variant.findFirstOrThrow({
      where: { product: { isPublished: true, brandId: { not: brand.id } } },
      select: { sku: true },
    });
  });

  afterAll(async () => {
    await db.offer.deleteMany({ where: { sellerId: { in: sellerIds } } });
    await db.seller.deleteMany({ where: { id: { in: sellerIds } } });
    await db.auditLog.deleteMany({ where: { OR: [{ actorId: { in: userIds } }, { entityId: { in: sellerIds } }] } });
    await db.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
    await db.$disconnect();
  });

  describe("applying to sell", () => {
    it("requires sign-in", async () => {
      await request(t.http).post("/seller/apply").send(application).expect(401);
      await request(t.http).get("/seller/me").expect(401);
    });

    it("validates the business details", async () => {
      const u = await t.signIn();
      userIds.push(u.userId);
      const post = (b: object) => request(t.http).post("/seller/apply").set(u.auth).send(b);
      await post({ ...application, businessName: "x" }).expect(400);
      await post({ ...application, vatNumber: "123" }).expect(400);
      await post({ ...application, iban: "GB29NWBK60161331926819" }).expect(400);
      await post({ ...application, tradeLicenceNo: undefined }).expect(400);
    });

    it("creates a pending application, hides most of the IBAN and makes the user seller staff", async () => {
      const s = await newSeller();
      const me = await request(t.http).get("/seller/me").set(s.auth).expect(200);
      expect(me.body).toMatchObject({
        status: "PENDING",
        role: "OWNER",
        businessName: application.businessName,
        commissionBps: 1500,
        offerCounts: {},
      });
      expect(me.body.slug).toMatch(/^test-sports-trading-llc/);
      expect(me.body.iban).toBe("AE07•••••••••••••••3456");
      expect(me.body.iban).not.toContain("0331");
      expect((await db.user.findUniqueOrThrow({ where: { id: s.userId } })).role).toBe("SELLER_STAFF");
      expect(await db.auditLog.count({ where: { entityId: s.sellerId, action: "seller.applied" } })).toBe(1);
    });

    it("gives two sellers with the same name different store addresses", async () => {
      const a = await newSeller("Same Name Shop");
      const b = await newSeller("Same Name Shop");
      expect(a.slug).not.toBe(b.slug);
    });

    it("allows one seller account per user", async () => {
      const s = await newSeller();
      await request(t.http).post("/seller/apply").set(s.auth).send(application).expect(409);
    });

    it("keeps customers out of the seller centre", async () => {
      const u = await t.signIn();
      userIds.push(u.userId);
      await request(t.http).get("/seller/me").set(u.auth).expect(403);
      await request(t.http).get("/seller/offers").set(u.auth).expect(403);
    });

    it("does not let a pending seller list anything", async () => {
      const s = await newSeller();
      await request(t.http).post("/seller/offers").set(s.auth).send({ sku: variants[0].sku, priceFils: 10000, stock: 5 }).expect(403);
      await request(t.http).post("/seller/offers/bulk").set(s.auth).send({ csv: "sku,price_aed,stock\nX,1,1" }).expect(403);
    });
  });

  describe("admin approval", () => {
    it("is for admins only", async () => {
      const u = await t.signIn();
      userIds.push(u.userId);
      await request(t.http).get("/admin/sellers").set(u.auth).expect(403);
      await request(t.http).get("/admin/sellers").expect(401);
    });

    it("lists applications, approves and suspends, and writes an audit trail", async () => {
      const s = await newSeller();
      const list = await request(t.http).get("/admin/sellers?status=PENDING&limit=100").set(admin.auth).expect(200);
      expect(list.body.items.map((x: { id: string }) => x.id)).toContain(s.sellerId);

      const ok = await request(t.http)
        .post(`/admin/sellers/${s.sellerId}/status`)
        .set(admin.auth)
        .send({ status: "APPROVED", commissionBps: 1200 })
        .expect(200);
      expect(ok.body).toMatchObject({ status: "APPROVED", commissionBps: 1200 });
      expect((await request(t.http).get("/seller/me").set(s.auth).expect(200)).body.status).toBe("APPROVED");

      await request(t.http).post(`/admin/sellers/${s.sellerId}/status`).set(admin.auth).send({ status: "REJECTED" }).expect(409);
      await request(t.http).post(`/admin/sellers/${s.sellerId}/status`).set(admin.auth).send({ status: "SUSPENDED" }).expect(200);
      expect(await db.auditLog.count({ where: { entityId: s.sellerId, action: "seller.status_changed" } })).toBe(2);
    });

    it("rejects bad status requests and unknown sellers", async () => {
      await request(t.http).post("/admin/sellers/nope/status").set(admin.auth).send({ status: "APPROVED" }).expect(404);
      await request(t.http).post("/admin/sellers/nope/status").set(admin.auth).send({ status: "PENDING" }).expect(400);
      await request(t.http).post("/admin/sellers/nope/status").set(admin.auth).send({ status: "APPROVED", commissionBps: 9000 }).expect(400);
    });

    it("will not approve a seller without bank and licence details", async () => {
      const u = await t.signIn();
      userIds.push(u.userId);
      const res = await request(t.http)
        .post("/seller/apply")
        .set(u.auth)
        .send({ businessName: "No Bank Trading", tradeLicenceNo: "TL-999" })
        .expect(201);
      const s = await db.seller.findUniqueOrThrow({ where: { slug: res.body.slug } });
      sellerIds.push(s.id);
      await request(t.http).post(`/admin/sellers/${s.id}/status`).set(admin.auth).send({ status: "APPROVED" }).expect(400);
    });

    it("keeps a suspended seller out", async () => {
      const s = await approvedSeller();
      await request(t.http).post(`/admin/sellers/${s.sellerId}/status`).set(admin.auth).send({ status: "SUSPENDED" }).expect(200);
      await request(t.http).post("/seller/offers").set(s.auth).send({ sku: variants[0].sku, priceFils: 10000, stock: 5 }).expect(403);
    });
  });

  describe("brand approval", () => {
    it("is needed before listing a brand", async () => {
      const s = await approvedSeller();
      await request(t.http).post("/seller/offers").set(s.auth).send({ sku: variants[0].sku, priceFils: 10000, stock: 5 }).expect(403);

      await request(t.http).post("/seller/brand-requests").set(s.auth).send({ brandSlug: "no-such-brand" }).expect(404);
      await request(t.http).post("/seller/brand-requests").set(s.auth).send({ brandSlug: brand.slug, evidenceUrl: "not a url" }).expect(400);
      const r = await request(t.http).post("/seller/brand-requests").set(s.auth).send({ brandSlug: brand.slug }).expect(201);
      expect(r.body.status).toBe("PENDING");
      await request(t.http).post("/seller/brand-requests").set(s.auth).send({ brandSlug: brand.slug }).expect(409);
      // Still pending, so still refused.
      await request(t.http).post("/seller/offers").set(s.auth).send({ sku: variants[0].sku, priceFils: 10000, stock: 5 }).expect(403);

      const pending = await request(t.http).get("/admin/brand-requests?limit=100").set(admin.auth).expect(200);
      expect(pending.body.items.map((x: { id: string }) => x.id)).toContain(r.body.id);

      await request(t.http).post(`/admin/brand-requests/${r.body.id}/review`).set(admin.auth).send({ decision: "APPROVE" }).expect(200);
      await request(t.http).post(`/admin/brand-requests/${r.body.id}/review`).set(admin.auth).send({ decision: "APPROVE" }).expect(409);
      await request(t.http).post("/seller/offers").set(s.auth).send({ sku: variants[0].sku, priceFils: 10000, stock: 5 }).expect(201);

      const me = await request(t.http).get("/seller/me").set(s.auth).expect(200);
      expect(me.body.brandAuthorisations).toMatchObject([{ status: "APPROVED", brand: { slug: brand.slug } }]);
    });

    it("can be refused, after which the seller may ask again", async () => {
      const s = await approvedSeller();
      const r = await request(t.http).post("/seller/brand-requests").set(s.auth).send({ brandSlug: brand.slug }).expect(201);
      await request(t.http).post(`/admin/brand-requests/${r.body.id}/review`).set(admin.auth).send({ decision: "REJECT", note: "No proof" }).expect(200);
      await request(t.http).post("/seller/brand-requests").set(s.auth).send({ brandSlug: brand.slug }).expect(201);
    });
  });

  describe("listings", () => {
    it("start in review, go live on approval and show on the product page", async () => {
      const s = await approvedSeller();
      await authorise(s);
      const create = await request(t.http)
        .post("/seller/offers")
        .set(s.auth)
        .send({ sku: variants[0].sku, priceFils: 1_100, wasPriceFils: 1_900, stock: 7, express: true })
        .expect(201);
      expect(create.body).toMatchObject({ status: "PENDING_REVIEW", priceFils: 1100, wasPriceFils: 1900, stock: 7, express: true, sku: variants[0].sku });

      const slug = create.body.product.slug as string;
      const before = await request(t.http).get(`/products/${slug}`).expect(200);
      const variantBefore = before.body.variants.find((v: { sku: string }) => v.sku === variants[0].sku);
      expect(variantBefore.offers.map((o: { seller: { slug: string } }) => o.seller.slug)).not.toContain(s.slug);

      const queue = await request(t.http).get("/admin/offers?limit=100").set(admin.auth).expect(200);
      const queued = queue.body.items.find((o: { id: string }) => o.id === create.body.id);
      expect(queued).toMatchObject({ status: "PENDING_REVIEW", seller: { slug: s.slug }, sku: variants[0].sku });

      await request(t.http).post(`/admin/offers/${create.body.id}/review`).set(admin.auth).send({ decision: "APPROVE" }).expect(200);
      await request(t.http).post(`/admin/offers/${create.body.id}/review`).set(admin.auth).send({ decision: "APPROVE" }).expect(409);

      const after = await request(t.http).get(`/products/${slug}`).expect(200);
      const variantAfter = after.body.variants.find((v: { sku: string }) => v.sku === variants[0].sku);
      const mine = variantAfter.offers.find((o: { seller: { slug: string } }) => o.seller.slug === s.slug);
      expect(mine).toMatchObject({ priceFils: 1100, wasPriceFils: 1900, available: 7, express: true });
      // Cheapest buyable offer wins the main button.
      expect(variantAfter.buyBox.seller.slug).toBe(s.slug);
    });

    it("refuses duplicates, unknown SKUs and silly numbers", async () => {
      const s = await approvedSeller();
      await authorise(s);
      const post = (b: object) => request(t.http).post("/seller/offers").set(s.auth).send(b);
      await post({ sku: variants[1].sku, priceFils: 5000, stock: 3 }).expect(201);
      await post({ sku: variants[1].sku, priceFils: 5000, stock: 3 }).expect(409);
      await post({ sku: "NOPE-NOPE", priceFils: 5000, stock: 3 }).expect(404);
      await post({ sku: variants[2].sku, priceFils: 0, stock: 3 }).expect(400);
      await post({ sku: variants[2].sku, priceFils: 20_000_000, stock: 3 }).expect(400);
      await post({ sku: variants[2].sku, priceFils: 5000, stock: -1 }).expect(400);
      await post({ sku: variants[2].sku, priceFils: 5000, stock: 1.5 }).expect(400);
      await post({ sku: variants[2].sku, priceFils: 5000, wasPriceFils: 4000, stock: 3 }).expect(400);
      await post({ sku: otherBrandVariant.sku, priceFils: 5000, stock: 3 }).expect(403); // another brand, not approved
    });

    it("can be listed, filtered and searched by the owner only", async () => {
      const s = await approvedSeller();
      await authorise(s);
      const other = await approvedSeller();
      await request(t.http).post("/seller/offers").set(s.auth).send({ sku: variants[0].sku, priceFils: 5000, stock: 3 }).expect(201);
      await request(t.http).post("/seller/offers").set(s.auth).send({ sku: variants[1].sku, priceFils: 6000, stock: 3 }).expect(201);

      const all = await request(t.http).get("/seller/offers").set(s.auth).expect(200);
      expect(all.body).toMatchObject({ total: 2, page: 1 });
      expect(all.body.items).toHaveLength(2);
      const bySku = await request(t.http).get(`/seller/offers?q=${variants[0].sku}`).set(s.auth).expect(200);
      expect(bySku.body.items.map((o: { sku: string }) => o.sku)).toEqual([variants[0].sku]);
      expect((await request(t.http).get("/seller/offers?status=ACTIVE").set(s.auth).expect(200)).body.total).toBe(0);
      expect((await request(t.http).get("/seller/offers?limit=1&page=2").set(s.auth).expect(200)).body.items).toHaveLength(1);
      await request(t.http).get("/seller/offers?status=BOGUS").set(s.auth).expect(400);
      expect((await request(t.http).get("/seller/offers").set(other.auth).expect(200)).body.total).toBe(0);
    });

    it("lets a seller find catalog items to list", async () => {
      const s = await approvedSeller();
      await authorise(s);
      await request(t.http).post("/seller/offers").set(s.auth).send({ sku: variants[0].sku, priceFils: 5000, stock: 3 }).expect(201);
      const res = await request(t.http).get(`/seller/catalog?q=${encodeURIComponent(variants[0].sku)}`).set(s.auth).expect(200);
      expect(res.body.items).toHaveLength(1);
      expect(res.body.items[0]).toMatchObject({ sku: variants[0].sku, myOffer: { status: "PENDING_REVIEW", priceFils: 5000, stock: 3 } });
      const none = await request(t.http).get("/seller/catalog?q=zzzzzzzz-nothing").set(s.auth).expect(200);
      expect(none.body.items).toEqual([]);
      await request(t.http).get("/seller/catalog?q=a").set(s.auth).expect(400);
    });
  });

  describe("updating listings", () => {
    async function liveOffer() {
      const s = await approvedSeller();
      await authorise(s);
      const c = await request(t.http).post("/seller/offers").set(s.auth).send({ sku: variants[0].sku, priceFils: 5000, stock: 10 }).expect(201);
      await request(t.http).post(`/admin/offers/${c.body.id}/review`).set(admin.auth).send({ decision: "APPROVE" }).expect(200);
      return { s, id: c.body.id as string };
    }
    const patch = (s: { auth: Record<string, string> }, id: string, body: object) =>
      request(t.http).patch(`/seller/offers/${id}`).set(s.auth).send(body);

    it("changes price and stock without another review, and records who did it", async () => {
      const { s, id } = await liveOffer();
      const r = await patch(s, id, { priceFils: 4500, stock: 20, wasPriceFils: 6000, express: true }).expect(200);
      expect(r.body).toMatchObject({ status: "ACTIVE", priceFils: 4500, wasPriceFils: 6000, stock: 20, express: true });
      const clear = await patch(s, id, { wasPriceFils: null }).expect(200);
      expect(clear.body.wasPriceFils).toBeNull();
      expect(await db.auditLog.count({ where: { entityId: id, action: "offer.updated", actorId: s.userId } })).toBe(2);
    });

    it("keeps the original price above the selling price", async () => {
      const { s, id } = await liveOffer();
      await patch(s, id, { wasPriceFils: 4000 }).expect(400);
      await patch(s, id, { wasPriceFils: 9000 }).expect(200);
      await patch(s, id, { priceFils: 9500 }).expect(400);
      await patch(s, id, {}).expect(400);
    });

    it("pauses and resumes, but cannot skip review", async () => {
      const { s, id } = await liveOffer();
      expect((await patch(s, id, { status: "PAUSED" }).expect(200)).body.status).toBe("PAUSED");
      expect((await patch(s, id, { status: "ACTIVE" }).expect(200)).body.status).toBe("ACTIVE");
      await patch(s, id, { status: "REVIEW" }).expect(400);

      const pending = await request(t.http).post("/seller/offers").set(s.auth).send({ sku: variants[1].sku, priceFils: 5000, stock: 5 }).expect(201);
      await patch(s, pending.body.id, { status: "ACTIVE" }).expect(409);
    });

    it("sends a rejected listing back for review when it is edited", async () => {
      const s = await approvedSeller();
      await authorise(s);
      const c = await request(t.http).post("/seller/offers").set(s.auth).send({ sku: variants[0].sku, priceFils: 5000, stock: 5 }).expect(201);
      await request(t.http).post(`/admin/offers/${c.body.id}/review`).set(admin.auth).send({ decision: "REJECT", note: "Wrong price" }).expect(200);
      await patch(s, c.body.id, { status: "ACTIVE" }).expect(409);
      expect((await patch(s, c.body.id, { priceFils: 6000 }).expect(200)).body.status).toBe("PENDING_REVIEW");
    });

    it("will not drop stock below what customers are checking out with", async () => {
      const { s, id } = await liveOffer();
      await db.offer.update({ where: { id }, data: { reserved: 4 } });
      await patch(s, id, { stock: 3 }).expect(409);
      expect((await patch(s, id, { stock: 4 }).expect(200)).body.stock).toBe(4);
    });

    it("is limited to the owner", async () => {
      const { id } = await liveOffer();
      const other = await approvedSeller();
      await patch(other, id, { priceFils: 100 }).expect(404);
      await patch(other, "nope", { priceFils: 100 }).expect(404);
      expect((await db.offer.findUniqueOrThrow({ where: { id } })).priceFils).toBe(5000);
    });
  });

  describe("bulk upload", () => {
    const csvFor = (rows: string[]) => ["sku,price_aed,was_price_aed,stock,express", ...rows].join("\n");

    it("creates new listings and updates existing ones, reporting bad rows by line number", async () => {
      const s = await approvedSeller();
      await authorise(s);
      await request(t.http).post("/seller/offers").set(s.auth).send({ sku: variants[0].sku, priceFils: 9900, stock: 1 }).expect(201);

      const csv = csvFor([
        `${variants[0].sku},49.50,,12,yes`, // 2: update
        `${variants[1].sku},"1,100",1500,3,no`, // 3: create
        `${variants[2].sku},abc,,3,no`, // 4: bad price
        `NOT-A-SKU,10,,3,no`, // 5: unknown
        `${variants[1].sku},20,,3,no`, // 6: duplicate in file
        `${otherBrandVariant.sku},20,,3,no`, // 7: brand not approved
        `${variants[3].sku},20,10,3,no`, // 8: was price below price
      ]);
      const res = await request(t.http).post("/seller/offers/bulk").set(s.auth).send({ csv }).expect(200);
      expect(res.body).toMatchObject({ total: 7, created: 1, updated: 1, failed: 5 });
      expect(res.body.errors.map((e: { row: number }) => e.row)).toEqual([4, 5, 6, 7, 8]);
      expect(res.body.errors[1]).toMatchObject({ sku: "NOT-A-SKU", error: "No catalog item has this SKU" });
      expect(res.body.errors[2].error).toContain("more than once");
      expect(res.body.errors[3].error).toContain("brand");

      const offers = await request(t.http).get("/seller/offers").set(s.auth).expect(200);
      const bySku = Object.fromEntries(offers.body.items.map((o: { sku: string }) => [o.sku, o]));
      expect(bySku[variants[0].sku]).toMatchObject({ priceFils: 4950, stock: 12, express: true, status: "PENDING_REVIEW" });
      expect(bySku[variants[1].sku]).toMatchObject({ priceFils: 110000, wasPriceFils: 150000, stock: 3 });
      expect(offers.body.total).toBe(2);
    });

    it("accepts a CSV file upload", async () => {
      const s = await approvedSeller();
      await authorise(s);
      const res = await request(t.http)
        .post("/seller/offers/bulk")
        .set(s.auth)
        .attach("file", Buffer.from(csvFor([`${variants[2].sku},75,,4,`]), "utf8"), "stock.csv")
        .expect(200);
      expect(res.body).toMatchObject({ total: 1, created: 1, failed: 0, errors: [] });
    });

    it("refuses unusable files", async () => {
      const s = await approvedSeller();
      await authorise(s);
      const bulk = (b: object) => request(t.http).post("/seller/offers/bulk").set(s.auth).send(b);
      await bulk({}).expect(400);
      await bulk({ csv: "sku,price_aed\nA,1" }).expect(400); // no stock column
      await bulk({ csv: "sku,price_aed,stock\n" }).expect(400); // no rows
      await bulk({ csv: 'sku,price_aed,stock\n"oops,1,1' }).expect(400); // unclosed quote
      const many = Array.from({ length: 1001 }, (_, i) => `S${i},10,1`).join("\n");
      await bulk({ csv: `sku,price_aed,stock\n${many}` }).expect(400);
    });

    it("does not let one seller change another seller's offers", async () => {
      const a = await approvedSeller();
      const b = await approvedSeller();
      await authorise(a);
      await authorise(b);
      await request(t.http).post("/seller/offers/bulk").set(a.auth).send({ csv: csvFor([`${variants[0].sku},10,,5,`]) }).expect(200);
      await request(t.http).post("/seller/offers/bulk").set(b.auth).send({ csv: csvFor([`${variants[0].sku},99,,9,`]) }).expect(200);
      const mine = await request(t.http).get("/seller/offers").set(a.auth).expect(200);
      expect(mine.body.items[0]).toMatchObject({ priceFils: 1000, stock: 5 });
    });
  });
});
