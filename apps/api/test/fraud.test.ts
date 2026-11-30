import { INestApplication } from "@nestjs/common";
import { PrismaClient } from "@prisma/client";
import request from "supertest";
import { addressKey, assessRisk, FRAUD_LIMITS, RiskSignals } from "@looma/shared";
import { FraudService } from "../src/fraud/fraud.service";
import { bootApp, newPhone, TestApp } from "./helpers";

const calm: RiskSignals = {
  cod: true,
  totalFils: 20_000,
  blockedPhone: false,
  blockedAddress: false,
  ordersLast24h: 0,
  openCodOrders: 0,
  cancelledCod30d: 0,
  accountAgeHours: 500,
  otherAccountsAtAddress: 0,
};

describe("assessRisk", () => {
  it("lets an ordinary order through", () => {
    expect(assessRisk(calm)).toEqual({ decision: "ALLOW", reasons: [] });
  });

  it("blocks listed phones and addresses", () => {
    expect(assessRisk({ ...calm, blockedPhone: true })).toMatchObject({ decision: "BLOCK", reasons: ["BLOCKED_PHONE"] });
    expect(assessRisk({ ...calm, blockedAddress: true })).toMatchObject({ decision: "BLOCK", reasons: ["BLOCKED_ADDRESS"] });
  });

  it("holds, then blocks, as orders pile up", () => {
    expect(assessRisk({ ...calm, ordersLast24h: FRAUD_LIMITS.ordersPerDayReview - 1 }).decision).toBe("ALLOW");
    expect(assessRisk({ ...calm, ordersLast24h: FRAUD_LIMITS.ordersPerDayReview })).toMatchObject({ decision: "REVIEW", reasons: ["TOO_MANY_ORDERS"] });
    expect(assessRisk({ ...calm, ordersLast24h: FRAUD_LIMITS.ordersPerDayBlock }).decision).toBe("BLOCK");
  });

  it("watches undelivered cash on delivery orders, but only for cash on delivery", () => {
    expect(assessRisk({ ...calm, openCodOrders: FRAUD_LIMITS.openCodReview })).toMatchObject({ decision: "REVIEW", reasons: ["TOO_MANY_OPEN_COD"] });
    expect(assessRisk({ ...calm, openCodOrders: FRAUD_LIMITS.openCodBlock }).decision).toBe("BLOCK");
    expect(assessRisk({ ...calm, cod: false, openCodOrders: 99, cancelledCod30d: 99 }).decision).toBe("ALLOW");
  });

  it("holds repeat cancellers and new accounts with a big cash order", () => {
    expect(assessRisk({ ...calm, cancelledCod30d: FRAUD_LIMITS.cancelledCodReview }).reasons).toEqual(["CANCELLED_COD_HISTORY"]);
    const fresh = { ...calm, accountAgeHours: 2, totalFils: FRAUD_LIMITS.newAccountCodFils + 1 };
    expect(assessRisk(fresh)).toMatchObject({ decision: "REVIEW", reasons: ["NEW_ACCOUNT_LARGE_COD"] });
    expect(assessRisk({ ...fresh, totalFils: FRAUD_LIMITS.newAccountCodFils }).decision).toBe("ALLOW");
    expect(assessRisk({ ...fresh, cod: false }).decision).toBe("ALLOW");
  });

  it("holds an address shared by several accounts", () => {
    expect(assessRisk({ ...calm, otherAccountsAtAddress: FRAUD_LIMITS.sharedAddressReview })).toMatchObject({ decision: "REVIEW", reasons: ["SHARED_ADDRESS"] });
  });

  it("keeps every reason when the order is blocked", () => {
    const r = assessRisk({ ...calm, blockedPhone: true, ordersLast24h: FRAUD_LIMITS.ordersPerDayReview });
    expect(r.decision).toBe("BLOCK");
    expect(r.reasons).toEqual(["BLOCKED_PHONE", "TOO_MANY_ORDERS"]);
  });
});

describe("addressKey", () => {
  it("ignores case and spacing, and needs a flat number", () => {
    const a = addressKey({ emirate: "Dubai", area: "Al  Barsha", building: "Tower 4", flat: " 12B " });
    expect(a).toBe(addressKey({ emirate: "dubai", area: "al barsha", building: "tower 4", flat: "12b" }));
    expect(addressKey({ emirate: "Dubai", area: "Al Barsha", building: "Tower 4" })).toBeNull();
    expect(addressKey({ emirate: "Dubai", area: "Al Barsha", building: "Tower 4", flat: "  " })).toBeNull();
  });
});

const address = {
  label: "Home",
  fullName: "Fraud Test Buyer",
  phone: "0501234567",
  emirate: "Dubai",
  area: "Al Barsha",
  building: "Tower 4",
  flat: "101",
};

