import { INestApplication } from "@nestjs/common";
import { PrismaClient } from "@prisma/client";
import request from "supertest";
import { orderStatusFromParcels } from "../src/orders/admin-orders.service";
import { bootApp, TestApp } from "./helpers";

const address = {
  label: "Home",
  fullName: "Admin Test Buyer",
  phone: "0501234567",
  emirate: "Dubai",
  area: "Al Barsha",
  building: "Tower 4",
};

describe("orderStatusFromParcels", () => {
  it("follows the parcels and ignores cancelled ones", () => {
    expect(orderStatusFromParcels(["PENDING", "PENDING"])).toBe("PLACED");
    expect(orderStatusFromParcels(["ACCEPTED", "PENDING"])).toBe("CONFIRMED");
    expect(orderStatusFromParcels(["SHIPPED", "PACKED"])).toBe("PARTIALLY_SHIPPED");
    expect(orderStatusFromParcels(["SHIPPED", "SHIPPED"])).toBe("SHIPPED");
    expect(orderStatusFromParcels(["DELIVERED", "SHIPPED"])).toBe("SHIPPED");
    expect(orderStatusFromParcels(["DELIVERED", "DELIVERED"])).toBe("DELIVERED");
    expect(orderStatusFromParcels(["DELIVERED", "CANCELLED"])).toBe("DELIVERED");
    expect(orderStatusFromParcels(["CANCELLED"])).toBe("CANCELLED");
  });
});

const WHY = { category: "Customer request", issue: "Customer asked to cancel", description: "Customer asked by phone" };

