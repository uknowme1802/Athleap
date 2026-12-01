import { INestApplication } from "@nestjs/common";
import { PrismaClient } from "@prisma/client";
import request from "supertest";
import { couponDiscount, couponProblem, orderTotals } from "@looma/shared";
import { bootApp, TestApp } from "./helpers";

const address = { label: "Home", fullName: "Test Buyer", phone: "0501234567", emirate: "Dubai", area: "Al Barsha", building: "Tower 4" };

const rule = { type: "PERCENT" as const, value: 10, maxDiscountFils: null, minSubtotalFils: null, maxUses: null, usedCount: 0, startsAt: null, endsAt: null, isActive: true };

describe("coupon rules", () => {
  it("works out percent and fixed discounts, never above the items", () => {
    expect(couponDiscount(rule, 20_000)).toBe(2_000);
    expect(couponDiscount({ ...rule, maxDiscountFils: 1_500 }, 20_000)).toBe(1_500);
    expect(couponDiscount({ type: "FIXED", value: 5_000, maxDiscountFils: null }, 3_000)).toBe(3_000);
  });

  it("explains why a coupon cannot be used", () => {
    const now = new Date("2026-12-01T10:00:00Z");
    expect(couponProblem(rule, 10_000, now)).toBeNull();
    expect(couponProblem({ ...rule, isActive: false }, 10_000, now)).toMatch(/not active/);
    expect(couponProblem({ ...rule, startsAt: new Date("2026-12-02T00:00:00Z") }, 10_000, now)).toMatch(/not valid yet/);
    expect(couponProblem({ ...rule, endsAt: new Date("2026-11-30T00:00:00Z") }, 10_000, now)).toMatch(/expired/);
    expect(couponProblem({ ...rule, maxUses: 5, usedCount: 5 }, 10_000, now)).toMatch(/fully used/);
    expect(couponProblem({ ...rule, minSubtotalFils: 20_000 }, 10_000, now)).toMatch(/AED 200/);
  });

  it("takes the discount off the items only, and keeps delivery based on the full item total", () => {
    const t = orderTotals(16_000, "CARD", 3_000);
    expect(t).toMatchObject({ subtotalFils: 16_000, discountFils: 3_000, deliveryFeeFils: 0, totalFils: 13_000 });
    expect(orderTotals(10_000, "CARD", 99_999).totalFils).toBe(1_500); // discount capped at the items
  });
});

