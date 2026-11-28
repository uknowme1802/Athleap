import { INestApplication } from "@nestjs/common";
import { PrismaClient } from "@prisma/client";
import request from "supertest";
import { bootApp, TestApp } from "./helpers";

const address = {
  label: "Home",
  fullName: "Returns Test Buyer",
  phone: "0501234567",
  emirate: "Dubai",
  area: "Al Barsha",
  building: "Tower 4",
};

describe.skipIf(!process.env.DATABASE_URL)("returns and refunds", () => {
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
    await db.refund.deleteMany({ where: { payment: { orderId: { in: orderIds } } } });
    await db.return.deleteMany({ where: { userId: { in: users } } });
    await db.payment.deleteMany({ where: { orderId: { in: orderIds } } });
    await db.order.deleteMany({ where: { id: { in: orderIds } } });
    await db.auditLog.deleteMany({ where: { actorId: admin.userId } });
    await db.user.deleteMany({ where: { id: { in: [...users, admin.userId] } } });
    await app.close();
    await db.$disconnect();
  });

  type Auth = { Authorization: string };
  interface Parcel {
    id: string;
    seller: { slug: string };
    items: { offerId: string; unitPriceFils: number; quantity: number; returnableQuantity?: number }[];
  }

  /** A cash on delivery order from two sellers, optionally taken all the way to delivered. */
  async function order(opts: { deliver?: boolean; quantities?: [number, number] } = {}) {
    const { deliver = true, quantities = [2, 1] } = opts;
    const u = await t.signIn();
    users.push(u.userId);
    const addr = await request(t.http).post("/addresses").set(u.auth).send(address).expect(201);
    const found = await db.offer.findMany({
      where: {
        status: "ACTIVE",
        seller: { status: "APPROVED" },
        stock: { gte: 10 },
        reserved: 0,
        priceFils: { lte: 30_000 },
        variant: { product: { isPublished: true } },
      },
      orderBy: { id: "asc" },
    });
    const bySeller = new Map<string, (typeof found)[number]>();
    for (const o of found) if (!bySeller.has(o.sellerId)) bySeller.set(o.sellerId, o);
    const offers = [...bySeller.values()].slice(0, 2);
    expect(offers).toHaveLength(2);
    for (const [i, o] of offers.entries()) {
      touched.set(o.id, { stock: o.stock, reserved: o.reserved, status: "ACTIVE" });
      await request(t.http).post("/cart/items").set(u.auth).send({ offerId: o.id, quantity: quantities[i] }).expect(200);
    }
    const placed = await request(t.http)
      .post("/orders")
      .set(u.auth)
      .send({ addressId: addr.body.id, paymentMethod: "CASH_ON_DELIVERY" })
      .expect(201);
    const number = placed.body.number as string;
    if (deliver) {
      const parcels = (await adminOrder(number)).parcels as Parcel[];
      for (const p of parcels) {
        for (const status of ["ACCEPTED", "PACKED"]) {
          await request(t.http).post(`/admin/orders/${number}/parcels/${p.id}/status`).set(admin.auth).send({ status }).expect(200);
        }
        await request(t.http)
          .post(`/admin/orders/${number}/parcels/${p.id}/status`)
          .set(admin.auth)
          .send({ status: "SHIPPED", carrier: "Aramex" })
          .expect(200);
        await request(t.http).post(`/admin/orders/${number}/parcels/${p.id}/status`).set(admin.auth).send({ status: "DELIVERED" }).expect(200);
      }
    }
    return { user: u, number, offers };
  }

  const adminOrder = async (number: string) => (await request(t.http).get(`/admin/orders/${number}`).set(admin.auth).expect(200)).body;
  const myOrder = async (u: { auth: Auth }, number: string) => (await request(t.http).get(`/orders/${number}`).set(u.auth).expect(200)).body;
  const stockOf = async (id: string) => (await db.offer.findUniqueOrThrow({ where: { id }, select: { stock: true } })).stock;
  const ask = (u: { auth: Auth }, body: object) => request(t.http).post("/returns").set(u.auth).send(body);
  const adminPost = (path: string, body: object = {}) => request(t.http).post(`/admin/returns/${path}`).set(admin.auth).send(body);

  /** Requests a return of `qty` of the first item in the order's first parcel and returns what is needed to follow it. */
  async function requestReturn(o: Awaited<ReturnType<typeof order>>, qty = 1) {
    const [parcel] = (await myOrder(o.user, o.number)).parcels as Parcel[];
    const item = parcel!.items[0]!;
    const res = await ask(o.user, { orderNumber: o.number, reason: "SIZE_FIT", items: [{ offerId: item.offerId, quantity: qty }] }).expect(201);
    return { id: res.body.id as string, item, parcel: parcel! };
  }

  it("needs sign-in and keeps other customers' orders private", async () => {
    await request(t.http).post("/returns").send({}).expect(401);
    await request(t.http).get("/returns").expect(401);
    const o = await order();
    const stranger = await t.signIn();
    users.push(stranger.userId);
    const [parcel] = (await myOrder(o.user, o.number)).parcels as Parcel[];
    await ask(stranger, { orderNumber: o.number, reason: "OTHER", items: [{ offerId: parcel!.items[0]!.offerId, quantity: 1 }] }).expect(404);
    const { id } = await requestReturn(o);
    await request(t.http).get(`/returns/${id}`).set(stranger.auth).expect(404);
    await request(t.http).get("/admin/returns").set(stranger.auth).expect(403);
  });

  it("only lets delivered items be returned, and checks the request", async () => {
    const pending = await order({ deliver: false });
    const [p] = (await myOrder(pending.user, pending.number)).parcels as Parcel[];
    await ask(pending.user, { orderNumber: pending.number, reason: "SIZE_FIT", items: [{ offerId: p!.items[0]!.offerId, quantity: 1 }] }).expect(409);

    const o = await order();
    const [a, b] = (await myOrder(o.user, o.number)).parcels as Parcel[];
    const itemA = a!.items[0]!;
    const itemB = b!.items[0]!;
    await ask(o.user, { orderNumber: o.number, reason: "NOPE", items: [{ offerId: itemA.offerId, quantity: 1 }] }).expect(400);
    await ask(o.user, { orderNumber: o.number, reason: "OTHER", items: [] }).expect(400);
    await ask(o.user, { orderNumber: o.number, reason: "OTHER", items: [{ offerId: "not-an-offer", quantity: 1 }] }).expect(400);
    // Items from two sellers have to be returned separately.
    await ask(o.user, {
      orderNumber: o.number,
      reason: "OTHER",
      items: [
        { offerId: itemA.offerId, quantity: 1 },
        { offerId: itemB.offerId, quantity: 1 },
      ],
    }).expect(400);
    // More than was bought.
    await ask(o.user, { orderNumber: o.number, reason: "OTHER", items: [{ offerId: itemA.offerId, quantity: itemA.quantity + 1 }] }).expect(409);
  });

  it("stops the same item being returned twice and shows what is left", async () => {
    const o = await order({ quantities: [2, 1] });
    const before = (await myOrder(o.user, o.number)).parcels as Parcel[];
    const target = before.flatMap((p) => p.items).find((i) => i.quantity === 2)!;
    expect(target.returnableQuantity).toBe(2);
    expect(before[0]!.items.length).toBeGreaterThan(0);

    const first = await ask(o.user, { orderNumber: o.number, reason: "DEFECTIVE", note: "Zip broken", items: [{ offerId: target.offerId, quantity: 1 }] }).expect(201);
    expect(first.body).toMatchObject({ status: "REQUESTED", reason: "DEFECTIVE", note: "Zip broken", orderNumber: o.number });

    const after = (await myOrder(o.user, o.number)).parcels as Parcel[];
    expect(after.flatMap((p) => p.items).find((i) => i.offerId === target.offerId)!.returnableQuantity).toBe(1);
    await ask(o.user, { orderNumber: o.number, reason: "OTHER", items: [{ offerId: target.offerId, quantity: 2 }] }).expect(409);
    await ask(o.user, { orderNumber: o.number, reason: "OTHER", items: [{ offerId: target.offerId, quantity: 1 }] }).expect(201);
    await ask(o.user, { orderNumber: o.number, reason: "OTHER", items: [{ offerId: target.offerId, quantity: 1 }] }).expect(409); // all requested

    const mine = await request(t.http).get("/returns").query({ orderNumber: o.number }).set(o.user.auth).expect(200);
    expect(mine.body.total).toBe(2);
  });

  it("refuses returns after the 14-day period", async () => {
    const o = await order();
    const full = await db.order.findFirstOrThrow({ where: { number: o.number }, select: { id: true } });
    await db.subOrder.updateMany({ where: { orderId: full.id }, data: { deliveredAt: new Date(Date.now() - 15 * 86_400_000) } });
    const [p] = (await myOrder(o.user, o.number)).parcels as Parcel[];
    expect(p!.items[0]!.returnableQuantity).toBe(0);
    const res = await ask(o.user, { orderNumber: o.number, reason: "CHANGED_MIND", items: [{ offerId: p!.items[0]!.offerId, quantity: 1 }] }).expect(409);
    expect(res.body.message).toContain("14-day");
  });

  it("takes a return from request to refund, restocking what is fine to resell", async () => {
    const o = await order({ quantities: [2, 1] });
    const [firstParcel] = (await myOrder(o.user, o.number)).parcels as Parcel[];
    const target = firstParcel!.items[0]!;
    const { id } = await requestReturn(o, target.quantity);

    // Staff can find it, and the stats count it.
    const listed = await request(t.http).get("/admin/returns").query({ status: "REQUESTED", q: o.number }).set(admin.auth).expect(200);
    expect(listed.body.items.map((r: { id: string }) => r.id)).toContain(id);
    expect((await request(t.http).get("/admin/stats").set(admin.auth).expect(200)).body.pending.returns).toBeGreaterThanOrEqual(1);

    // Steps happen in order.
    await adminPost(`${id}/picked-up`).expect(409);
    await adminPost(`${id}/receive`, { items: [] }).expect(400);
    await adminPost(`${id}/refund`).expect(409);
    await adminPost(`${id}/decision`, { decision: "REJECT" }).expect(400); // needs a reason
    await adminPost(`${id}/decision`, { decision: "APPROVE" }).expect(200);
    await adminPost(`${id}/decision`, { decision: "APPROVE" }).expect(409); // already decided
    await adminPost(`${id}/picked-up`).expect(200);

    const detail = (await request(t.http).get(`/admin/returns/${id}`).set(admin.auth).expect(200)).body;
    expect(detail.status).toBe("PICKED_UP");
    expect(detail.customer.phone).toBe(o.user.phone);
    const line = detail.items[0];
    expect(line.quantity).toBe(target.quantity);

    // Cannot accept more than came back, or skip a line.
    await adminPost(`${id}/receive`, { items: [{ returnItemId: line.id, acceptedQuantity: line.quantity + 1, restock: true }] }).expect(400);

    const stockBefore = await stockOf(target.offerId);
    const received = await adminPost(`${id}/receive`, {
      items: [{ returnItemId: line.id, acceptedQuantity: 1, restock: true }],
      note: "One item was worn",
    }).expect(200);
    expect(received.body).toMatchObject({ status: "RECEIVED", inspectionNote: "One item was worn", dueFils: target.unitPriceFils });
    expect(await stockOf(target.offerId)).toBe(stockBefore + 1);

    // A refund cannot be more than the accepted items are worth.
    await adminPost(`${id}/refund`, { amountFils: target.unitPriceFils + 1 }).expect(400);
    const refunded = await adminPost(`${id}/refund`, { note: "Bank transfer sent" }).expect(200);
    expect(refunded.body.status).toBe("REFUNDED");
    expect(refunded.body.refundFils).toBe(target.unitPriceFils);
    expect(refunded.body.refunds[0]).toMatchObject({ status: "COMPLETED", amountFils: target.unitPriceFils, reason: "Bank transfer sent" });
    await adminPost(`${id}/refund`).expect(409); // only once

    const mine = (await request(t.http).get(`/returns/${id}`).set(o.user.auth).expect(200)).body;
    expect(mine).toMatchObject({ status: "REFUNDED", refundFils: target.unitPriceFils });
    expect(mine.items[0].acceptedQuantity).toBe(1);

    const fullOrder = await adminOrder(o.number);
    expect(fullOrder.payments[0].status).toBe("PARTIALLY_REFUNDED"); // delivery and cash fees are not refunded
    expect(fullOrder.status).toBe("DELIVERED"); // not everything came back
  });

  it("marks the order refunded once every item has been returned and refunded", async () => {
    const o = await order({ quantities: [1, 1] });
    const parcels = (await myOrder(o.user, o.number)).parcels as Parcel[];
    let paid = 0;
    for (const p of parcels) {
      const item = p.items[0]!;
      const res = await ask(o.user, { orderNumber: o.number, reason: "WRONG_ITEM", items: [{ offerId: item.offerId, quantity: item.quantity }] }).expect(201);
      const id = res.body.id as string;
      await adminPost(`${id}/decision`, { decision: "APPROVE" }).expect(200);
      const detail = (await adminPost(`${id}/picked-up`).expect(200)).body;
      await adminPost(`${id}/receive`, { items: detail.items.map((l: { id: string; quantity: number }) => ({ returnItemId: l.id, acceptedQuantity: l.quantity, restock: false })) }).expect(200);
      await adminPost(`${id}/refund`).expect(200);
      paid += item.unitPriceFils * item.quantity;
      const now = await adminOrder(o.number);
      // Only after the last parcel is everything refunded.
      expect(now.status).toBe(p === parcels.at(-1) ? "REFUNDED" : "DELIVERED");
    }
    const fin = await adminOrder(o.number);
    expect(fin.parcels.every((p: { status: string }) => p.status === "RETURNED")).toBe(true);
    expect(fin.history.at(-1).status).toBe("REFUNDED");
    expect(paid).toBe(fin.subtotalFils);
  });

  it("rejects a request, which frees the items to be requested again", async () => {
    const o = await order({ quantities: [1, 1] });
    const { id, item } = await requestReturn(o, 1);
    const rejected = await adminPost(`${id}/decision`, { decision: "REJECT", note: "Outside our policy" }).expect(200);
    expect(rejected.body).toMatchObject({ status: "REJECTED", decisionNote: "Outside our policy" });
    await adminPost(`${id}/picked-up`).expect(409);
    // The customer sees why, and may ask again.
    expect((await request(t.http).get(`/returns/${id}`).set(o.user.auth).expect(200)).body.decisionNote).toBe("Outside our policy");
    await ask(o.user, { orderNumber: o.number, reason: "SIZE_FIT", items: [{ offerId: item.offerId, quantity: 1 }] }).expect(201);
  });

  it("rejects a return when nothing passes the check, with no refund or restock", async () => {
    const o = await order({ quantities: [1, 1] });
    const { id, item } = await requestReturn(o, 1);
    await adminPost(`${id}/decision`, { decision: "APPROVE" }).expect(200);
    const detail = (await adminPost(`${id}/picked-up`).expect(200)).body;
    const stockBefore = await stockOf(item.offerId);
    const res = await adminPost(`${id}/receive`, {
      items: detail.items.map((l: { id: string }) => ({ returnItemId: l.id, acceptedQuantity: 0, restock: true })),
      note: "Worn and washed",
    }).expect(200);
    expect(res.body).toMatchObject({ status: "REJECTED", dueFils: 0, inspectionNote: "Worn and washed" });
    expect(await stockOf(item.offerId)).toBe(stockBefore);
    await adminPost(`${id}/refund`).expect(409);
  });
});
