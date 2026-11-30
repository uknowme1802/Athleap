import { INestApplication } from "@nestjs/common";
import { PrismaClient } from "@prisma/client";
import request from "supertest";
import { allocateCod, canMoveShipment, MAX_DELIVERY_ATTEMPTS } from "@looma/shared";
import { emirateIn, FakeCourier } from "../src/courier/courier.adapter";
import { bootApp, TestApp } from "./helpers";

describe("canMoveShipment", () => {
  it("moves forward, skipping steps couriers skip", () => {
    expect(canMoveShipment("BOOKED", "PICKED_UP")).toBe(true);
    expect(canMoveShipment("BOOKED", "OUT_FOR_DELIVERY")).toBe(true);
    expect(canMoveShipment("PICKED_UP", "DELIVERED")).toBe(true);
  });
  it("never goes backwards or out of a final status", () => {
    expect(canMoveShipment("IN_TRANSIT", "PICKED_UP")).toBe(false);
    expect(canMoveShipment("OUT_FOR_DELIVERY", "IN_TRANSIT")).toBe(false);
    for (const final of ["DELIVERED", "RETURNED", "CANCELLED"] as const) expect(canMoveShipment(final, "IN_TRANSIT")).toBe(false);
    expect(canMoveShipment("IN_TRANSIT", "IN_TRANSIT")).toBe(false);
    expect(canMoveShipment("IN_TRANSIT", "BOOKED")).toBe(false);
  });
  it("handles failed deliveries", () => {
    expect(canMoveShipment("OUT_FOR_DELIVERY", "FAILED_ATTEMPT")).toBe(true);
    expect(canMoveShipment("IN_TRANSIT", "FAILED_ATTEMPT")).toBe(false);
    expect(canMoveShipment("FAILED_ATTEMPT", "OUT_FOR_DELIVERY")).toBe(true); // another try
    expect(canMoveShipment("FAILED_ATTEMPT", "RETURNING")).toBe(true);
    expect(canMoveShipment("RETURNING", "RETURNED")).toBe(true);
    expect(canMoveShipment("RETURNING", "DELIVERED")).toBe(false);
    expect(MAX_DELIVERY_ATTEMPTS).toBe(3);
  });
  it("lets a booking be cancelled only before pickup", () => {
    expect(canMoveShipment("BOOKED", "CANCELLED")).toBe(true);
    expect(canMoveShipment("PICKED_UP", "CANCELLED")).toBe(false);
  });
});

describe("allocateCod", () => {
  it("shares the order total in proportion and always adds up", () => {
    expect(allocateCod(10_000, [6_000, 4_000])).toEqual([6_000, 4_000]);
    const parts = allocateCod(12_501, [3_333, 3_333, 3_334]);
    expect(parts.reduce((n, p) => n + p, 0)).toBe(12_501);
    // fees on top of the goods are shared too
    const withFees = allocateCod(10_000 + 1_500 + 1_000, [6_000, 4_000]);
    expect(withFees.reduce((n, p) => n + p, 0)).toBe(12_500);
    expect(withFees[0]).toBeGreaterThan(withFees[1]!);
  });
  it("copes with one parcel and with no goods", () => {
    expect(allocateCod(9_999, [5_000])).toEqual([9_999]);
    expect(allocateCod(500, [0, 0])).toEqual([500, 0]);
    expect(allocateCod(500, [])).toEqual([]);
  });
});

describe("emirateIn", () => {
  it("finds the emirate in an address", () => {
    expect(emirateIn("Unit 4, Al Quoz Industrial, Dubai, UAE")).toBe("Dubai");
    expect(emirateIn("Mussafah, ABU DHABI")).toBe("Abu Dhabi");
    expect(emirateIn("Ras Al Khaimah Free Zone")).toBe("Ras Al Khaimah");
    expect(emirateIn("somewhere")).toBeNull();
    expect(emirateIn(null)).toBeNull();
  });
});