describe.skipIf(!process.env.DATABASE_URL)("coupons and banners", () => {
  let t: TestApp;
  let app: INestApplication;
  const db = new PrismaClient();
  const users: string[] = [];
  const codes: string[] = [];
  const bannerIds: string[] = [];
  const touched = new Map<string, { stock: number; reserved: number; status: "ACTIVE" }>();
  const tag = Math.random().toString(36).slice(2, 7).toUpperCase();
  let n = 0;
  const newCode = () => {
    const c = `T${tag}${++n}`;
    codes.push(c);
    return c;
  };

  beforeAll(async () => {
    t = await bootApp();
    app = t.app;
  });

  afterAll(async () => {
    for (const [id, o] of touched) await db.offer.update({ where: { id }, data: o });
    const orderIds = (await db.order.findMany({ where: { userId: { in: users } }, select: { id: true } })).map((o) => o.id);
    await db.couponRedemption.deleteMany({ where: { orderId: { in: orderIds } } });
    await db.payment.deleteMany({ where: { orderId: { in: orderIds } } });
    await db.order.deleteMany({ where: { id: { in: orderIds } } });
    await db.coupon.deleteMany({ where: { code: { in: codes } } });
    await db.banner.deleteMany({ where: { id: { in: bannerIds } } });
    await db.user.deleteMany({ where: { id: { in: users } } });
    await app.close();
    await db.$disconnect();
  });

  async function customer() {
    const u = await t.signIn();
    users.push(u.userId);
    const res = await request(t.http).post("/addresses").set(u.auth).send(address).expect(201);
    return { ...u, addressId: res.body.id as string };
  }

  /** Puts one unit of a buyable offer worth at least `minPrice` fils into the customer's cart. */
  async function fillCart(u: { auth: { Authorization: string } }, minPrice = 5_000) {
    const offer = await db.offer.findFirstOrThrow({
      where: { status: "ACTIVE", seller: { status: "APPROVED" }, stock: { gte: 10 }, reserved: 0, priceFils: { gte: minPrice }, variant: { product: { isPublished: true } } },
      orderBy: { id: "asc" },
    });
    touched.set(offer.id, { stock: offer.stock, reserved: offer.reserved, status: "ACTIVE" });
    await request(t.http).post("/cart/items").set(u.auth).send({ offerId: offer.id, quantity: 1 }).expect(200);
    return offer;
  }

  async function makeCoupon(admin: { auth: { Authorization: string } }, extra: Record<string, unknown> = {}) {
    const code = newCode();
    const res = await request(t.http).post("/admin/coupons").set(admin.auth).send({ code: code.toLowerCase(), type: "PERCENT", value: 10, ...extra }).expect(201);
    return { code, id: res.body.id as string };
  }

  it("is for staff only", async () => {
    const u = await t.signIn();
    users.push(u.userId);
    await request(t.http).get("/admin/coupons").set(u.auth).expect(403);
    await request(t.http).post("/admin/banners").set(u.auth).send({ title: "x", placement: "HERO" }).expect(403);
  });

  it("creates coupons with upper-case codes, refuses duplicates and bad values", async () => {
    const admin = await t.signInAdmin();
    users.push(admin.userId);
    const { code } = await makeCoupon(admin);
    const list = await request(t.http).get("/admin/coupons").set(admin.auth).expect(200);
    expect(list.body.find((c: { code: string }) => c.code === code)).toMatchObject({ type: "PERCENT", value: 10, usedCount: 0 });
    await request(t.http).post("/admin/coupons").set(admin.auth).send({ code, type: "PERCENT", value: 5 }).expect(409);
    await request(t.http).post("/admin/coupons").set(admin.auth).send({ code: newCode(), type: "PERCENT", value: 150 }).expect(400);
    await request(t.http).post("/admin/coupons").set(admin.auth).send({ code: newCode(), type: "PERCENT", value: 10, startsAt: "2026-12-10T00:00:00Z", endsAt: "2026-12-01T00:00:00Z" }).expect(400);
    // A fixed value is typed in AED and stored in fils.
    const fixed = await request(t.http).post("/admin/coupons").set(admin.auth).send({ code: newCode(), type: "FIXED", value: 25 }).expect(201);
    expect(fixed.body.value).toBe(2_500);
  });

  it("applies a coupon at checkout, counts the use, and gives it back when the order is cancelled", async () => {
    const admin = await t.signInAdmin();
    users.push(admin.userId);
    const { code, id } = await makeCoupon(admin, { value: 20, maxUses: 1, perUserLimit: 1 });
    const u = await customer();
    const offer = await fillCart(u);

    const check = await request(t.http).post("/coupons/check").set(u.auth).send({ code: code.toLowerCase() }).expect(200);
    expect(check.body.discountFils).toBe(Math.floor(offer.priceFils * 0.2));

    const placed = await request(t.http)
      .post("/orders")
      .set(u.auth)
      .send({ addressId: u.addressId, paymentMethod: "CASH_ON_DELIVERY", couponCode: code })
      .expect(201);
    expect(placed.body).toMatchObject({ discountFils: check.body.discountFils, couponCode: code });
    const expected = orderTotals(offer.priceFils, "CASH_ON_DELIVERY", check.body.discountFils);
    expect(placed.body.totalFils).toBe(expected.totalFils);
    expect((await db.coupon.findUniqueOrThrow({ where: { id } })).usedCount).toBe(1);

    // Fully used now: another customer is refused.
    const other = await customer();
    await fillCart(other);
    const refused = await request(t.http).post("/coupons/check").set(other.auth).send({ code }).expect(400);
    expect(refused.body.message).toMatch(/fully used/);
    await request(t.http).post("/orders").set(other.auth).send({ addressId: other.addressId, paymentMethod: "CASH_ON_DELIVERY", couponCode: code }).expect(400);

    // Cancelling the order frees the use.
    await request(t.http).post(`/orders/${placed.body.number}/cancel`).set(u.auth).send({ category: "Changed my mind", issue: "No longer need it", description: "Not needed any more" }).expect(200);
    expect((await db.coupon.findUniqueOrThrow({ where: { id } })).usedCount).toBe(1); // still counted while staff decide
    await request(t.http).post(`/admin/orders/${placed.body.number}/cancellation`).set(admin.auth).send({ decision: "approve" }).expect(200);
    expect((await db.coupon.findUniqueOrThrow({ where: { id } })).usedCount).toBe(0);
    await request(t.http).post("/coupons/check").set(other.auth).send({ code }).expect(200);
  });

  it("limits uses per customer and refuses unknown, expired and below-minimum codes", async () => {
    const admin = await t.signInAdmin();
    users.push(admin.userId);
    const once = await makeCoupon(admin, { perUserLimit: 1 });
    const expired = await makeCoupon(admin, { startsAt: "2020-01-01T00:00:00Z", endsAt: "2020-02-01T00:00:00Z" });
    const big = await makeCoupon(admin, { minSubtotalAed: 99_000 });
    const off = await makeCoupon(admin, { isActive: false });
    const u = await customer();
    await fillCart(u);

    await request(t.http).post("/coupons/check").set(u.auth).send({ code: "NOPE-NOPE" }).expect(400);
    expect((await request(t.http).post("/coupons/check").set(u.auth).send({ code: expired.code }).expect(400)).body.message).toMatch(/expired/);
    expect((await request(t.http).post("/coupons/check").set(u.auth).send({ code: big.code }).expect(400)).body.message).toMatch(/Add items worth/);
    expect((await request(t.http).post("/coupons/check").set(u.auth).send({ code: off.code }).expect(400)).body.message).toMatch(/not active/);

    await request(t.http).post("/orders").set(u.auth).send({ addressId: u.addressId, paymentMethod: "CASH_ON_DELIVERY", couponCode: once.code }).expect(201);
    await fillCart(u);
    expect((await request(t.http).post("/coupons/check").set(u.auth).send({ code: once.code }).expect(400)).body.message).toMatch(/already used/);
    // Checkout refuses a bad code rather than silently charging full price.
    await request(t.http).post("/orders").set(u.auth).send({ addressId: u.addressId, paymentMethod: "CASH_ON_DELIVERY", couponCode: expired.code }).expect(400);
  });

  it("cannot delete a used coupon, but can switch it off", async () => {
    const admin = await t.signInAdmin();
    users.push(admin.userId);
    const { code, id } = await makeCoupon(admin);
    const u = await customer();
    await fillCart(u);
    await request(t.http).post("/orders").set(u.auth).send({ addressId: u.addressId, paymentMethod: "CASH_ON_DELIVERY", couponCode: code }).expect(201);
    await request(t.http).delete(`/admin/coupons/${id}`).set(admin.auth).expect(409);
    const off = await request(t.http).patch(`/admin/coupons/${id}`).set(admin.auth).send({ isActive: false }).expect(200);
    expect(off.body.isActive).toBe(false);
    const unused = await makeCoupon(admin);
    await request(t.http).delete(`/admin/coupons/${unused.id}`).set(admin.auth).expect(200);
  });

  it("shows only live banners on the public list, and refuses unsafe links", async () => {
    const admin = await t.signInAdmin();
    users.push(admin.userId);
    const mk = async (body: Record<string, unknown>) => {
      const r = await request(t.http).post("/admin/banners").set(admin.auth).send({ placement: "HERO", ...body }).expect(201);
      bannerIds.push(r.body.id);
      return r.body.id as string;
    };
    const live = await mk({ title: `Live ${tag}`, linkUrl: "/shop?sale=1", linkLabel: "Shop" });
    const off = await mk({ title: `Off ${tag}`, isActive: false });
    const past = await mk({ title: `Past ${tag}`, endsAt: "2020-01-01T00:00:00Z" });
    const future = await mk({ title: `Future ${tag}`, startsAt: "2099-01-01T00:00:00Z" });

    const pub = await request(t.http).get("/banners").expect(200);
    const ids = pub.body.map((b: { id: string }) => b.id);
    expect(ids).toContain(live);
    for (const hidden of [off, past, future]) expect(ids).not.toContain(hidden);

    await request(t.http).post("/admin/banners").set(admin.auth).send({ title: "Bad", placement: "HERO", linkUrl: "javascript:alert(1)" }).expect(400);
    await request(t.http).post("/admin/banners").set(admin.auth).send({ title: "Bad", placement: "HERO", linkUrl: "//evil.example" }).expect(400);

    const edited = await request(t.http).patch(`/admin/banners/${off}`).set(admin.auth).send({ isActive: true, subtitle: "" }).expect(200);
    expect(edited.body).toMatchObject({ isActive: true, subtitle: null });
    expect((await request(t.http).get("/banners").expect(200)).body.map((b: { id: string }) => b.id)).toContain(off);
    await request(t.http).delete(`/admin/banners/${off}`).set(admin.auth).expect(200);
    await request(t.http).delete(`/admin/banners/${off}`).set(admin.auth).expect(404);
  });
});
