import { INestApplication } from "@nestjs/common";
import { PrismaClient } from "@prisma/client";
import request from "supertest";
import { cardBrand, cardNotExpired, inrPaise, luhnValid, upiUri } from "@looma/shared";
import { FakeGateway } from "../src/payments/payment.gateway";
import { OrdersService } from "../src/orders/orders.service";
import { bootApp, TestApp } from "./helpers";

describe("card and UPI helpers", () => {
  it("checks card numbers", () => {
    expect(luhnValid("4242 4242 4242 4242")).toBe(true);
    expect(luhnValid("4242424242424241")).toBe(false);
    expect(luhnValid("abcd")).toBe(false);
    expect(cardBrand("4242424242424242")).toBe("Visa");
    expect(cardBrand("5555555555554444")).toBe("Mastercard");
    expect(cardBrand("378282246310005")).toBe("American Express");
  });
  it("accepts a card through the end of its expiry month", () => {
    const now = new Date("2026-11-15T10:00:00Z");
    expect(cardNotExpired(11, 2026, now)).toBe(true);
    expect(cardNotExpired(10, 2026, now)).toBe(false);
    expect(cardNotExpired(1, 27, now)).toBe(true);
    expect(cardNotExpired(13, 2030, now)).toBe(false);
  });
  it("builds a UPI payment link in rupees with the order as reference", () => {
    expect(inrPaise(10_000, 22.7)).toBe(227_000);
    const uri = upiUri({ vpa: "athleap@upi", merchantName: "Athleap", amountPaise: 227_050, orderNumber: "LM-12345678" });
    expect(uri.startsWith("upi://pay?")).toBe(true);
    const q = new URL(uri.replace("upi://", "http://x/")).searchParams;
    expect(q.get("pa")).toBe("athleap@upi");
    expect(q.get("am")).toBe("2270.50");
    expect(q.get("cu")).toBe("INR");
    expect(q.get("tr")).toBe("LM-12345678");
    expect(uri).not.toContain("+");
  });
});

describe("FakeGateway", () => {
  const g = new FakeGateway("test-secret-for-payments");
  const card = { expMonth: 12, expYear: 2099, cvc: "123", name: "Test Buyer" };
  it("accepts, declines and flags test cards", () => {
    expect(g.charge({ ...card, number: "4242 4242 4242 4242" })).toEqual({ ok: true, brand: "Visa", last4: "4242" });
    expect(g.charge({ ...card, number: "4000000000000002" })).toMatchObject({ ok: false });
    expect(g.charge({ ...card, number: "4000000000009995" })).toMatchObject({ ok: false, reason: expect.stringContaining("funds") });
    expect(g.charge({ ...card, number: "1234567812345678" })).toMatchObject({ ok: false });
  });
  it("rejects a webhook with a wrong signature and accepts a right one", () => {
    const body = { ref: "pay_1", status: "PAID", externalId: "e1", amountFils: 5_000 };
    expect(() => g.parseWebhook({ "x-payment-signature": "nope" }, body)).toThrow();
    expect(() => g.parseWebhook({}, body)).toThrow();
    expect(g.parseWebhook({ "x-payment-signature": g.sign(body) }, body)).toMatchObject({ ref: "pay_1", status: "PAID", amountFils: 5_000 });
    // changing the amount after signing breaks it
    expect(() => g.parseWebhook({ "x-payment-signature": g.sign(body) }, { ...body, amountFils: 1 })).toThrow();
  });
  it("gives the same refund reference for a retried refund", async () => {
    const a = await g.refund({ ref: "pay_1", amountFils: 100, idempotencyKey: "k1" });
    expect(await g.refund({ ref: "pay_1", amountFils: 100, idempotencyKey: "k1" })).toEqual(a);
    expect(await g.refund({ ref: "pay_1", amountFils: 100, idempotencyKey: "k2" })).not.toEqual(a);
  });
});

const address = { label: "Home", fullName: "Payments Buyer", phone: "0501234567", emirate: "Dubai", area: "Al Barsha", building: "Tower 4" };
const gw = new FakeGateway();
const goodCard = { number: "4242424242424242", expMonth: 12, expYear: 2099, cvc: "123", name: "Payments Buyer" };