describe("FakeCourier", () => {
  const c = new FakeCourier("test-secret-for-couriers");
  it("prices by distance, with a cash on delivery surcharge and a dearer express", async () => {
    const near = await c.quote({ fromEmirate: "Dubai", toEmirate: "Sharjah", cod: false });
    const far = await c.quote({ fromEmirate: "Dubai", toEmirate: "Fujairah", cod: false });
    const cod = await c.quote({ fromEmirate: "Dubai", toEmirate: "Sharjah", cod: true });
    const std = (r: typeof near) => r.find((x) => x.service === "STANDARD")!;
    expect(std(far).feeFils).toBeGreaterThan(std(near).feeFils);
    expect(std(cod).feeFils).toBeGreaterThan(std(near).feeFils);
    expect(near.find((x) => x.service === "EXPRESS")!.feeFils).toBeGreaterThan(std(near).feeFils);
    expect(near.find((x) => x.service === "EXPRESS")!.etaDays).toBe(1);
  });
  it("rejects a webhook with a wrong signature and accepts a right one", () => {
    const body = { trackingNumber: "SWF1", status: "DELIVERED", externalId: "e1", occurredAt: new Date().toISOString() };
    expect(() => c.parseWebhook({ "x-courier-signature": "nope" }, body)).toThrow();
    expect(() => c.parseWebhook({}, body)).toThrow();
    const ok = c.parseWebhook({ "x-courier-signature": c.sign(body) }, body);
    expect(ok).toMatchObject({ trackingNumber: "SWF1", status: "DELIVERED", externalId: "e1" });
    // tampering with a signed field breaks the signature
    expect(() => c.parseWebhook({ "x-courier-signature": c.sign(body) }, { ...body, status: "PICKED_UP" })).toThrow();
  });
});

const address = {
  label: "Home",
  fullName: "Courier Test Buyer",
  phone: "0501234567",
  emirate: "Dubai",
  area: "Al Barsha",
  building: "Tower 4",
};

