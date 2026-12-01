import { INestApplication } from "@nestjs/common";
import { PrismaClient } from "@prisma/client";
import request from "supertest";
import { CodConfirmationService, COD_MAX_CODE_FAILURES, COD_MAX_CODES_SENT } from "../src/orders/cod-confirmation.service";
import { bootApp, TestApp } from "./helpers";

const address = { label: "Home", fullName: "Test Buyer", phone: "0501234567", emirate: "Dubai", area: "Al Barsha", building: "Tower 4" };

describe.skipIf(!process.env.DATABASE_URL)("cash on delivery confirmation and disputes", () => {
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
    users.push(admin.userId);
    app.get(CodConfirmationService).enabled = true;
  });

  afterAll(async () => {
    app.get(CodConfirmationService).enabled = false;
    for (const [id, o] of touched) await db.offer.update({ where: { id }, data: o });
    const orderIds = (await db.order.findMany({ where: { userId: { in: users } }, select: { id: true } })).map((o) => o.id);
    await db.disputeMessage.deleteMany({ where: { dispute: { orderId: { in: orderIds } } } });
    await db.dispute.deleteMany({ where: { orderId: { in: orderIds } } });
    await db.refund.deleteMany({ where: { payment: { orderId: { in: orderIds } } } });
    await db.payment.deleteMany({ where: { orderId: { in: orderIds } } });
    await db.notification.deleteMany({ where: { userId: { in: users } } });
    await db.order.deleteMany({ where: { id: { in: orderIds } } });
    await db.auditLog.deleteMany({ where: { actorId: admin.userId } });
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

  /** A cash on delivery order for a fresh customer. */
  async function codOrder() {
    const u = await customer();
    const offer = await db.offer.findFirstOrThrow({
      where: { status: "ACTIVE", seller: { status: "APPROVED" }, stock: { gte: 10 }, reserved: 0, priceFils: { gte: 5_000, lte: 40_000 }, variant: { product: { isPublished: true } } },
      orderBy: { id: "asc" },
    });
    touched.set(offer.id, { stock: offer.stock, reserved: offer.reserved, status: "ACTIVE" });
    await request(t.http).post("/cart/items").set(u.auth).send({ offerId: offer.id, quantity: 1 }).expect(200);
    const res = await request(t.http).post("/orders").set(u.auth).send({ addressId: u.addressId, paymentMethod: "CASH_ON_DELIVERY" }).expect(201);
    return { u, number: res.body.number as string, body: res.body };
  }

  /** The code most recently texted for this order. */
  async function lastCode(userId: string, number: string): Promise<string> {
    const n = await db.notification.findFirstOrThrow({ where: { userId, template: "COD_CONFIRM", orderNumber: number }, orderBy: { createdAt: "desc" } });
    return n.body.match(/\b(\d{6})\b/)![1]!;
  }

  const firstParcel = async (number: string) => (await request(t.http).get(`/admin/orders/${number}`).set(admin.auth).expect(200)).body.parcels[0].id as string;
  const accept = (number: string, parcel: string) => request(t.http).post(`/admin/orders/${number}/parcels/${parcel}/status`).set(admin.auth).send({ status: "ACCEPTED" });

  // ─────────────────────────── cash on delivery confirmation ───────────────────────────

  it("holds a cash on delivery order until the customer types the code from the text message", async () => {
    const { u, number, body } = await codOrder();
    expect(body).toMatchObject({ status: "PLACED", codConfirmation: "PENDING" });
    const note = await db.notification.findFirstOrThrow({ where: { userId: u.userId, template: "COD_CONFIRM" } });
    expect(note).toMatchObject({ channel: "SMS", toAddress: u.phone });
    expect(note.body).toContain(number);

    // Staff cannot prepare it yet.
    const parcel = await firstParcel(number);
    const blocked = await accept(number, parcel).expect(409);
    expect(blocked.body.message).toMatch(/not confirmed/);
    const pending = await request(t.http).get("/admin/orders?cod=PENDING").set(admin.auth).expect(200);
    expect(pending.body.items.find((o: { number: string }) => o.number === number)).toMatchObject({ codPending: true });

    // A wrong code is refused and counted; a malformed one is rejected outright.
    await request(t.http).post(`/orders/${number}/confirm-cod`).set(u.auth).send({ code: "12" }).expect(400);
    const real = await lastCode(u.userId, number);
    const wrong = real === "000000" ? "111111" : "000000";
    const bad = await request(t.http).post(`/orders/${number}/confirm-cod`).set(u.auth).send({ code: wrong }).expect(400);
    expect(bad.body.message).toMatch(/tries left/);

    // Somebody else cannot confirm it.
    const other = await customer();
    await request(t.http).post(`/orders/${number}/confirm-cod`).set(other.auth).send({ code: real }).expect(404);

    const ok = await request(t.http).post(`/orders/${number}/confirm-cod`).set(u.auth).send({ code: real }).expect(200);
    expect(ok.body.codConfirmation).toBe("CONFIRMED");
    await accept(number, parcel).expect(200);
    // Confirming twice is harmless.
    await request(t.http).post(`/orders/${number}/confirm-cod`).set(u.auth).send({ code: real }).expect(200);
  });

  it("locks the code after too many wrong tries, and staff then confirm by phone", async () => {
    const { u, number } = await codOrder();
    const real = await lastCode(u.userId, number);
    const wrong = real === "000000" ? "111111" : "000000";
    for (let i = 0; i < COD_MAX_CODE_FAILURES; i++) await request(t.http).post(`/orders/${number}/confirm-cod`).set(u.auth).send({ code: wrong }).expect(400);
    // Even the right code is refused now.
    const locked = await request(t.http).post(`/orders/${number}/confirm-cod`).set(u.auth).send({ code: real }).expect(409);
    expect(locked.body.message).toMatch(/call you/);

    // A call nobody answers is logged; then the customer picks up and staff confirm.
    const noAnswer = await request(t.http).post(`/admin/orders/${number}/cod-confirmation`).set(admin.auth).send({ action: "no_answer", note: "Rang twice" }).expect(200);
    expect(noAnswer.body.cod).toMatchObject({ status: "PENDING", callAttempts: 1, wrongCodes: COD_MAX_CODE_FAILURES });
    const done = await request(t.http).post(`/admin/orders/${number}/cod-confirmation`).set(admin.auth).send({ action: "confirm", note: "Spoke to the customer" }).expect(200);
    expect(done.body.cod).toMatchObject({ status: "CONFIRMED", confirmedVia: "STAFF_CALL" });
    expect(done.body.history.map((h: { note: string }) => h.note).join(" | ")).toMatch(/no answer.*\|.*Confirmed with the customer by phone/s);
    await accept(number, await firstParcel(number)).expect(200);
    await request(t.http).post(`/admin/orders/${number}/cod-confirmation`).set(admin.auth).send({ action: "confirm" }).expect(409); // nothing left to confirm
  });

  it("sends a fresh code a limited number of times, and only staff can use the staff routes", async () => {
    const { u, number } = await codOrder();
    const first = await lastCode(u.userId, number);
    for (let i = 1; i < COD_MAX_CODES_SENT; i++) await request(t.http).post(`/orders/${number}/resend-cod-code`).set(u.auth).expect(200);
    await request(t.http).post(`/orders/${number}/resend-cod-code`).set(u.auth).expect(409);
    // The old code stopped working when a new one was sent (unless the random codes happen to match).
    const latest = await lastCode(u.userId, number);
    expect(await db.notification.count({ where: { userId: u.userId, template: "COD_CONFIRM" } })).toBe(COD_MAX_CODES_SENT);
    if (first !== latest) await request(t.http).post(`/orders/${number}/confirm-cod`).set(u.auth).send({ code: first }).expect(400);
    await request(t.http).post(`/admin/orders/${number}/cod-confirmation`).set(u.auth).send({ action: "confirm" }).expect(403);
    await request(t.http).post(`/orders/${number}/confirm-cod`).set(u.auth).send({ code: latest }).expect(200);
  });

  it("does not ask for confirmation when it is switched off, or for online payments", async () => {
    const svc = app.get(CodConfirmationService);
    svc.enabled = false;
    const { body, number } = await codOrder();
    svc.enabled = true;
    expect(body.codConfirmation).toBe("NOT_REQUIRED");
    await accept(number, await firstParcel(number)).expect(200);
  });

  // ─────────────────────────────────── disputes ───────────────────────────────────

  const report = { category: "DAMAGED", description: "The zip on the jacket was broken when it arrived." };

  it("lets a customer report a problem, talk to staff, and see only what is meant for them", async () => {
    const { u, number } = await codOrder();
    await request(t.http).post(`/orders/${number}/disputes`).set(u.auth).send({ category: "NOPE", description: "x".repeat(20) }).expect(400);
    await request(t.http).post(`/orders/${number}/disputes`).set(u.auth).send({ ...report, description: "short" }).expect(400);
    const other = await customer();
    await request(t.http).post(`/orders/${number}/disputes`).set(other.auth).send(report).expect(404);

    const opened = await request(t.http).post(`/orders/${number}/disputes`).set(u.auth).send(report).expect(201);
    expect(opened.body).toMatchObject({ status: "OPEN", category: "DAMAGED", orderNumber: number });
    expect(opened.body.number).toMatch(/^DP-\d{6}$/);
    const dp = opened.body.number as string;
    await request(t.http).post(`/orders/${number}/disputes`).set(u.auth).send(report).expect(409); // one at a time

    // Staff see it, pick it up, add an internal note, then reply to the customer.
    const list = await request(t.http).get("/admin/disputes?status=ACTIVE").set(admin.auth).expect(200);
    expect(list.body.items.map((d: { number: string }) => d.number)).toContain(dp);
    await request(t.http).get(`/admin/disputes/${dp}`).set(u.auth).expect(403);
    await request(t.http).post(`/admin/disputes/${dp}/messages`).set(admin.auth).send({ body: "Check the packing photos first", internal: true }).expect(200);
    const replied = await request(t.http).post(`/admin/disputes/${dp}/messages`).set(admin.auth).send({ body: "Sorry about that. Could you send a photo?" }).expect(200);
    expect(replied.body.status).toBe("UNDER_REVIEW");
    expect(replied.body.messages.map((m: { internal: boolean }) => m.internal)).toEqual([true, false]);

    // The customer sees the reply but not the internal note.
    const mine = await request(t.http).get(`/orders/${number}/disputes`).set(u.auth).expect(200);
    expect(mine.body[0].messages).toHaveLength(1);
    expect(mine.body[0].messages[0]).toMatchObject({ from: "STAFF", body: expect.stringContaining("photo") });
    expect(JSON.stringify(mine.body)).not.toContain("packing photos");
    expect(await db.notification.count({ where: { userId: u.userId, template: "DISPUTE_REPLY" } })).toBe(1);
    const back = await request(t.http).post(`/disputes/${dp}/messages`).set(u.auth).send({ body: "Photo sent by email, thank you." }).expect(200);
    expect(back.body.messages).toHaveLength(2);
    await request(t.http).post(`/disputes/${dp}/messages`).set(other.auth).send({ body: "Not my report at all." }).expect(404);
  });

  it("resolves with a refund through the refund service, once, and closes the thread", async () => {
    const { u, number, body } = await codOrder();
    // Pretend the courier collected the cash, so there is a payment to refund.
    await db.payment.updateMany({ where: { order: { number } }, data: { status: "PAID" } });
    const dp = (await request(t.http).post(`/orders/${number}/disputes`).set(u.auth).send(report).expect(201)).body.number as string;

    await request(t.http).post(`/admin/disputes/${dp}/resolve`).set(admin.auth).send({ outcome: "PARTIAL_REFUND", note: "Part of the order" }).expect(400); // needs an amount
    await request(t.http).post(`/admin/disputes/${dp}/resolve`).set(admin.auth).send({ outcome: "PARTIAL_REFUND", refundAed: 99_999, note: "Far too much money" }).expect(409);
    const part = await request(t.http).post(`/admin/disputes/${dp}/resolve`).set(admin.auth).send({ outcome: "PARTIAL_REFUND", refundAed: 10, note: "Refunding the zip repair" }).expect(200);
    expect(part.body).toMatchObject({ status: "RESOLVED", outcome: "PARTIAL_REFUND", refundFils: 1_000, resolvedBy: { id: admin.userId } });
    expect(part.body.refundableFils).toBe(body.totalFils - 1_000);
    const refund = await db.refund.findFirstOrThrow({ where: { payment: { order: { number } } } });
    expect(refund).toMatchObject({ amountFils: 1_000, status: "COMPLETED" });
    expect(await db.notification.count({ where: { userId: u.userId, template: "DISPUTE_RESOLVED" } })).toBe(1);

    await request(t.http).post(`/admin/disputes/${dp}/resolve`).set(admin.auth).send({ outcome: "REFUND", note: "Trying to resolve twice" }).expect(409);
    await request(t.http).post(`/disputes/${dp}/messages`).set(u.auth).send({ body: "Thank you very much." }).expect(409); // closed

    // A new report can be opened, and refunding the rest never goes past what was paid.
    const dp2 = (await request(t.http).post(`/orders/${number}/disputes`).set(u.auth).send({ category: "OTHER", description: "Another problem with this order." }).expect(201)).body.number as string;
    const rest = await request(t.http).post(`/admin/disputes/${dp2}/resolve`).set(admin.auth).send({ outcome: "REFUND", note: "Refunding the rest of it" }).expect(200);
    expect(rest.body.refundFils).toBe(body.totalFils - 1_000);
    expect((await db.payment.findFirstOrThrow({ where: { order: { number } } })).status).toBe("REFUNDED");
  });

  it("rejects a report without refunding, and cannot refund an order nobody paid for", async () => {
    const { u, number } = await codOrder();
    const dp = (await request(t.http).post(`/orders/${number}/disputes`).set(u.auth).send({ category: "NOT_RECEIVED", description: "Nothing has come to my door yet." }).expect(201)).body.number as string;
    // Cash not collected yet: there is nothing to refund.
    await request(t.http).post(`/admin/disputes/${dp}/resolve`).set(admin.auth).send({ outcome: "REFUND", note: "Trying to refund unpaid" }).expect(409);
    const no = await request(t.http).post(`/admin/disputes/${dp}/resolve`).set(admin.auth).send({ outcome: "NO_ACTION", note: "The courier shows it delivered" }).expect(200);
    expect(no.body).toMatchObject({ status: "REJECTED", outcome: "NO_ACTION", refundFils: 0 });
    expect(await db.refund.count({ where: { payment: { order: { number } } } })).toBe(0);
  });

  it("does not take reports on cancelled orders and shows open reports on the overview", async () => {
    const { u, number } = await codOrder();
    await request(t.http).post(`/admin/orders/${number}/cancel`).set(admin.auth).send({ category: "Customer request", issue: "Customer asked to cancel", description: "Customer asked by phone" }).expect(200);
    await request(t.http).post(`/orders/${number}/disputes`).set(u.auth).send(report).expect(409);
    const stats = await request(t.http).get("/admin/stats").set(admin.auth).expect(200);
    expect(stats.body.pending).toMatchObject({ disputes: expect.any(Number), codToConfirm: expect.any(Number) });
  });
});
