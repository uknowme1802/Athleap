import { INestApplication } from "@nestjs/common";
import { PrismaClient } from "@prisma/client";
import request from "supertest";
import { OrdersService } from "../src/orders/orders.service";
import { bootApp, TestApp } from "./helpers";

const address = {
  label: "Home",
  fullName: "Test Buyer",
  phone: "0501234567",
  emirate: "Dubai",
  area: "Al Barsha",
  building: "Tower 4",
};

const WHY = { category: "Changed my mind", issue: "No longer need it", description: "I do not need it any more" };

describe.skipIf(!process.env.DATABASE_URL)("orders", () => {
  let t: TestApp;
  let app: INestApplication;
  let orders: OrdersService;
  const db = new PrismaClient();
  const users: string[] = [];
  /** Offers whose stock we change are restored in afterAll. */
  const touched = new Map<string, { stock: number; reserved: number; status: "ACTIVE" }>();

  beforeAll(async () => {
    t = await bootApp();
    app = t.app;
    orders = app.get(OrdersService);
  });

  afterAll(async () => {
    for (const [id, o] of touched) await db.offer.update({ where: { id }, data: o });
    // Orders point at addresses and offers, so remove the test users' orders first.
    const orderIds = (await db.order.findMany({ where: { userId: { in: users } }, select: { id: true } })).map((o) => o.id);
    await db.payment.deleteMany({ where: { orderId: { in: orderIds } } });
    await db.order.deleteMany({ where: { id: { in: orderIds } } });
    await db.user.deleteMany({ where: { id: { in: users } } });
    await app.close();
    await db.$disconnect();
  });

  /** A fresh customer with an address. */
  async function customer() {
    const u = await t.signIn();
    users.push(u.userId);
    const res = await request(t.http).post("/addresses").set(u.auth).send(address).expect(201);
    return { ...u, addressId: res.body.id as string };
  }

  /** Buyable offers from different sellers, with plenty of stock and nothing reserved. */
  async function offersFrom(sellerCount: number, minPrice = 0, maxPrice = 1_000_000) {
    const found = await db.offer.findMany({
      where: {
        status: "ACTIVE",
        seller: { status: "APPROVED" },
        stock: { gte: 10 },
        reserved: 0,
        priceFils: { gte: minPrice, lte: maxPrice },
        variant: { product: { isPublished: true } },
      },
      orderBy: { id: "asc" },
    });
    const bySeller = new Map<string, (typeof found)[number]>();
    for (const o of found) if (!bySeller.has(o.sellerId)) bySeller.set(o.sellerId, o);
    const picked = [...bySeller.values()].slice(0, sellerCount);
    if (picked.length < sellerCount) throw new Error("seed data has too few sellers");
    for (const o of picked) touched.set(o.id, { stock: o.stock, reserved: o.reserved, status: "ACTIVE" });
    return picked;
  }

  const addToCart = (auth: Record<string, string>, offerId: string, quantity = 1) =>
    request(t.http).post("/cart/items").set(auth).send({ offerId, quantity }).expect(200);
  const stock = async (id: string) => db.offer.findUniqueOrThrow({ where: { id }, select: { stock: true, reserved: true } });
  const place = (u: { auth: Record<string, string>; addressId: string }, paymentMethod: string) =>
    request(t.http).post("/orders").set(u.auth).send({ addressId: u.addressId, paymentMethod });

  it("requires sign-in", async () => {
    await request(t.http).post("/orders").send({}).expect(401);
    await request(t.http).get("/orders").expect(401);
  });

  it("places a cash on delivery order split per seller, takes stock and empties the cart", async () => {
    const u = await customer();
    const [a, b] = await offersFrom(2, 0, 20_000);
    await addToCart(u.auth, a.id, 2);
    await addToCart(u.auth, b.id, 1);

    const res = await place(u, "CASH_ON_DELIVERY").expect(201);
    const o = res.body;

    expect(o.number).toMatch(/^LM-\d{8}$/);
    expect(o.status).toBe("PLACED");
    expect(o.parcels).toHaveLength(2);
    expect(o.parcels.reduce((n: number, p: { items: unknown[] }) => n + p.items.length, 0)).toBe(2);
    const subtotal = a.priceFils * 2 + b.priceFils;
    expect(o.subtotalFils).toBe(subtotal);
    expect(o.codFeeFils).toBe(1_000);
    expect(o.totalFils).toBe(subtotal + o.deliveryFeeFils + 1_000);
    expect(o.parcels.reduce((n: number, p: { subtotalFils: number }) => n + p.subtotalFils, 0)).toBe(subtotal);
    expect(o.history.map((h: { status: string }) => h.status)).toEqual(["PENDING_PAYMENT", "PLACED"]);
    expect(o.paymentExpiresAt).toBeNull();

    expect(await stock(a.id)).toEqual({ stock: a.stock - 2, reserved: 0 });
    expect(await stock(b.id)).toEqual({ stock: b.stock - 1, reserved: 0 });
    const cart = await request(t.http).get("/cart").set(u.auth).expect(200);
    expect(cart.body.lines).toEqual([]);

    const list = await request(t.http).get("/orders").set(u.auth).expect(200);
    expect(list.body).toMatchObject({ total: 1, items: [{ number: o.number, itemCount: 3 }] });
    const one = await request(t.http).get(`/orders/${o.number}`).set(u.auth).expect(200);
    expect(one.body.number).toBe(o.number);
  });

  it("records commission per seller from the seller's rate", async () => {
    const u = await customer();
    const [a] = await offersFrom(1);
    await addToCart(u.auth, a.id, 1);
    const res = await place(u, "CASH_ON_DELIVERY").expect(201);
    const seller = await db.seller.findUniqueOrThrow({ where: { id: a.sellerId } });
    const sub = await db.subOrder.findFirstOrThrow({ where: { order: { number: res.body.number } } });
    expect(sub.commissionFils).toBe(Math.round((a.priceFils * seller.commissionBps) / 10_000));
  });

  it("charges delivery below AED 150 and not above", async () => {
    const [cheap] = await offersFrom(1, 0, 14_000);
    const u = await customer();
    await addToCart(u.auth, cheap.id, 1);
    expect((await place(u, "CASH_ON_DELIVERY").expect(201)).body.deliveryFeeFils).toBe(1_500);

    const [pricey] = await offersFrom(1, 15_000, 90_000);
    const u2 = await customer();
    await addToCart(u2.auth, pricey.id, 1);
    expect((await place(u2, "CASH_ON_DELIVERY").expect(201)).body.deliveryFeeFils).toBe(0);
  });

  it("holds stock for an online order until it is paid, then places it", async () => {
    const u = await customer();
    const [a] = await offersFrom(1);
    await addToCart(u.auth, a.id, 2);
    const res = await place(u, "CARD").expect(201);
    expect(res.body.status).toBe("PENDING_PAYMENT");
    expect(res.body.paymentExpiresAt).toBeTruthy();
    expect(res.body.codFeeFils).toBe(0);
    expect(await stock(a.id)).toEqual({ stock: a.stock, reserved: 2 });
    // The cart stays until payment lands.
    expect((await request(t.http).get("/cart").set(u.auth).expect(200)).body.lines).toHaveLength(1);

    const order = await db.order.findUniqueOrThrow({ where: { number: res.body.number } });
    expect(await orders.markPaid(order.id, "gw_123")).toBe("placed");
    expect(await orders.markPaid(order.id, "gw_123")).toBe("already_placed");
    expect(await stock(a.id)).toEqual({ stock: a.stock - 2, reserved: 0 });
    expect((await db.payment.findFirstOrThrow({ where: { orderId: order.id } })).status).toBe("PAID");
    expect((await request(t.http).get("/cart").set(u.auth).expect(200)).body.lines).toEqual([]);
    expect((await request(t.http).get(`/orders/${res.body.number}`).set(u.auth).expect(200)).body.status).toBe("PLACED");
  });

  it("lets an unpaid hold expire and gives the stock back", async () => {
    const u = await customer();
    const [a] = await offersFrom(1);
    await addToCart(u.auth, a.id, 3);
    const res = await place(u, "CARD").expect(201);
    const order = await db.order.findUniqueOrThrow({ where: { number: res.body.number } });

    expect(await stock(a.id)).toEqual({ stock: a.stock, reserved: 3 });
    await orders.expireReservations(new Date(Date.now() + 16 * 60_000));
    expect(await stock(a.id)).toEqual({ stock: a.stock, reserved: 0 });
    expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe("CANCELLED");
    // Paying after expiry is refused so the caller knows to refund.
    expect(await orders.markPaid(order.id)).toBe("not_payable");
  });

  it("does not expire a hold that is still within its window", async () => {
    const u = await customer();
    const [a] = await offersFrom(1);
    await addToCart(u.auth, a.id, 1);
    const res = await place(u, "CARD").expect(201);
    await orders.expireReservations();
    expect((await request(t.http).get(`/orders/${res.body.number}`).set(u.auth).expect(200)).body.status).toBe("PENDING_PAYMENT");
    expect(await stock(a.id)).toEqual({ stock: a.stock, reserved: 1 });
  });

  it("cancels an unpaid order and restocks", async () => {
    const u = await customer();
    const [a] = await offersFrom(1);
    await addToCart(u.auth, a.id, 2);
    const res = await place(u, "CARD").expect(201);
    const c = await request(t.http).post(`/orders/${res.body.number}/cancel`).set(u.auth).send(WHY).expect(200);
    expect(c.body).toMatchObject({ status: "CANCELLED", cancellation: { status: "APPROVED", category: "Changed my mind" } });
    expect(await stock(a.id)).toEqual({ stock: a.stock, reserved: 0 });
  });

  it("asks a customer why, and holds a placed order's cancellation for staff", async () => {
    const admin = await t.signInAdmin();
    users.push(admin.userId);
    const u = await customer();
    const [a, b] = await offersFrom(2);
    await addToCart(u.auth, a.id, 2);
    const first = await place(u, "CASH_ON_DELIVERY").expect(201);
    const url = `/orders/${first.body.number}/cancel`;

    // A reason is required, and the issue must belong to the category.
    await request(t.http).post(url).set(u.auth).send({}).expect(400);
    await request(t.http).post(url).set(u.auth).send({ ...WHY, issue: "Out of stock" }).expect(400);
    await request(t.http).post(url).set(u.auth).send({ ...WHY, description: "no" }).expect(400);
    // Staff-only reasons are not for customers.
    await request(t.http).post(url).set(u.auth).send({ category: "Risk and compliance", issue: "Suspected fraud", description: "Not for customers" }).expect(400);

    // The request is held: still placed, stock still taken, parcels cannot move.
    const asked = await request(t.http).post(url).set(u.auth).send(WHY).expect(200);
    expect(asked.body).toMatchObject({ status: "PLACED", cancellation: { status: "REQUESTED", source: "CUSTOMER", issue: "No longer need it" } });
    expect(await stock(a.id)).toEqual({ stock: a.stock - 2, reserved: 0 });
    await request(t.http).post(url).set(u.auth).send(WHY).expect(409); // already asked
    const detail = await request(t.http).get(`/admin/orders/${first.body.number}`).set(admin.auth).expect(200);
    expect(detail.body.cancellation).toMatchObject({ status: "REQUESTED", requestedBy: { id: u.userId, phone: u.phone } });
    expect(detail.body.customer.id).toBe(u.userId);
    const parcel = detail.body.parcels[0].id;
    await request(t.http).post(`/admin/orders/${first.body.number}/parcels/${parcel}/status`).set(admin.auth).send({ status: "ACCEPTED" }).expect(409);
    const list = await request(t.http).get("/admin/orders?cancel=REQUESTED").set(admin.auth).expect(200);
    expect(list.body.items.map((o: { number: string }) => o.number)).toContain(first.body.number);

    // Staff turn it down: the order carries on and the customer may ask again later.
    const kept = await request(t.http).post(`/admin/orders/${first.body.number}/cancellation`).set(admin.auth).send({ decision: "reject", note: "Already packed" }).expect(200);
    expect(kept.body).toMatchObject({ status: "PLACED", cancellation: { status: "REJECTED", decisionNote: "Already packed", decidedBy: { id: admin.userId } } });
    await request(t.http).post(`/admin/orders/${first.body.number}/cancellation`).set(admin.auth).send({ decision: "approve" }).expect(409); // nothing waiting
    await request(t.http).post(`/admin/orders/${first.body.number}/parcels/${parcel}/status`).set(admin.auth).send({ status: "ACCEPTED" }).expect(200);

    // Once a seller started, the customer cannot ask any more.
    await request(t.http).post(url).set(u.auth).send(WHY).expect(409);

    // A fresh order: staff approve, so it is cancelled and restocked.
    await addToCart(u.auth, b.id, 1);
    const second = await place(u, "CASH_ON_DELIVERY").expect(201);
    await request(t.http).post(`/orders/${second.body.number}/cancel`).set(u.auth).send(WHY).expect(200);
    const done = await request(t.http).post(`/admin/orders/${second.body.number}/cancellation`).set(admin.auth).send({ decision: "approve" }).expect(200);
    expect(done.body).toMatchObject({ status: "CANCELLED", cancellation: { status: "APPROVED", requestedBy: { id: u.userId }, decidedBy: { id: admin.userId } } });
    expect(await stock(b.id)).toEqual({ stock: b.stock, reserved: 0 });
    await request(t.http).post(`/admin/orders/${second.body.number}/cancellation`).set(admin.auth).send({ decision: "approve" }).expect(409);
  });

  it("starting a new checkout releases the earlier unpaid one", async () => {
    const u = await customer();
    const [a] = await offersFrom(1);
    await addToCart(u.auth, a.id, 2);
    const one = await place(u, "CARD").expect(201);
    const two = await place(u, "CARD").expect(201);
    expect(two.body.number).not.toBe(one.body.number);
    expect(await stock(a.id)).toEqual({ stock: a.stock, reserved: 2 }); // held once, not twice
    expect((await request(t.http).get(`/orders/${one.body.number}`).set(u.auth).expect(200)).body.status).toBe("CANCELLED");
  });

  it("refuses an empty cart, an unknown address and pay later", async () => {
    const u = await customer();
    await place(u, "CARD").expect(400);
    const [a] = await offersFrom(1);
    await addToCart(u.auth, a.id, 1);
    await place({ auth: u.auth, addressId: "nope" }, "CARD").expect(404);
    await place(u, "PAY_LATER").expect(400);
    await place(u, "BITCOIN").expect(400);
  });

  it("will not use another customer's address", async () => {
    const owner = await customer();
    const other = await customer();
    const [a] = await offersFrom(1);
    await addToCart(other.auth, a.id, 1);
    await place({ auth: other.auth, addressId: owner.addressId }, "CARD").expect(404);
  });

  it("refuses cash on delivery above the limit but allows the same cart online", async () => {
    const [a] = await offersFrom(1, 5_000);
    const u = await customer();
    const qty = Math.ceil(100_000 / a.priceFils) + 1;
    await db.offer.update({ where: { id: a.id }, data: { stock: Math.max(a.stock, qty) } });
    await addToCart(u.auth, a.id, qty);
    await place(u, "CASH_ON_DELIVERY").expect(400);
    await place(u, "CARD").expect(201);
  });

  it("reports items that changed since they were added to the cart", async () => {
    const u = await customer();
    const [a] = await offersFrom(1);
    await addToCart(u.auth, a.id, 5);
    await db.offer.update({ where: { id: a.id }, data: { stock: 2 } });
    const res = await place(u, "CASH_ON_DELIVERY").expect(409);
    expect(res.body.errors).toEqual([{ offerId: a.id, issue: "LOW_STOCK", available: 2 }]);

    await db.offer.update({ where: { id: a.id }, data: { stock: a.stock, status: "PAUSED" } });
    const res2 = await place(u, "CASH_ON_DELIVERY").expect(409);
    expect(res2.body.errors[0]).toMatchObject({ offerId: a.id, issue: "UNAVAILABLE" });
  });

  it("never oversells the last unit when two buyers race", async () => {
    const [a] = await offersFrom(1);
    await db.offer.update({ where: { id: a.id }, data: { stock: 1, reserved: 0 } });
    const [u1, u2] = [await customer(), await customer()];
    await addToCart(u1.auth, a.id, 1);
    await addToCart(u2.auth, a.id, 1);
    const results = await Promise.all([place(u1, "CASH_ON_DELIVERY"), place(u2, "CASH_ON_DELIVERY")]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await stock(a.id)).toEqual({ stock: 0, reserved: 0 });
  });

  it("keeps orders private to their owner", async () => {
    const u = await customer();
    const other = await customer();
    const [a] = await offersFrom(1);
    await addToCart(u.auth, a.id, 1);
    const res = await place(u, "CASH_ON_DELIVERY").expect(201);
    await request(t.http).get(`/orders/${res.body.number}`).set(other.auth).expect(404);
    await request(t.http).post(`/orders/${res.body.number}/cancel`).set(other.auth).send(WHY).expect(404);
    expect((await request(t.http).get("/orders").set(other.auth).expect(200)).body.total).toBe(0);
  });
});