describe.skipIf(!process.env.DATABASE_URL)("admin orders", () => {
  let t: TestApp;
  let app: INestApplication;
  let admin: Awaited<ReturnType<TestApp["signInAdmin"]>>;
  const db = new PrismaClient();
  const users: string[] = [];
  const touched = new Map<string, { stock: number; reserved: number; status: "ACTIVE" }>();

  beforeAll(async () => {
    t = await bootApp();
    app = t.app;
    admin = await t.signInAdmin();
  });

  afterAll(async () => {
    for (const [id, o] of touched) await db.offer.update({ where: { id }, data: o });
    const orderIds = (await db.order.findMany({ where: { userId: { in: users } }, select: { id: true } })).map((o) => o.id);
    await db.payment.deleteMany({ where: { orderId: { in: orderIds } } });
    await db.order.deleteMany({ where: { id: { in: orderIds } } });
    await db.auditLog.deleteMany({ where: { actorId: admin.userId } });
    await db.user.deleteMany({ where: { id: { in: [...users, admin.userId] } } });
    await app.close();
    await db.$disconnect();
  });

  /** Places a cash on delivery order with items from two sellers. */
  async function codOrder() {
    const u = await t.signIn();
    users.push(u.userId);
    const addr = await request(t.http).post("/addresses").set(u.auth).send(address).expect(201);
    const found = await db.offer.findMany({
      where: {
        status: "ACTIVE",
        seller: { status: "APPROVED" },
        stock: { gte: 10 },
        reserved: 0,
        priceFils: { lte: 40_000 },
        variant: { product: { isPublished: true } },
      },
      orderBy: { id: "asc" },
    });
    const bySeller = new Map<string, (typeof found)[number]>();
    for (const o of found) if (!bySeller.has(o.sellerId)) bySeller.set(o.sellerId, o);
    const offers = [...bySeller.values()].slice(0, 2);
    expect(offers).toHaveLength(2);
    for (const o of offers) {
      touched.set(o.id, { stock: o.stock, reserved: o.reserved, status: "ACTIVE" });
      await request(t.http).post("/cart/items").set(u.auth).send({ offerId: o.id, quantity: 1 }).expect(200);
    }
    const res = await request(t.http)
      .post("/orders")
      .set(u.auth)
      .send({ addressId: addr.body.id, paymentMethod: "CASH_ON_DELIVERY" })
      .expect(201);
    return { user: u, number: res.body.number as string, offers };
  }

  const getOrder = async (number: string) => (await request(t.http).get(`/admin/orders/${number}`).set(admin.auth).expect(200)).body;
  const move = (number: string, parcelId: string, body: object) =>
    request(t.http).post(`/admin/orders/${number}/parcels/${parcelId}/status`).set(admin.auth).send(body);
  const stockOf = async (id: string) => (await db.offer.findUniqueOrThrow({ where: { id }, select: { stock: true } })).stock;

  it("is for admins only", async () => {
    const customer = await t.signIn();
    users.push(customer.userId);
    await request(t.http).get("/admin/orders").expect(401);
    await request(t.http).get("/admin/orders").set(customer.auth).expect(403);
    await request(t.http).get("/admin/stats").set(customer.auth).expect(403);
  });

  it("lists orders, filters and searches them", async () => {
    const { number, user } = await codOrder();
    const byNumber = await request(t.http).get("/admin/orders").query({ q: number }).set(admin.auth).expect(200);
    expect(byNumber.body.items).toHaveLength(1);
    expect(byNumber.body.items[0]).toMatchObject({ number, status: "PLACED", paymentMethod: "CASH_ON_DELIVERY" });
    expect(byNumber.body.items[0].customer.name).toBe("Admin Test Buyer");
    expect(byNumber.body.items[0].sellers).toHaveLength(2);

    const byPhone = await request(t.http).get("/admin/orders").query({ q: user.phone }).set(admin.auth).expect(200);
    expect(byPhone.body.items.map((o: { number: string }) => o.number)).toContain(number);

    const placed = await request(t.http).get("/admin/orders").query({ status: "PLACED", limit: 100 }).set(admin.auth).expect(200);
    expect(placed.body.items.every((o: { status: string }) => o.status === "PLACED")).toBe(true);
    await request(t.http).get("/admin/orders").query({ status: "NOPE" }).set(admin.auth).expect(400);
  });

  it("shows the whole order, with the customer and parcel ids", async () => {
    const { number, user } = await codOrder();
    const o = await getOrder(number);
    expect(o.customer.phone).toBe(user.phone);
    expect(o.parcels).toHaveLength(2);
    expect(o.parcels.every((p: { id: string }) => typeof p.id === "string")).toBe(true);
    expect(o.payments).toEqual([expect.objectContaining({ method: "CASH_ON_DELIVERY", status: "PENDING" })]);
    await request(t.http).get("/admin/orders/LM-00000000").set(admin.auth).expect(404);
    await move(number, "not-a-parcel", { status: "ACCEPTED" }).expect(404);
  });

  it("moves parcels one step at a time and keeps the order status in step", async () => {
    const { number } = await codOrder();
    const [a, b] = (await getOrder(number)).parcels as { id: string }[];

    await move(number, a!.id, { status: "PACKED" }).expect(409); // cannot skip a step
    await move(number, a!.id, { status: "ACCEPTED" }).expect(200);
    expect((await getOrder(number)).status).toBe("CONFIRMED");
    await move(number, a!.id, { status: "PACKED" }).expect(200);
    await move(number, a!.id, { status: "SHIPPED" }).expect(409); // needs a carrier
    await move(number, a!.id, { status: "SHIPPED", carrier: "Aramex", trackingNumber: "AX123" }).expect(200);

    let o = await getOrder(number);
    expect(o.status).toBe("PARTIALLY_SHIPPED");
    expect(o.parcels[0]).toMatchObject({ status: "SHIPPED", carrier: "Aramex", trackingNumber: "AX123" });

    for (const s of ["ACCEPTED", "PACKED"]) await move(number, b!.id, { status: s }).expect(200);
    await move(number, b!.id, { status: "SHIPPED", carrier: "Aramex" }).expect(200);
    expect((await getOrder(number)).status).toBe("SHIPPED");

    await move(number, a!.id, { status: "DELIVERED" }).expect(200);
    o = await getOrder(number);
    expect(o.status).toBe("SHIPPED"); // one parcel is still on its way
    expect(o.payments[0].status).toBe("PENDING");

    await move(number, b!.id, { status: "DELIVERED" }).expect(200);
    o = await getOrder(number);
    expect(o.status).toBe("DELIVERED");
    expect(o.payments[0].status).toBe("PAID"); // cash collected
    expect(o.history.map((h: { status: string }) => h.status)).toEqual(
      expect.arrayContaining(["PLACED", "CONFIRMED", "PARTIALLY_SHIPPED", "SHIPPED", "DELIVERED"]),
    );

    await move(number, a!.id, { status: "DELIVERED" }).expect(409); // nothing left to do
    await request(t.http).post(`/admin/orders/${number}/cancel`).set(admin.auth).send(WHY).expect(409);
  });

  it("cancels an order that has not shipped and restocks it", async () => {
    const { number, offers } = await codOrder();
    const before = await Promise.all(offers.map((o) => stockOf(o.id)));
    // Staff pick from the staff list, not the customer one.
    await request(t.http).post(`/admin/orders/${number}/cancel`).set(admin.auth).send({ category: "Changed my mind", issue: "No longer need it", description: "Customer wording" }).expect(400);
    const cancelled = await request(t.http)
      .post(`/admin/orders/${number}/cancel`)
      .set(admin.auth)
      .send(WHY)
      .expect(200);
    expect(cancelled.body.cancellation).toMatchObject({ status: "APPROVED", source: "ADMIN", category: "Customer request", requestedBy: { id: admin.userId }, decidedBy: { id: admin.userId } });
    expect(cancelled.body.customer.id).toBeTruthy();
    expect(cancelled.body.status).toBe("CANCELLED");
    expect(cancelled.body.parcels.every((p: { status: string }) => p.status === "CANCELLED")).toBe(true);
    expect(cancelled.body.payments[0].status).toBe("FAILED");
    expect(cancelled.body.history.at(-1).note).toContain("Customer asked by phone");
    const after = await Promise.all(offers.map((o) => stockOf(o.id)));
    after.forEach((s, i) => expect(s).toBe(before[i]! + 1));

    await request(t.http).post(`/admin/orders/${number}/cancel`).set(admin.auth).send(WHY).expect(409); // already cancelled
    const [a] = cancelled.body.parcels as { id: string }[];
    await move(number, a!.id, { status: "ACCEPTED" }).expect(409);
  });

  it("refuses to cancel once a parcel has shipped", async () => {
    const { number } = await codOrder();
    const [a] = (await getOrder(number)).parcels as { id: string }[];
    for (const s of ["ACCEPTED", "PACKED"]) await move(number, a!.id, { status: s }).expect(200);
    await move(number, a!.id, { status: "SHIPPED", carrier: "Aramex" }).expect(200);
    await request(t.http).post(`/admin/orders/${number}/cancel`).set(admin.auth).send(WHY).expect(409);
  });

  it("reports what needs attention", async () => {
    await codOrder();
    const res = await request(t.http).get("/admin/stats").set(admin.auth).expect(200);
    expect(res.body.pending).toEqual({
      sellers: expect.any(Number),
      listings: expect.any(Number),
      brandRequests: expect.any(Number),
      returns: expect.any(Number),
      heldOrders: expect.any(Number),
      courierAttention: expect.any(Number),
      cancelRequests: expect.any(Number),
      codToConfirm: expect.any(Number),
      disputes: expect.any(Number),
    });
    expect(res.body.orders.PLACED).toBeGreaterThanOrEqual(1);
    expect(res.body.ordersToday).toBeGreaterThanOrEqual(1);
    expect(res.body.salesFils).toBeGreaterThan(0);
  });
});
