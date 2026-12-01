import { INestApplication } from "@nestjs/common";
import { PrismaClient } from "@prisma/client";
import request from "supertest";
import { NotificationsService } from "../src/notifications/notifications.service";
import { EmailSender, WhatsappSender } from "../src/notifications/senders";
import { bootApp, TestApp } from "./helpers";

class CapturingEmail extends EmailSender {
  sent: { to: string; subject: string; text: string }[] = [];
  async send(m: { to: string; subject: string; text: string }) {
    this.sent.push(m);
  }
}
class CapturingWhatsapp extends WhatsappSender {
  sent: { phone: string; text: string }[] = [];
  async send(phone: string, text: string) {
    this.sent.push({ phone, text });
  }
}

const address = { label: "Home", fullName: "Message Test Buyer", phone: "0501234567", emirate: "Dubai", area: "Al Barsha", building: "Tower 4" };
const IBAN = "AE070331234567890123456";

describe.skipIf(!process.env.DATABASE_URL)("notifications", () => {
  const email = new CapturingEmail();
  const whatsapp = new CapturingWhatsapp();
  let t: TestApp;
  let app: INestApplication;
  let admin: Awaited<ReturnType<TestApp["signInAdmin"]>>;
  let owner: Awaited<ReturnType<TestApp["signIn"]>>;
  let manager: Awaited<ReturnType<TestApp["signIn"]>>;
  let staff: Awaited<ReturnType<TestApp["signIn"]>>;
  let sellerId: string;
  let offerId: string;
  const db = new PrismaClient();
  const users: string[] = [];

  beforeAll(async () => {
    t = await bootApp((b) => b.overrideProvider(EmailSender).useValue(email).overrideProvider(WhatsappSender).useValue(whatsapp));
    app = t.app;
    admin = await t.signInAdmin();
    owner = await t.signIn();
    manager = await t.signIn();
    staff = await t.signIn();
    users.push(owner.userId, manager.userId, staff.userId);
    const variant = await db.variant.findFirstOrThrow({ where: { product: { isPublished: true } }, orderBy: { id: "asc" } });
    const seller = await db.seller.create({
      data: {
        slug: `msg-test-${Date.now()}`,
        businessName: "Message Test Seller",
        status: "APPROVED",
        tradeLicenceNo: "TL-1",
        iban: IBAN,
        staff: { create: [{ userId: owner.userId, role: "OWNER" }, { userId: manager.userId, role: "MANAGER" }, { userId: staff.userId, role: "STAFF" }] },
      },
    });
    sellerId = seller.id;
    offerId = (await db.offer.create({ data: { variantId: variant.id, sellerId, priceFils: 4000, stock: 80, status: "ACTIVE" } })).id;
  });

  afterAll(async () => {
    const orderIds = (await db.order.findMany({ where: { userId: { in: users } }, select: { id: true } })).map((o) => o.id);
    await db.refund.deleteMany({ where: { payment: { orderId: { in: orderIds } } } });
    await db.return.deleteMany({ where: { userId: { in: users } } });
    await db.payment.deleteMany({ where: { orderId: { in: orderIds } } });
    await db.order.deleteMany({ where: { id: { in: orderIds } } });
    // Never run these without an id: an undefined filter would match every row.
    if (sellerId) {
      await db.payout.deleteMany({ where: { sellerId } });
      await db.offer.deleteMany({ where: { sellerId } });
      await db.seller.delete({ where: { id: sellerId } });
    }
    await db.auditLog.deleteMany({ where: { actorId: admin.userId } });
    await db.user.deleteMany({ where: { id: { in: [...users, admin.userId] } } }); // takes their messages too
    await app.close();
    await db.$disconnect();
  });

  type Buyer = Awaited<ReturnType<TestApp["signIn"]>> & { email?: string };
  const adminGet = async (query: Record<string, string>) => (await request(t.http).get("/admin/notifications").query(query).set(admin.auth).expect(200)).body;
  /** Sends everything waiting, including anything left over from other tests. */
  const flush = async () => {
    for (let i = 0; i < 10; i++) {
      const r = (await request(t.http).post("/admin/notifications/dispatch").set(admin.auth).expect(200)).body;
      if (r.sent + r.failed + r.retrying === 0) return;
    }
  };
  type Msg = {
    id: string; channel: string; to: string; template: string; subject: string | null; body: string; status: string; attempts: number; lastError: string | null; orderNumber: string | null;
  };
  /** Messages matching some text (an order number or template name), optionally only those sent to one address. */
  const msgs = async (q: string, to?: string) => ((await adminGet({ q, limit: "100" })).items as Msg[]).filter((m) => !to || m.to === to);

  async function buyer(opts: { email?: string; whatsapp?: boolean } = {}): Promise<Buyer> {
    const u = await t.signIn();
    users.push(u.userId);
    if (opts.email || opts.whatsapp) {
      await request(t.http).patch("/me").set(u.auth).send({ ...(opts.email ? { email: opts.email } : {}), ...(opts.whatsapp ? { notifications: { whatsapp: true } } : {}) }).expect(200);
    }
    return Object.assign(u, { email: opts.email });
  }

  async function placeOrder(u: Buyer, quantity = 1) {
    const addr = await request(t.http).post("/addresses").set(u.auth).send(address).expect(201);
    await request(t.http).post("/cart/items").set(u.auth).send({ offerId, quantity }).expect(200);
    const placed = await request(t.http).post("/orders").set(u.auth).send({ addressId: addr.body.id, paymentMethod: "CASH_ON_DELIVERY" }).expect(201);
    const number = placed.body.number as string;
    const detail = (await request(t.http).get(`/admin/orders/${number}`).set(admin.auth).expect(200)).body;
    return { number, parcelId: detail.parcels[0].id as string };
  }
  const step = (number: string, parcelId: string, body: object) => request(t.http).post(`/admin/orders/${number}/parcels/${parcelId}/status`).set(admin.auth).send(body).expect(200);

  it("keeps each customer's channel choices", async () => {
    const u = await t.signIn();
    users.push(u.userId);
    expect((await request(t.http).get("/me").set(u.auth).expect(200)).body.notifications).toEqual({ sms: true, email: true, whatsapp: false });
    const res = await request(t.http).patch("/me").set(u.auth).send({ notifications: { whatsapp: true, email: false } }).expect(200);
    expect(res.body.notifications).toEqual({ sms: true, email: false, whatsapp: true });
    await request(t.http).patch("/me").set(u.auth).send({ notifications: {} }).expect(400);
    await request(t.http).patch("/me").set(u.auth).send({ notifications: { sms: "yes" } }).expect(400);
    await request(t.http).patch("/me").set(u.auth).send({}).expect(400);
  });

  it("is for staff only", async () => {
    await request(t.http).get("/admin/notifications").expect(401);
    await request(t.http).get("/admin/notifications").set(owner.auth).expect(403);
    await request(t.http).post("/admin/notifications/dispatch").set(owner.auth).expect(403);
    await request(t.http).post("/admin/notifications/x/retry").set(owner.auth).expect(403);
    await request(t.http).post("/admin/notifications/nope/retry").set(admin.auth).expect(404);
    await request(t.http).get("/admin/notifications").query({ channel: "FAX" }).set(admin.auth).expect(400);
  });

  it("tells the customer, and the seller's owner and manager, when an order is placed", async () => {
    const u = await buyer({ email: `msg-${Date.now()}@example.com`, whatsapp: true });
    const o = await placeOrder(u, 2);

    // Written with the order, not yet sent.
    const mine = await msgs(o.number);
    expect(mine.filter((m) => m.template === "ORDER_PLACED").map((m) => m.channel).sort()).toEqual(["EMAIL", "SMS", "WHATSAPP"]);
    expect(mine.every((m) => m.status === "QUEUED")).toBe(true);

    // Sellers: owner and manager, never plain staff.
    const sellerMsgs = (await msgs(o.number)).filter((m) => m.template === "SELLER_NEW_ORDER").map((m) => m.to).sort();
    expect(sellerMsgs).toEqual([owner.phone, manager.phone].sort());

    await flush();
    expect((await msgs(o.number)).every((m) => m.status === "SENT")).toBe(true);
    const sms = t.sms.sent.find((x) => x.phone === u.phone && x.message.includes(o.number))!;
    expect(sms.message).toContain("is confirmed");
    expect(sms.message).toContain("AED 105"); // 2 x AED 40, AED 15 delivery, AED 10 cash on delivery fee
    expect(sms.message).toContain(`/order/${o.number}`);
    expect(email.sent.find((x) => x.to === u.email && x.subject.includes(o.number))!.subject).toBe(`Your Athleap order ${o.number} is confirmed`);
    expect(whatsapp.sent.some((x) => x.phone === u.phone && x.text.includes(o.number))).toBe(true);
    expect(t.sms.sent.some((x) => x.phone === owner.phone && x.message.includes("new order") && x.message.includes(o.number))).toBe(true);
    expect(t.sms.sent.some((x) => x.phone === staff.phone && x.message.includes(o.number))).toBe(false);
  });

  it("follows an order to the door", async () => {
    const u = await buyer();
    const o = await placeOrder(u);
    await step(o.number, o.parcelId, { status: "ACCEPTED" });
    await step(o.number, o.parcelId, { status: "PACKED" });
    // Accepting and packing are internal: nothing goes to the customer yet.
    expect((await msgs(o.number, u.phone)).map((m) => m.template)).toEqual(["ORDER_PLACED"]);

    await step(o.number, o.parcelId, { status: "SHIPPED", carrier: "Aramex", trackingNumber: "TRK123" });
    await step(o.number, o.parcelId, { status: "DELIVERED" });
    await flush();
    const mine = t.sms.sent.filter((x) => x.phone === u.phone && x.message.includes(o.number)).map((x) => x.message);
    expect(mine).toHaveLength(3);
    expect(mine.find((m) => m.includes("on their way"))).toContain("with Aramex (tracking TRK123)");
    expect(mine.find((m) => m.includes("were delivered"))).toContain("14 days");
  });

  it("says why an order was cancelled, and by whom", async () => {
    const byStaff = await buyer();
    const a = await placeOrder(byStaff);
    await request(t.http).post(`/admin/orders/${a.number}/cancel`).set(admin.auth).send({ category: "Stock and fulfilment", issue: "Out of stock", description: "Out of stock at the warehouse." }).expect(200);
    const mine = await msgs(a.number, byStaff.phone);
    expect(mine.find((m) => m.template === "ORDER_CANCELLED")!.body).toContain("Athleap had to cancel it. Out of stock at the warehouse.");

    const byCustomer = await buyer();
    const b = await placeOrder(byCustomer);
    await request(t.http).post(`/orders/${b.number}/cancel`).set(byCustomer.auth).send({ category: "Changed my mind", issue: "No longer need it", description: "Not needed any more" }).expect(200);
    await request(t.http).post(`/admin/orders/${b.number}/cancellation`).set(admin.auth).send({ decision: "approve" }).expect(200);
    expect((await msgs(b.number, byCustomer.phone)).find((m) => m.template === "ORDER_CANCELLED")!.body).toContain("As you asked");
  });

  it("keeps the customer posted on a return and its refund", async () => {
    const u = await buyer();
    const o = await placeOrder(u, 2);
    await step(o.number, o.parcelId, { status: "ACCEPTED" });
    await step(o.number, o.parcelId, { status: "PACKED" });
    await step(o.number, o.parcelId, { status: "SHIPPED", carrier: "Aramex" });
    await step(o.number, o.parcelId, { status: "DELIVERED" });

    const ask = await request(t.http).post("/returns").set(u.auth).send({ orderNumber: o.number, reason: "SIZE_FIT", items: [{ offerId, quantity: 1 }] }).expect(201);
    const post = (id: string, path: string, body: object = {}) => request(t.http).post(`/admin/returns/${id}/${path}`).set(admin.auth).send(body).expect(200);
    await post(ask.body.id, "decision", { decision: "APPROVE", note: "Pickup tomorrow." });
    await post(ask.body.id, "picked-up");
    const ret = (await request(t.http).get(`/admin/returns/${ask.body.id}`).set(admin.auth).expect(200)).body;
    await post(ask.body.id, "receive", { items: ret.items.map((i: { id: string; quantity: number }) => ({ returnItemId: i.id, acceptedQuantity: i.quantity, restock: true })) });
    await post(ask.body.id, "refund");

    const bodies = Object.fromEntries((await msgs(o.number, u.phone)).map((m) => [m.template, m.body]));
    expect(Object.keys(bodies).sort()).toEqual(["ORDER_DELIVERED", "ORDER_PLACED", "ORDER_SHIPPED", "RETURN_APPROVED", "RETURN_REFUNDED", "RETURN_REQUESTED"]);
    expect(bodies.RETURN_APPROVED).toContain("Pickup tomorrow.");
    expect(bodies.RETURN_REFUNDED).toContain("AED 40"); // one item
    expect(bodies.RETURN_REFUNDED).toContain("bank transfer"); // cash on delivery orders are refunded by transfer

    // A rejected request carries the reason.
    const second = await request(t.http).post("/returns").set(u.auth).send({ orderNumber: o.number, reason: "CHANGED_MIND", items: [{ offerId, quantity: 1 }] }).expect(201);
    await post(second.body.id, "decision", { decision: "REJECT", note: "Worn items cannot be returned." });
    const rejected = (await msgs(o.number, u.phone)).find((m) => m.template === "RETURN_REJECTED")!;
    expect(rejected.body).toContain("could not accept");
    expect(rejected.body).toContain("Reason: Worn items cannot be returned.");
  });

  it("sends nothing on a channel the customer switched off", async () => {
    const u = await t.signIn();
    users.push(u.userId);
    await request(t.http).patch("/me").set(u.auth).send({ notifications: { sms: false, email: false, whatsapp: false } }).expect(200);
    const o = await placeOrder(u);
    expect(await msgs(o.number, u.phone)).toEqual([]);

    // Email is used only once the customer has given an address.
    const v = await t.signIn();
    users.push(v.userId);
    const p = await placeOrder(v);
    expect((await msgs(p.number, v.phone)).map((m) => m.channel)).toEqual(["SMS"]);
  });

  it("never queues the same event twice for the same person", async () => {
    const u = await buyer();
    const svc = app.get(NotificationsService);
    const send = () => db.$transaction((tx) => svc.toUser(tx, u.userId, { name: "RETURN_REQUESTED", orderNumber: "LM-DEDUPE" }, `dedupe-test:${u.userId}`));
    await send();
    await send();
    expect(await msgs("LM-DEDUPE", u.phone)).toHaveLength(1);
  });

  it("retries a failing send with a growing delay, gives up, and can be retried by staff", async () => {
    const u = await buyer();
    t.sms.failWith = "provider down";
    try {
      const o = await placeOrder(u);
      const id = (await msgs(o.number, u.phone))[0]!.id;
      const state = async () => (await msgs(o.number, u.phone)).find((m) => m.id === id)!;

      await flush();
      expect(await state()).toMatchObject({ status: "QUEUED", attempts: 1, lastError: "provider down" });
      // It waits before the next try, so sweeping again does nothing.
      await request(t.http).post("/admin/notifications/dispatch").set(admin.auth).expect(200);
      expect((await state()).attempts).toBe(1);

      // Time passes (here: we move the clock for that message); four more tries, then it gives up.
      for (let attempt = 2; attempt <= 5; attempt++) {
        await db.notification.update({ where: { id }, data: { nextAttemptAt: new Date(Date.now() - 1000) } });
        await flush();
        expect((await state()).attempts).toBe(attempt);
      }
      expect(await state()).toMatchObject({ status: "FAILED", lastError: "provider down" });
      expect((await adminGet({ status: "FAILED", q: o.number })).total).toBe(1);

      // Staff fix the provider and put it back.
      t.sms.failWith = null;
      await request(t.http).post(`/admin/notifications/${id}/retry`).set(admin.auth).expect(200);
      await request(t.http).post(`/admin/notifications/${id}/retry`).set(admin.auth).expect(409); // no longer failed
      await flush();
      expect(await state()).toMatchObject({ status: "SENT", lastError: null });
      expect(t.sms.sent.some((x) => x.phone === u.phone && x.message.includes(o.number))).toBe(true);
    } finally {
      t.sms.failWith = null;
    }
  });

  it("tells the seller when they have been paid", async () => {
    const u = await buyer();
    const o = await placeOrder(u, 2);
    for (const body of [{ status: "ACCEPTED" }, { status: "PACKED" }, { status: "SHIPPED", carrier: "Aramex" }, { status: "DELIVERED" }]) await step(o.number, o.parcelId, body);

    const made = (await request(t.http).post("/admin/payouts/generate").set(admin.auth).send({ sellerId }).expect(200)).body.created[0];
    await request(t.http).post(`/admin/payouts/${made.id}/approve`).set(admin.auth).expect(200);
    expect(await msgs("PAYOUT_PAID", owner.phone)).toEqual([]); // not until it is paid
    await request(t.http).post(`/admin/payouts/${made.id}/paid`).set(admin.auth).send({ reference: "TRF-7" }).expect(200);

    const got = await msgs("PAYOUT_PAID", owner.phone);
    expect(got).toHaveLength(1);
    expect(got[0]!.body).toContain("ref TRF-7");
    expect(got[0]!.body).toContain(`AED ${(made.netFils / 100).toLocaleString("en-US", { maximumFractionDigits: 2 })}`);
    expect(await msgs("PAYOUT_PAID", manager.phone)).toHaveLength(1);
    expect(await msgs("PAYOUT_PAID", staff.phone)).toEqual([]);
  });

  it("lets staff filter the message log", async () => {
    const u = await buyer({ email: `log-${Date.now()}@example.com` });
    const o = await placeOrder(u);
    const all = await msgs(o.number);
    expect(all.length).toBeGreaterThanOrEqual(3); // customer sms + email, seller sms
    const emails = await adminGet({ q: o.number, channel: "EMAIL" });
    expect(emails.items.every((m: { channel: string }) => m.channel === "EMAIL")).toBe(true);
    expect(emails.items[0].subject).toContain(o.number);
    expect((await adminGet({ q: o.number, status: "SENT" })).total).toBe(0); // nothing sent yet
    expect(Object.keys((await adminGet({ q: o.number })).counts)).toContain("QUEUED");
  });
});