describe.skipIf(!process.env.DATABASE_URL)("courier shipments", () => {
  let t: TestApp;
  let app: INestApplication;
  let admin: Awaited<ReturnType<TestApp["signInAdmin"]>>;
  const db = new PrismaClient();
  const users: string[] = [];
  const touched = new Map<string, { stock: number; reserved: number; status: "ACTIVE" }>();
  const fake = new FakeCourier();

  beforeAll(async () => {
    t = await bootApp();
    app = t.app;
    admin = await t.signInAdmin();
  });

  afterAll(async () => {
    for (const [id, o] of touched) await db.offer.update({ where: { id }, data: o });
    const orderIds = (await db.order.findMany({ where: { userId: { in: users } }, select: { id: true } })).map((o) => o.id);
    await db.codRemittance.deleteMany({ where: { createdById: admin.userId } }).catch(() => undefined);
    await db.notification.deleteMany({ where: { userId: { in: users } } });
    await db.payment.deleteMany({ where: { orderId: { in: orderIds } } });
    await db.order.deleteMany({ where: { id: { in: orderIds } } });
    await db.codRemittance.deleteMany({ where: { createdById: admin.userId } });
    await db.auditLog.deleteMany({ where: { actorId: admin.userId } });
    await db.user.deleteMany({ where: { id: { in: [...users, admin.userId] } } });
    await app.close();
    await db.$disconnect();
  });

  /** A cash on delivery order with parcels from two sellers. */
  async function codOrder() {
    const u = await t.signIn();
    users.push(u.userId);
    const addr = await request(t.http).post("/addresses").set(u.auth).send(address).expect(201);
    const found = await db.offer.findMany({
      where: { status: "ACTIVE", seller: { status: "APPROVED" }, stock: { gte: 10 }, reserved: 0, priceFils: { lte: 40_000 }, variant: { product: { isPublished: true } } },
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
    const res = await request(t.http).post("/orders").set(u.auth).send({ addressId: addr.body.id, paymentMethod: "CASH_ON_DELIVERY" }).expect(201);
    return { user: u, number: res.body.number as string, total: res.body.totalFils as number };
  }

  const order = async (number: string) => (await request(t.http).get(`/admin/orders/${number}`).set(admin.auth).expect(200)).body;
  const step = (number: string, parcelId: string, body: object) =>
    request(t.http).post(`/admin/orders/${number}/parcels/${parcelId}/status`).set(admin.auth).send(body);
  const book = (number: string, parcelId: string, service = "STANDARD") =>
    request(t.http).post(`/admin/orders/${number}/parcels/${parcelId}/book-courier`).set(admin.auth).send({ service });
  const simulate = (shipmentId: string, status: string) => request(t.http).post(`/admin/shipments/${shipmentId}/simulate`).set(admin.auth).send({ status });

  /** Packs every parcel, then books each with the courier. */
  async function packedAndBooked() {
    const o = await codOrder();
    const detail = await order(o.number);
    const parcelIds = detail.parcels.map((p: { id: string }) => p.id) as string[];
    for (const id of parcelIds) {
      await step(o.number, id, { status: "ACCEPTED" }).expect(200);
      await step(o.number, id, { status: "PACKED" }).expect(200);
    }
    const shipments: { id: string; trackingNumber: string; parcelId: string }[] = [];
    for (const id of parcelIds) {
      const res = await book(o.number, id).expect(200);
      const p = res.body.parcels.find((x: { id: string }) => x.id === id);
      shipments.push({ id: p.shipment.id, trackingNumber: p.shipment.trackingNumber, parcelId: id });
    }
    return { ...o, parcelIds, shipments };
  }

  it("is for admins only", async () => {
    const customer = await t.signIn();
    users.push(customer.userId);
    await request(t.http).get("/admin/shipments").expect(401);
    await request(t.http).get("/admin/shipments").set(customer.auth).expect(403);
    await request(t.http).get("/admin/courier/cod").set(customer.auth).expect(403);
    await request(t.http).post("/admin/courier/remittances").set(customer.auth).send({}).expect(403);
  });

  it("quotes, then books a packed parcel: it ships with a tracking number and an invoice, and the cash adds up", async () => {
    const o = await codOrder();
    const detail = await order(o.number);
    const [first] = detail.parcels;

    // Not packed yet.
    await book(o.number, first.id).expect(409);
    await step(o.number, first.id, { status: "ACCEPTED" }).expect(200);
    await step(o.number, first.id, { status: "PACKED" }).expect(200);

    const quote = await request(t.http).get(`/admin/orders/${o.number}/parcels/${first.id}/courier-quote`).set(admin.auth).expect(200);
    expect(quote.body.courier).toMatch(/demo/i);
    expect(quote.body.rates.map((r: { service: string }) => r.service)).toEqual(["STANDARD", "EXPRESS"]);

    const booked = await book(o.number, first.id, "EXPRESS").expect(200);
    const parcel = booked.body.parcels.find((p: { id: string }) => p.id === first.id);
    expect(parcel.status).toBe("SHIPPED");
    expect(parcel.carrier).toMatch(/demo/i);
    expect(parcel.trackingNumber).toMatch(/^SWF\d{10}$/);
    expect(parcel.shipment).toMatchObject({ status: "BOOKED", service: "EXPRESS", trackingNumber: parcel.trackingNumber, canSimulate: true });
    expect(parcel.shipment.events).toHaveLength(1);
    expect(booked.body.status).toBe("PARTIALLY_SHIPPED");
    expect(await db.taxInvoice.count({ where: { subOrderId: first.id } })).toBe(1);

    // Booked once only.
    await book(o.number, first.id).expect(409);

    // The cash to collect is shared out so the couriers together collect exactly what the customer owes.
    await step(o.number, detail.parcels[1].id, { status: "ACCEPTED" }).expect(200);
    await step(o.number, detail.parcels[1].id, { status: "PACKED" }).expect(200);
    await book(o.number, detail.parcels[1].id).expect(200);
    const cod = await db.shipment.findMany({ where: { subOrder: { order: { number: o.number } } } });
    expect(cod).toHaveLength(2);
    expect(cod.reduce((n, s) => n + s.codAmountFils, 0)).toBe(o.total);
  });

  it("will not book an order held for a fraud check", async () => {
    const o = await codOrder();
    const detail = await order(o.number);
    const id = detail.parcels[0].id as string;
    await step(o.number, id, { status: "ACCEPTED" }).expect(200);
    await step(o.number, id, { status: "PACKED" }).expect(200);
    await db.order.update({ where: { number: o.number }, data: { riskStatus: "REVIEW" } });
    await book(o.number, id).expect(409);
    await db.order.update({ where: { number: o.number }, data: { riskStatus: "CLEAR" } });
    await book(o.number, id).expect(200);
  });

  it("follows a parcel to the door, through a failed attempt, and closes the order when everything is delivered", async () => {
    const o = await packedAndBooked();
    const [a, b] = o.shipments;

    // Out of order and repeated updates do not move it back.
    await simulate(a!.id, "IN_TRANSIT").expect(200);
    await simulate(a!.id, "PICKED_UP").expect(409);
    await simulate(a!.id, "OUT_FOR_DELIVERY").expect(200);
    expect(await db.notification.count({ where: { userId: o.user.userId, template: "ORDER_OUT_FOR_DELIVERY" } })).toBeGreaterThan(0);

    const failed = await simulate(a!.id, "FAILED_ATTEMPT").expect(200);
    expect(failed.body).toMatchObject({ status: "FAILED_ATTEMPT", attempts: 1 });
    expect(await db.notification.count({ where: { userId: o.user.userId, template: "DELIVERY_FAILED" } })).toBe(1);
    const attention = await request(t.http).get("/admin/shipments").query({ attention: "1", q: a!.trackingNumber }).set(admin.auth).expect(200);
    expect(attention.body.items.map((s: { id: string }) => s.id)).toEqual([a!.id]);

    await simulate(a!.id, "OUT_FOR_DELIVERY").expect(200); // second try
    const done = await simulate(a!.id, "DELIVERED").expect(200);
    expect(done.body.status).toBe("DELIVERED");
    expect(done.body.codCollectedFils).toBe(done.body.codAmountFils);
    expect(done.body.events.map((e: { status: string }) => e.status)).toEqual(["BOOKED", "IN_TRANSIT", "OUT_FOR_DELIVERY", "FAILED_ATTEMPT", "OUT_FOR_DELIVERY", "DELIVERED"]);
    // Nothing moves after delivery.
    await simulate(a!.id, "RETURNING").expect(409);

    let detail = await order(o.number);
    expect(detail.parcels.find((p: { id: string }) => p.id === a!.parcelId).status).toBe("DELIVERED");
    expect(detail.status).toBe("SHIPPED");
    await simulate(b!.id, "DELIVERED").expect(200);
    detail = await order(o.number);
    expect(detail.status).toBe("DELIVERED");
    expect(detail.payments[0].status).toBe("PAID");
  });

  it("takes signed webhooks from the courier, once each", async () => {
    const o = await packedAndBooked();
    const s = o.shipments[0]!;
    const send = (e: Record<string, string>, sig?: string) =>
      request(t.http).post("/courier/webhook").set("x-courier-signature", sig ?? fake.sign(e as never)).send(e);
    const e = { trackingNumber: s.trackingNumber, status: "PICKED_UP", externalId: "evt-1", occurredAt: new Date().toISOString(), location: "Dubai hub" };

    await send(e, "forged").expect(401);
    await request(t.http).post("/courier/webhook").send(e).expect(401);
    const first = await send(e).expect(200);
    expect(first.body).toEqual({ ok: true, applied: true });
    const again = await send(e).expect(200);
    expect(again.body.applied).toBe(false);
    const row = await db.shipment.findUniqueOrThrow({ where: { id: s.id }, include: { events: true } });
    expect(row.status).toBe("PICKED_UP");
    expect(row.events.filter((x) => x.externalId === "evt-1")).toHaveLength(1);

    const unknown = { ...e, trackingNumber: "SWF0000000000", externalId: "evt-2" };
    await send(unknown).expect(404);
  });

  it("lets the customer follow their own parcels and nobody else", async () => {
    const o = await packedAndBooked();
    const s = o.shipments[0]!;
    await simulate(s.id, "PICKED_UP").expect(200);
    const mine = await request(t.http).get(`/orders/${o.number}/tracking`).set(o.user.auth).expect(200);
    const shipped = mine.body.parcels.find((p: { shipment: { trackingNumber: string } | null }) => p.shipment?.trackingNumber === s.trackingNumber);
    expect(shipped.shipment.status).toBe("PICKED_UP");
    expect(shipped.shipment.events.map((e: { status: string }) => e.status)).toEqual(["BOOKED", "PICKED_UP"]);
    expect(JSON.stringify(mine.body)).not.toMatch(/feeFils|codAmountFils/);

    const stranger = await t.signIn();
    users.push(stranger.userId);
    await request(t.http).get(`/orders/${o.number}/tracking`).set(stranger.auth).expect(404);
    await request(t.http).get(`/orders/${o.number}/tracking`).expect(401);
  });

  it("prints a label", async () => {
    const o = await packedAndBooked();
    const res = await request(t.http).get(`/admin/shipments/${o.shipments[0]!.id}/label`).set(admin.auth).buffer(true).parse((r, cb) => {
      const chunks: Buffer[] = [];
      r.on("data", (c: Buffer) => chunks.push(c));
      r.on("end", () => cb(null, Buffer.concat(chunks)));
    }).expect(200);
    expect(res.headers["content-type"]).toContain("application/pdf");
    expect((res.body as Buffer).subarray(0, 4).toString()).toBe("%PDF");
  });

  it("closes the shipment too when staff mark the parcel delivered by hand", async () => {
    const o = await packedAndBooked();
    const s = o.shipments[0]!;
    await step(o.number, s.parcelId, { status: "DELIVERED" }).expect(200);
    const row = await db.shipment.findUniqueOrThrow({ where: { id: s.id }, include: { events: true } });
    expect(row.status).toBe("DELIVERED");
    expect(row.codCollectedFils).toBe(row.codAmountFils);
    expect(row.events.at(-1)?.note).toMatch(/staff/i);
  });

  it("reconciles the cash couriers collect", async () => {
    const o = await packedAndBooked();
    const [a, b] = o.shipments;
    const rows = await db.shipment.findMany({ where: { id: { in: [a!.id, b!.id] } } });
    const amountOf = (id: string) => rows.find((r) => r.id === id)!.codAmountFils;

    // Cash on the road is counted as such until delivery.
    let overview = (await request(t.http).get("/admin/courier/cod").set(admin.auth).expect(200)).body;
    const mine = (ov: typeof overview) => ov.couriers.find((c: { courier: string }) => c.courier === "swift-demo");
    expect(mine(overview).onRoadFils).toBeGreaterThanOrEqual(amountOf(a!.id) + amountOf(b!.id));

    await request(t.http).post("/admin/courier/remittances").set(admin.auth).send({ shipmentIds: [a!.id], receivedFils: amountOf(a!.id) }).expect(409); // not delivered yet

    await simulate(a!.id, "DELIVERED").expect(200);
    await simulate(b!.id, "DELIVERED").expect(200);
    overview = (await request(t.http).get("/admin/courier/cod").set(admin.auth).expect(200)).body;
    const awaiting = mine(overview).awaiting as { id: string; collectedFils: number }[];
    expect(awaiting.find((x) => x.id === a!.id)?.collectedFils).toBe(amountOf(a!.id));
    expect(awaiting.find((x) => x.id === b!.id)).toBeTruthy();

    const expected = amountOf(a!.id) + amountOf(b!.id);
    // A short payment needs a reason.
    await request(t.http).post("/admin/courier/remittances").set(admin.auth).send({ shipmentIds: [a!.id, b!.id], receivedFils: expected - 500 }).expect(400);
    const paid = await request(t.http)
      .post("/admin/courier/remittances")
      .set(admin.auth)
      .send({ shipmentIds: [a!.id, b!.id], receivedFils: expected - 500, reference: "BANK-123", note: "Courier kept AED 5 for change" })
      .expect(201);
    expect(paid.body).toMatchObject({ parcels: 2, expectedFils: expected, receivedFils: expected - 500, differenceFils: -500, reference: "BANK-123" });

    // Handed over once only, and gone from the waiting list.
    await request(t.http).post("/admin/courier/remittances").set(admin.auth).send({ shipmentIds: [a!.id], receivedFils: amountOf(a!.id) }).expect(409);
    overview = (await request(t.http).get("/admin/courier/cod").set(admin.auth).expect(200)).body;
    expect((mine(overview)?.awaiting ?? []).find((x: { id: string }) => x.id === a!.id)).toBeUndefined();

    const history = await request(t.http).get("/admin/courier/remittances").set(admin.auth).expect(200);
    expect(history.body.items.map((r: { id: string }) => r.id)).toContain(paid.body.id);
    const audit = await db.auditLog.findFirst({ where: { entityId: paid.body.id, action: "courier.cash_received" } });
    expect(audit?.after).toMatchObject({ differenceFils: -500 });
  });

  it("rejects bad cash handovers", async () => {
    await request(t.http).post("/admin/courier/remittances").set(admin.auth).send({ shipmentIds: [], receivedFils: 1 }).expect(400);
    await request(t.http).post("/admin/courier/remittances").set(admin.auth).send({ shipmentIds: ["nope"], receivedFils: 1 }).expect(404);
  });
});