describe.skipIf(!process.env.DATABASE_URL)("fraud rules at checkout", () => {
  let t: TestApp;
  let app: INestApplication;
  let admin: Awaited<ReturnType<TestApp["signInAdmin"]>>;
  const db = new PrismaClient();
  const users: string[] = [];
  const touched = new Map<string, { stock: number; reserved: number; status: "ACTIVE" }>();

  beforeAll(async () => {
    t = await bootApp();
    app = t.app;
    app.get(FraudService).enabled = true;
    admin = await t.signInAdmin();
  });

  afterAll(async () => {
    app.get(FraudService).enabled = false;
    for (const [id, o] of touched) await db.offer.update({ where: { id }, data: o });
    const orderIds = (await db.order.findMany({ where: { userId: { in: users } }, select: { id: true } })).map((o) => o.id);
    await db.notification.deleteMany({ where: { OR: [{ userId: { in: users } }, { dedupeKey: { in: orderIds.map((id) => `new-order:${id}`) } }] } });
    await db.payment.deleteMany({ where: { orderId: { in: orderIds } } });
    await db.order.deleteMany({ where: { id: { in: orderIds } } });
    await db.blockListEntry.deleteMany({ where: { createdById: admin.userId } });
    await db.auditLog.deleteMany({ where: { actorId: { in: [...users, admin.userId] } } });
    await db.user.deleteMany({ where: { id: { in: [...users, admin.userId] } } });
    await app.close();
    await db.$disconnect();
  });

  /** The dearest offer with plenty of stock, so a few units cross the new-account limit. */
  async function bigOffer() {
    const o = await db.offer.findFirstOrThrow({
      where: { status: "ACTIVE", seller: { status: "APPROVED" }, stock: { gte: 10 }, reserved: 0, priceFils: { lte: 30_000 }, variant: { product: { isPublished: true } } },
      orderBy: [{ priceFils: "desc" }, { id: "asc" }],
    });
    touched.set(o.id, { stock: o.stock, reserved: o.reserved, status: "ACTIVE" });
    return o;
  }

  /** A fresh customer fills the cart; `units` decides the order total. */
  async function checkout(units: number | "big", opts: { expect?: number } = {}) {
    const u = await t.signIn();
    users.push(u.userId);
    const addr = await request(t.http).post("/addresses").set(u.auth).send({ ...address, flat: String(Math.floor(Math.random() * 1e6)) }).expect(201);
    const offer = await bigOffer();
    // "big" = just enough units to pass the new-account limit while staying under the cash on delivery limit.
    const qty = units === "big" ? Math.ceil((FRAUD_LIMITS.newAccountCodFils + 2_000) / offer.priceFils) : units;
    expect(qty * offer.priceFils + 1_000).toBeLessThan(100_000);
    await request(t.http).post("/cart/items").set(u.auth).send({ offerId: offer.id, quantity: qty }).expect(200);
    const res = await request(t.http).post("/orders").set(u.auth).send({ addressId: addr.body.id, paymentMethod: "CASH_ON_DELIVERY" }).expect(opts.expect ?? 201);
    return { user: u, offer, res };
  }

  const stockOf = async (id: string) => (await db.offer.findUniqueOrThrow({ where: { id }, select: { stock: true } })).stock;
  const adminOrder = async (number: string) => (await request(t.http).get(`/admin/orders/${number}`).set(admin.auth).expect(200)).body;
  const sellerNotices = (orderId: string) => db.notification.count({ where: { dedupeKey: { startsWith: `new-order:${orderId}` } } });

  it("places an ordinary small order as usual", async () => {
    const { res } = await checkout(1);
    expect(res.body.status).toBe("PLACED");
    expect(res.body.underReview).toBe(false);
    const o = await db.order.findUniqueOrThrow({ where: { number: res.body.number } });
    expect(o.riskStatus).toBe("CLEAR");
  });

  it("holds a new account's large cash on delivery order and keeps sellers in the dark until approved", async () => {
    const { res, offer } = await checkout("big");
    const number = res.body.number as string;
    expect(res.body.totalFils).toBeGreaterThan(FRAUD_LIMITS.newAccountCodFils);
    expect(res.body.status).toBe("PLACED");
    expect(res.body.underReview).toBe(true);
    expect(JSON.stringify(res.body)).not.toContain("NEW_ACCOUNT");

    const row = await db.order.findUniqueOrThrow({ where: { number } });
    expect(row.riskStatus).toBe("REVIEW");
    expect(row.riskReasons).toEqual(["NEW_ACCOUNT_LARGE_COD"]);
    expect(await sellerNotices(row.id)).toBe(0);

    const held = await request(t.http).get("/admin/orders").query({ risk: "REVIEW", limit: 100 }).set(admin.auth).expect(200);
    expect(held.body.items.map((o: { number: string }) => o.number)).toContain(number);
    const detail = await adminOrder(number);
    expect(detail.risk).toEqual({ status: "REVIEW", reasons: [{ code: "NEW_ACCOUNT_LARGE_COD", label: expect.any(String) }] });
    expect((await request(t.http).get("/admin/stats").set(admin.auth).expect(200)).body.pending.heldOrders).toBeGreaterThanOrEqual(1);

    // Nothing can be prepared while the order is held.
    const parcelId = detail.parcels[0].id as string;
    await request(t.http).post(`/admin/orders/${number}/parcels/${parcelId}/status`).set(admin.auth).send({ status: "ACCEPTED" }).expect(409);

    await request(t.http).post(`/admin/orders/${number}/risk`).set(admin.auth).send({ decision: "approve", note: "Called, genuine" }).expect(200);
    const after = await adminOrder(number);
    expect(after.risk.status).toBe("APPROVED");
    expect(after.underReview).toBe(false);
    expect(after.history.map((h: { note: string }) => h.note)).toContain("Fraud check passed: Called, genuine");
    // The seller messages go out now (the seller may have no staff to message in a bare test database).
    const staff = await db.sellerStaff.count({ where: { sellerId: offer.sellerId, role: { in: ["OWNER", "MANAGER"] } } });
    expect(await sellerNotices(row.id)).toBe(staff > 0 ? 1 : 0);
    await request(t.http).post(`/admin/orders/${number}/parcels/${parcelId}/status`).set(admin.auth).send({ status: "ACCEPTED" }).expect(200);

    // A decision can only be made once.
    await request(t.http).post(`/admin/orders/${number}/risk`).set(admin.auth).send({ decision: "reject" }).expect(409);
  });

  it("rejecting a held order cancels it and puts the stock back", async () => {
    const before = await db.offer.findFirstOrThrow({ where: { id: (await bigOffer()).id } });
    const { res, offer } = await checkout("big");
    const number = res.body.number as string;
    expect(await stockOf(offer.id)).toBeLessThan(before.stock);

    const out = await request(t.http).post(`/admin/orders/${number}/risk`).set(admin.auth).send({ decision: "reject" }).expect(200);
    expect(out.body.status).toBe("CANCELLED");
    expect(out.body.risk.status).toBe("REJECTED");
    expect(await stockOf(offer.id)).toBe(before.stock);
    const row = await db.order.findUniqueOrThrow({ where: { number } });
    expect(await sellerNotices(row.id)).toBe(0);
    const audit = await db.auditLog.findFirst({ where: { entityId: row.id, action: "order.cancelled" } });
    expect(audit?.after).toMatchObject({ riskStatus: "REJECTED" });
  });

  it("only staff can decide, and an order that is not held cannot be decided", async () => {
    const { user, res } = await checkout(1);
    await request(t.http).post(`/admin/orders/${res.body.number}/risk`).set(user.auth).send({ decision: "approve" }).expect(403);
    await request(t.http).post(`/admin/orders/${res.body.number}/risk`).set(admin.auth).send({ decision: "approve" }).expect(409);
    await request(t.http).post(`/admin/orders/${res.body.number}/risk`).set(admin.auth).send({ decision: "maybe" }).expect(400);
  });

  it("refuses a blocked phone without touching stock, and records it", async () => {
    const u = await t.signIn();
    users.push(u.userId);
    const addr = await request(t.http).post("/addresses").set(u.auth).send({ ...address, flat: "7" }).expect(201);
    const offer = await bigOffer();
    await request(t.http).post("/cart/items").set(u.auth).send({ offerId: offer.id, quantity: 1 }).expect(200);
    const stock = await stockOf(offer.id);

    const entry = await request(t.http).post("/admin/fraud/blocklist").set(admin.auth).send({ kind: "PHONE", phone: u.phone, reason: "Refused three parcels" }).expect(201);
    expect(entry.body).toMatchObject({ kind: "PHONE", value: u.phone });

    const refused = await request(t.http).post("/orders").set(u.auth).send({ addressId: addr.body.id, paymentMethod: "CASH_ON_DELIVERY" }).expect(403);
    expect(refused.body.message).toBe("We could not process this order. Please contact support.");
    expect(JSON.stringify(refused.body)).not.toContain("BLOCKED");
    expect(await db.order.count({ where: { userId: u.userId } })).toBe(0);
    expect(await stockOf(offer.id)).toBe(stock);
    const log = await db.auditLog.findFirst({ where: { actorId: u.userId, action: "fraud.checkout_blocked" } });
    expect(log?.after).toEqual({ reasons: ["BLOCKED_PHONE"] });

    // Lifting the block lets the same customer order again.
    await request(t.http).delete(`/admin/fraud/blocklist/${entry.body.id}`).set(admin.auth).expect(200);
    await request(t.http).post("/orders").set(u.auth).send({ addressId: addr.body.id, paymentMethod: "CASH_ON_DELIVERY" }).expect(201);
  });

  it("refuses a blocked delivery address, whatever the spelling", async () => {
    const u = await t.signIn();
    users.push(u.userId);
    const flat = `B${Math.floor(Math.random() * 1e6)}`;
    const addr = await request(t.http).post("/addresses").set(u.auth).send({ ...address, flat }).expect(201);
    const offer = await bigOffer();
    await request(t.http).post("/cart/items").set(u.auth).send({ offerId: offer.id, quantity: 1 }).expect(200);
    const entry = await request(t.http)
      .post("/admin/fraud/blocklist")
      .set(admin.auth)
      .send({ kind: "ADDRESS", emirate: "DUBAI", area: "al  barsha", building: "tower 4", flat: flat.toLowerCase() })
      .expect(201);
    await request(t.http).post("/orders").set(u.auth).send({ addressId: addr.body.id, paymentMethod: "CASH_ON_DELIVERY" }).expect(403);
    await request(t.http).delete(`/admin/fraud/blocklist/${entry.body.id}`).set(admin.auth).expect(200);
  });

  it("holds an order when several other accounts already ordered to the same flat", async () => {
    const flat = `S${Math.floor(Math.random() * 1e6)}`;
    const a = await checkout(1); // placed to a random flat; used only to get a real order row
    const base = await db.order.findUniqueOrThrow({ where: { number: a.res.body.number } });
    // Three other accounts' recent orders to this flat.
    for (let i = 0; i < 3; i++) {
      const other = await t.signIn();
      users.push(other.userId);
      const addr = await db.address.create({ data: { userId: other.userId, fullName: "X", phone: newPhone(), emirate: "Dubai", area: "Al Barsha", building: "Tower 4", flat } });
      await db.order.create({
        data: { number: `LM-9${Math.floor(1e6 + Math.random() * 9e6)}`, userId: other.userId, addressId: addr.id, status: "PLACED", paymentMethod: "CASH_ON_DELIVERY", subtotalFils: base.subtotalFils, totalFils: base.totalFils, vatFils: base.vatFils, placedAt: new Date() },
      });
    }
    const u = await t.signIn();
    users.push(u.userId);
    const addr = await request(t.http).post("/addresses").set(u.auth).send({ ...address, flat: flat.toLowerCase() }).expect(201);
    const offer = await bigOffer();
    await request(t.http).post("/cart/items").set(u.auth).send({ offerId: offer.id, quantity: 1 }).expect(200);
    const res = await request(t.http).post("/orders").set(u.auth).send({ addressId: addr.body.id, paymentMethod: "CASH_ON_DELIVERY" }).expect(201);
    const row = await db.order.findUniqueOrThrow({ where: { number: res.body.number } });
    expect(row.riskStatus).toBe("REVIEW");
    expect(row.riskReasons).toEqual(["SHARED_ADDRESS"]);
  });

  it("manages the block list", async () => {
    const customer = await t.signIn();
    users.push(customer.userId);
    await request(t.http).get("/admin/fraud/blocklist").expect(401);
    await request(t.http).get("/admin/fraud/blocklist").set(customer.auth).expect(403);

    const phone = newPhone();
    await request(t.http).post("/admin/fraud/blocklist").set(admin.auth).send({ kind: "PHONE", phone: "12345" }).expect(409);
    await request(t.http).post("/admin/fraud/blocklist").set(admin.auth).send({ kind: "PHONE" }).expect(400);
    const added = await request(t.http).post("/admin/fraud/blocklist").set(admin.auth).send({ kind: "PHONE", phone: phone.replace("+971", "0") }).expect(201);
    expect(added.body.value).toBe(phone); // stored in one form whatever way it was typed
    await request(t.http).post("/admin/fraud/blocklist").set(admin.auth).send({ kind: "PHONE", phone }).expect(409);
    const list = await request(t.http).get("/admin/fraud/blocklist").set(admin.auth).expect(200);
    expect(list.body.map((e: { id: string }) => e.id)).toContain(added.body.id);
    await request(t.http).post("/admin/fraud/blocklist").set(admin.auth).send({ kind: "ADDRESS", emirate: "Dubai", area: "Marina", building: "Tower 1", flat: "" }).expect(400);
    await request(t.http).delete(`/admin/fraud/blocklist/${added.body.id}`).set(admin.auth).expect(200);
    await request(t.http).delete(`/admin/fraud/blocklist/${added.body.id}`).set(admin.auth).expect(404);
  });
});