describe.skipIf(!process.env.DATABASE_URL)("online payments", () => {
  let t: TestApp;
  let app: INestApplication;
  let orders: OrdersService;
  let admin: Awaited<ReturnType<TestApp["signInAdmin"]>>;
  const db = new PrismaClient();
  const users: string[] = [];
  const touched = new Map<string, { stock: number; reserved: number; status: "ACTIVE" }>();

  beforeAll(async () => {
    t = await bootApp();
    app = t.app;
    orders = app.get(OrdersService);
    admin = await t.signInAdmin();
  });

  afterAll(async () => {
    for (const [id, o] of touched) await db.offer.update({ where: { id }, data: o });
    const orderIds = (await db.order.findMany({ where: { userId: { in: users } }, select: { id: true } })).map((o) => o.id);
    await db.refund.deleteMany({ where: { payment: { orderId: { in: orderIds } } } });
    await db.payment.deleteMany({ where: { orderId: { in: orderIds } } });
    await db.notification.deleteMany({ where: { userId: { in: users } } });
    await db.order.deleteMany({ where: { id: { in: orderIds } } });
    await db.user.deleteMany({ where: { id: { in: users } } });
    await app.close();
    await db.$disconnect();
  });

  /** A customer with an address and one item in the cart; returns what is needed to check out. */
  async function shopper(quantity = 1) {
    const u = await t.signIn();
    users.push(u.userId);
    const addr = await request(t.http).post("/addresses").set(u.auth).send(address).expect(201);
    const offer = await db.offer.findFirstOrThrow({
      where: { status: "ACTIVE", seller: { status: "APPROVED" }, stock: { gte: 10 }, reserved: 0, priceFils: { lte: 20_000 }, variant: { product: { isPublished: true } } },
      orderBy: { id: "asc" },
    });
    touched.set(offer.id, { stock: offer.stock, reserved: offer.reserved, status: "ACTIVE" });
    await request(t.http).post("/cart/items").set(u.auth).send({ offerId: offer.id, quantity }).expect(200);
    return { ...u, addressId: addr.body.id as string, offer };
  }
  const checkout = (u: { auth: Record<string, string>; addressId: string }, paymentMethod: string) =>
    request(t.http).post("/orders").set(u.auth).send({ addressId: u.addressId, paymentMethod });
  const stock = (id: string) => db.offer.findUniqueOrThrow({ where: { id }, select: { stock: true, reserved: true } });
  const pay = (u: { auth: Record<string, string> }, number: string) => request(t.http).get(`/orders/${number}/payment`).set(u.auth);
  const webhook = (body: Record<string, unknown>, sign = true) =>
    request(t.http).post("/payments/webhook").set(sign ? { "x-payment-signature": gw.sign(body as never) } : {}).send(body);

  it("offers card and UPI, and says the provider is a stand-in", async () => {
    const res = await request(t.http).get("/payments/options").expect(200);
    expect(res.body).toMatchObject({ card: true, upi: true, sandbox: true });
    expect(res.body.aedToInr).toBeGreaterThan(0);
  });

  it("takes a card payment: declines keep the order waiting, a good card places it", async () => {
    const u = await shopper(2);
    const order = (await checkout(u, "CARD").expect(201)).body;
    expect(order.status).toBe("PENDING_PAYMENT");

    const session = (await pay(u, order.number).expect(200)).body;
    expect(session).toMatchObject({ method: "CARD", status: "PENDING", amountFils: order.totalFils, sandbox: true, upi: null });

    const declined = await request(t.http).post(`/orders/${order.number}/payment/card`).set(u.auth).send({ ...goodCard, number: "4000000000000002" });
    expect(declined.status).toBe(402);
    expect(declined.body.message).toContain("declined");
    expect((await pay(u, order.number)).body.failureReason).toContain("declined");
    expect((await request(t.http).get(`/orders/${order.number}`).set(u.auth)).body.status).toBe("PENDING_PAYMENT");

    await request(t.http).post(`/orders/${order.number}/payment/card`).set(u.auth).send({ ...goodCard, number: "4242424242424241" }).expect(400); // fails the Luhn check
    await request(t.http).post(`/orders/${order.number}/payment/card`).set(u.auth).send({ ...goodCard, expYear: 2020 }).expect(400);

    const paid = await request(t.http).post(`/orders/${order.number}/payment/card`).set(u.auth).send(goodCard).expect(200);
    expect(paid.body).toMatchObject({ status: "PAID", card: { brand: "Visa", last4: "4242" } });
    expect((await request(t.http).get(`/orders/${order.number}`).set(u.auth)).body.status).toBe("PLACED");
    expect(await stock(u.offer.id)).toEqual({ stock: u.offer.stock - 2, reserved: 0 });

    const p = await db.payment.findFirstOrThrow({ where: { order: { number: order.number } } });
    expect(p).toMatchObject({ status: "PAID", gateway: "fake-pay", cardLast4: "4242", failureReason: null });
    expect(JSON.stringify(p)).not.toContain("4242424242424242"); // the full number is never kept
    // the customer's cart is emptied only once paid
    expect((await request(t.http).get("/cart").set(u.auth)).body.lines).toEqual([]);
  });

  it("shows a UPI QR for the exact amount in rupees and places the order when the webhook says paid", async () => {
    const u = await shopper();
    const order = (await checkout(u, "UPI").expect(201)).body;
    const s = (await pay(u, order.number).expect(200)).body;
    expect(s).toMatchObject({ method: "UPI", status: "PENDING" });
    expect(s.upi.qrDataUrl).toMatch(/^data:image\/png;base64,/);
    expect(s.upi.uri).toContain("cu=INR");
    expect(s.upi.uri).toContain(`tr=${order.number}`);
    expect(s.upi.amountPaise).toBe(Math.round(order.totalFils * s.upi.rate));
    // asking again keeps the same provider reference
    const ref = (await db.payment.findFirstOrThrow({ where: { order: { number: order.number } } })).gatewayRef;
    await pay(u, order.number).expect(200);
    expect((await db.payment.findFirstOrThrow({ where: { order: { number: order.number } } })).gatewayRef).toBe(ref);

    // unsigned and wrong-amount updates change nothing
    const body = { ref, status: "PAID", externalId: "x1", amountFils: order.totalFils };
    await webhook(body, false).expect(401);
    await webhook({ ...body, amountFils: order.totalFils - 100 }, false).expect(401);
    const wrong = { ...body, amountFils: order.totalFils - 100 };
    await webhook(wrong).expect(400);
    expect((await request(t.http).get(`/orders/${order.number}`).set(u.auth)).body.status).toBe("PENDING_PAYMENT");

    expect((await webhook(body).expect(200)).body.applied).toBe(true);
    expect((await webhook(body).expect(200)).body.applied).toBe(false); // a repeat does nothing
    expect((await request(t.http).get(`/orders/${order.number}`).set(u.auth)).body.status).toBe("PLACED");
    expect((await pay(u, order.number)).body).toMatchObject({ status: "PAID", upi: null });
    expect(await stock(u.offer.id)).toEqual({ stock: u.offer.stock - 1, reserved: 0 });
  });

  it("keeps the order waiting after a failed UPI payment, and lets the demo button play both outcomes", async () => {
    const u = await shopper();
    const order = (await checkout(u, "UPI").expect(201)).body;
    await pay(u, order.number).expect(200);
    const failed = await request(t.http).post(`/orders/${order.number}/payment/simulate`).set(u.auth).send({ outcome: "FAILED" }).expect(200);
    expect(failed.body).toMatchObject({ status: "PENDING", failureReason: expect.stringContaining("not completed") });
    const paid = await request(t.http).post(`/orders/${order.number}/payment/simulate`).set(u.auth).send({ outcome: "PAID" }).expect(200);
    expect(paid.body.status).toBe("PAID");
    expect((await request(t.http).get(`/orders/${order.number}`).set(u.auth)).body.status).toBe("PLACED");
  });

  it("keeps one customer's payment away from another", async () => {
    const u = await shopper();
    const order = (await checkout(u, "UPI").expect(201)).body;
    const other = await t.signIn();
    users.push(other.userId);
    await pay(other, order.number).expect(404);
    await request(t.http).post(`/orders/${order.number}/payment/simulate`).set(other.auth).send({ outcome: "PAID" }).expect(404);
    await request(t.http).get(`/orders/${order.number}/payment`).expect(401);
  });

  it("does not offer payment pages for cash on delivery orders", async () => {
    const u = await shopper();
    const order = (await checkout(u, "CASH_ON_DELIVERY").expect(201)).body;
    await pay(u, order.number).expect(400);
  });

  it("refunds money that arrives after the hold ran out", async () => {
    const u = await shopper();
    const order = (await checkout(u, "UPI").expect(201)).body;
    await pay(u, order.number).expect(200);
    const row = await db.order.findUniqueOrThrow({ where: { number: order.number } });
    await db.stockReservation.updateMany({ where: { orderId: row.id }, data: { expiresAt: new Date(Date.now() - 60_000) } });
    await orders.expireReservations();
    expect((await request(t.http).get(`/orders/${order.number}`).set(u.auth)).body.status).toBe("CANCELLED");
    expect((await pay(u, order.number)).body.status).toBe("EXPIRED");

    const ref = (await db.payment.findFirstOrThrow({ where: { orderId: row.id } })).gatewayRef;
    await webhook({ ref, status: "PAID", externalId: "late1", amountFils: order.totalFils }).expect(200);
    const p = await db.payment.findFirstOrThrow({ where: { orderId: row.id }, include: { refunds: true } });
    expect(p.status).toBe("REFUNDED");
    expect(p.refunds).toHaveLength(1);
    expect(p.refunds[0]).toMatchObject({ amountFils: order.totalFils, status: "COMPLETED" });
    expect(p.refunds[0]!.gatewayRef).toMatch(/^re_/);
    // a repeat of the same update does not refund twice
    await webhook({ ref, status: "PAID", externalId: "late1", amountFils: order.totalFils }).expect(200);
    expect(await db.refund.count({ where: { paymentId: p.id } })).toBe(1);
    expect((await request(t.http).get(`/orders/${order.number}`).set(u.auth)).body.status).toBe("CANCELLED");
  });

  it("refunds an order paid online in full when the customer cancels before a seller starts", async () => {
    const u = await shopper();
    const order = (await checkout(u, "CARD").expect(201)).body;
    await request(t.http).post(`/orders/${order.number}/payment/card`).set(u.auth).send(goodCard).expect(200);
    const asked = await request(t.http).post(`/orders/${order.number}/cancel`).set(u.auth).send({ category: "Delivery", issue: "Delivery is too slow", description: "Need it sooner" }).expect(200);
    // Held for staff: still placed, nothing refunded yet.
    expect(asked.body).toMatchObject({ status: "PLACED", cancellation: { status: "REQUESTED" } });
    expect(await db.refund.count({ where: { payment: { order: { number: order.number } } } })).toBe(0);
    await request(t.http).post(`/admin/orders/${order.number}/cancellation`).set(u.auth).send({ decision: "approve" }).expect(403);
    const cancelled = await request(t.http).post(`/admin/orders/${order.number}/cancellation`).set(admin.auth).send({ decision: "approve" }).expect(200);
    expect(cancelled.body.status).toBe("CANCELLED");
    const p = await db.payment.findFirstOrThrow({ where: { order: { number: order.number } }, include: { refunds: true } });
    expect(p.status).toBe("REFUNDED");
    expect(p.refunds).toMatchObject([{ amountFils: order.totalFils, status: "COMPLETED" }]);
    expect(await stock(u.offer.id)).toEqual({ stock: u.offer.stock, reserved: 0 });
    const note = await db.notification.findFirst({ where: { userId: u.userId, template: "ORDER_CANCELLED" } });
    expect(JSON.stringify(note)).toContain("refunding");
  });

  it("lets staff cancel a paid online order, refunding it, but not once a parcel has shipped", async () => {
    const u = await shopper();
    const order = (await checkout(u, "UPI").expect(201)).body;
    await request(t.http).post(`/orders/${order.number}/payment/simulate`).set(u.auth).send({ outcome: "PAID" }).expect(200);
    await request(t.http).post(`/admin/orders/${order.number}/cancel`).set(admin.auth).send({ category: "Stock and fulfilment", issue: "Out of stock", description: "Out of stock at the warehouse" }).expect(200);
    const p = await db.payment.findFirstOrThrow({ where: { order: { number: order.number } }, include: { refunds: true } });
    expect(p).toMatchObject({ status: "REFUNDED" });
    expect(p.refunds[0]).toMatchObject({ amountFils: order.totalFils });

    const v = await shopper();
    const o2 = (await checkout(v, "CARD").expect(201)).body;
    await request(t.http).post(`/orders/${o2.number}/payment/card`).set(v.auth).send(goodCard).expect(200);
    const parcel = await db.subOrder.findFirstOrThrow({ where: { order: { number: o2.number } } });
    for (const status of ["ACCEPTED", "PACKED", "SHIPPED"] as const) {
      await request(t.http).post(`/admin/orders/${o2.number}/parcels/${parcel.id}/status`).set(admin.auth).send(status === "SHIPPED" ? { status, carrier: "Aramex" } : { status }).expect(200);
    }
    await request(t.http).post(`/admin/orders/${o2.number}/cancel`).set(admin.auth).send({ category: "Other", issue: "Other", description: "Testing a shipped order" }).expect(409);
    expect(await db.refund.count({ where: { payment: { order: { number: o2.number } } } })).toBe(0);
  });

  it("refuses online methods that are not supported or not available", async () => {
    const u = await shopper();
    await checkout(u, "APPLE_PAY").expect(400);
    await checkout(u, "PAY_LATER").expect(400);
  });
});
