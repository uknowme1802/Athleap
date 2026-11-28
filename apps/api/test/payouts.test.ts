import { INestApplication } from "@nestjs/common";
import { PrismaClient } from "@prisma/client";
import request from "supertest";
import { bootApp, TestApp } from "./helpers";

const address = {
  label: "Home",
  fullName: "Payout Test Buyer",
  phone: "0501234567",
  emirate: "Dubai",
  area: "Al Barsha",
  building: "Tower 4",
};
const IBAN = "AE070331234567890123456";

describe.skipIf(!process.env.DATABASE_URL)("seller payouts", () => {
  let t: TestApp;
  let app: INestApplication;
  let admin: Awaited<ReturnType<TestApp["signInAdmin"]>>;
  let owner: Awaited<ReturnType<TestApp["signIn"]>>;
  let manager: Awaited<ReturnType<TestApp["signIn"]>>;
  let sellerId: string;
  let cheap: { id: string; priceFils: number };
  let dear: { id: string; priceFils: number };
  const db = new PrismaClient();
  const users: string[] = [];
  const COMMISSION_BPS = 1000;

  beforeAll(async () => {
    t = await bootApp();
    app = t.app;
    admin = await t.signInAdmin();
    owner = await t.signIn();
    manager = await t.signIn();
    users.push(owner.userId, manager.userId);

    const seller = await db.seller.create({
      data: {
        slug: `payout-test-${Date.now()}`,
        businessName: "=Payout Test Co",
        bankName: "Test Bank",
        iban: IBAN,
        tradeLicenceNo: "TL-1",
        commissionBps: COMMISSION_BPS,
        status: "APPROVED",
        staff: { create: [{ userId: owner.userId, role: "OWNER" }, { userId: manager.userId, role: "MANAGER" }] },
      },
    });
    sellerId = seller.id;
    const variants = await db.variant.findMany({ where: { product: { isPublished: true } }, orderBy: { id: "asc" }, take: 2 });
    const mk = async (variantId: string, priceFils: number) =>
      db.offer.create({ data: { variantId, sellerId, priceFils, stock: 50, status: "ACTIVE" }, select: { id: true, priceFils: true } });
    cheap = await mk(variants[0]!.id, 10_000);
    dear = await mk(variants[1]!.id, 30_000);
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
    await db.user.deleteMany({ where: { id: { in: [...users, admin.userId] } } });
    await app.close();
    await db.$disconnect();
  });

  /** A cash on delivery order for this seller, taken to delivered. */
  async function deliveredOrder(offer: { id: string }, quantity: number) {
    const u = await t.signIn();
    users.push(u.userId);
    const addr = await request(t.http).post("/addresses").set(u.auth).send(address).expect(201);
    await request(t.http).post("/cart/items").set(u.auth).send({ offerId: offer.id, quantity }).expect(200);
    const placed = await request(t.http).post("/orders").set(u.auth).send({ addressId: addr.body.id, paymentMethod: "CASH_ON_DELIVERY" }).expect(201);
    const number = placed.body.number as string;
    const detail = (await request(t.http).get(`/admin/orders/${number}`).set(admin.auth).expect(200)).body;
    const parcel = detail.parcels[0] as { id: string };
    const step = (body: object) => request(t.http).post(`/admin/orders/${number}/parcels/${parcel.id}/status`).set(admin.auth).send(body).expect(200);
    await step({ status: "ACCEPTED" });
    await step({ status: "PACKED" });
    await step({ status: "SHIPPED", carrier: "Aramex" });
    await step({ status: "DELIVERED" });
    return { user: u, number, offerId: offer.id };
  }

  /** Returns one unit and takes the return all the way to a recorded refund. */
  async function refundOne(o: { user: { auth: { Authorization: string } }; number: string; offerId: string }) {
    const res = await request(t.http)
      .post("/returns")
      .set(o.user.auth)
      .send({ orderNumber: o.number, reason: "SIZE_FIT", items: [{ offerId: o.offerId, quantity: 1 }] })
      .expect(201);
    const id = res.body.id as string;
    const post = (path: string, body: object = {}) => request(t.http).post(`/admin/returns/${id}/${path}`).set(admin.auth).send(body).expect(200);
    await post("decision", { decision: "APPROVE" });
    await post("picked-up");
    const detail = (await request(t.http).get(`/admin/returns/${id}`).set(admin.auth).expect(200)).body;
    await post("receive", { items: detail.items.map((i: { id: string; quantity: number }) => ({ returnItemId: i.id, acceptedQuantity: i.quantity, restock: true })) });
    await post("refund");
    return id;
  }

  const commissionOf = (price: number) => Math.round((price * COMMISSION_BPS) / 10_000);
  const generate = (body: object = {}) => request(t.http).post("/admin/payouts/generate").set(admin.auth).send({ sellerId, ...body });
  const payout = async (id: string) => (await request(t.http).get(`/admin/payouts/${id}`).set(admin.auth).expect(200)).body;

  it("is for staff and store owners only", async () => {
    await request(t.http).get("/admin/payouts").expect(401);
    await request(t.http).get("/admin/payouts").set(owner.auth).expect(403);
    await request(t.http).post("/admin/payouts/generate").set(owner.auth).send({}).expect(403);
    await request(t.http).get("/admin/payouts/export").set(owner.auth).expect(403);
    await request(t.http).get("/seller/payouts").expect(401);
    const nobody = await t.signIn();
    users.push(nobody.userId);
    await request(t.http).get("/seller/payouts").set(nobody.auth).expect(403); // no store
    await request(t.http).get("/seller/payouts").set(manager.auth).expect(403); // not the owner
    await request(t.http).get("/seller/payouts").set(owner.auth).expect(200);
  });

  it("totals delivered sales, commission and refunds into a statement and rolls over negative balances", async () => {
    const before = await request(t.http).get("/seller/payouts").set(owner.auth).expect(200);
    expect(before.body.upcoming.netFils).toBe(0);

    // Order A (3 cheap items) and order B (1 dear item), then one cheap item comes back from A.
    const a = await deliveredOrder(cheap, 3);
    const b = await deliveredOrder(dear, 1);
    const refundReturn = await refundOne(a);

    const open = await request(t.http).get("/seller/payouts").set(owner.auth).expect(200);
    const gross = 3 * cheap.priceFils + dear.priceFils;
    const commission = commissionOf(3 * cheap.priceFils) + commissionOf(dear.priceFils);
    const refund = cheap.priceFils;
    const back = Math.round((refund * commissionOf(3 * cheap.priceFils)) / (3 * cheap.priceFils));
    const net = gross - commission - refund + back;
    expect(open.body.upcoming).toMatchObject({ grossFils: gross, commissionFils: commission, refundsFils: refund, commissionBackFils: back, netFils: net, parcelCount: 2 });

    const res = await generate().expect(200);
    expect(res.body.created).toHaveLength(1);
    const made = res.body.created[0];
    expect(made).toMatchObject({ status: "DRAFT", grossFils: gross, commissionFils: commission, refundsFils: refund, commissionBackFils: back, netFils: net, parcelCount: 2, returnCount: 1 });
    expect(made.seller.iban).toContain("•"); // masked in the list, full only in the bank file

    // The statement lists what is in it.
    const detail = await payout(made.id);
    expect(detail.sales.map((s: { orderNumber: string }) => s.orderNumber).sort()).toEqual([a.number, b.number].sort());
    expect(detail.refunds).toEqual([expect.objectContaining({ returnId: refundReturn, orderNumber: a.number, refundedFils: refund, commissionBackFils: back })]);

    // Nothing is counted twice: a second run finds nothing new.
    expect((await generate().expect(200)).body.created).toHaveLength(0);
    expect((await request(t.http).get("/seller/payouts").set(owner.auth).expect(200)).body.upcoming.netFils).toBe(0);

    // A refund that arrives after settlement waits for the next sale: net is negative, so no statement yet.
    const c = await deliveredOrder(cheap, 1);
    expect((await generate().expect(200)).body.created).toHaveLength(1); // c is settled on its own
    const d = await deliveredOrder(cheap, 1);
    const generated = (await generate().expect(200)).body.created[0];
    expect(generated.netFils).toBe(cheap.priceFils - commissionOf(cheap.priceFils));
    await refundOne(c); // c's money already went out; now it is owed back
    const stuck = await generate().expect(200);
    expect(stuck.body.created).toHaveLength(0);
    expect((await request(t.http).get("/seller/payouts").set(owner.auth).expect(200)).body.upcoming.netFils).toBeLessThan(0);
    const e = await deliveredOrder(dear, 1);
    const rolled = (await generate().expect(200)).body.created[0];
    expect(rolled).toMatchObject({
      refundsFils: cheap.priceFils,
      parcelCount: 1,
      returnCount: 1,
      netFils: dear.priceFils - commissionOf(dear.priceFils) - cheap.priceFils + commissionOf(cheap.priceFils),
    });
    expect([d.number, e.number]).toBeDefined();
  });

  it("will not generate a statement for a period in the future", async () => {
    await generate({ periodEnd: new Date(Date.now() + 3 * 86_400_000).toISOString() }).expect(400);
  });

  it("moves a statement through approve and paid, and exports it for the bank", async () => {
    const o = await deliveredOrder(dear, 2);
    const made = (await generate().expect(200)).body.created[0];
    expect(made.netFils).toBe(2 * dear.priceFils - commissionOf(2 * dear.priceFils));

    // Sellers do not see drafts.
    await request(t.http).get(`/seller/payouts/${made.id}`).set(owner.auth).expect(404);

    await request(t.http).post(`/admin/payouts/${made.id}/paid`).set(admin.auth).send({}).expect(409); // approve first
    await db.seller.update({ where: { id: sellerId }, data: { iban: null } });
    await request(t.http).post(`/admin/payouts/${made.id}/approve`).set(admin.auth).expect(409); // no bank details
    await db.seller.update({ where: { id: sellerId }, data: { iban: IBAN } });
    await request(t.http).post(`/admin/payouts/${made.id}/approve`).set(admin.auth).expect(200);
    await request(t.http).post(`/admin/payouts/${made.id}/approve`).set(admin.auth).expect(409);
    await request(t.http).post(`/admin/payouts/${made.id}/discard`).set(admin.auth).expect(409); // too late to throw away

    // The seller can now see the statement with its lines.
    const mine = await request(t.http).get(`/seller/payouts/${made.id}`).set(owner.auth).expect(200);
    expect(mine.body).toMatchObject({ status: "APPROVED", netFils: made.netFils });
    expect(mine.body.sales.map((s: { orderNumber: string }) => s.orderNumber)).toEqual([o.number]);
    await request(t.http).get(`/seller/payouts/${made.id}`).set(manager.auth).expect(403);

    // Bank file: full IBAN, AED amount, and spreadsheet formulas in names neutralised.
    const file = await request(t.http).get("/admin/payouts/export").set(admin.auth).expect(200);
    expect(file.headers["content-type"]).toContain("text/csv");
    expect(file.headers["content-disposition"]).toContain("athleap-payouts.csv");
    const rows = file.text.trim().split("\r\n");
    expect(rows[0]).toBe("payout_id,seller,bank,iban,amount_aed,currency,period_end,reference");
    const row = rows.find((r) => r.startsWith(made.id))!;
    expect(row).toContain(`'=Payout Test Co,Test Bank,${IBAN},${(made.netFils / 100).toFixed(2)},AED,`);

    await request(t.http).post(`/admin/payouts/${made.id}/paid`).set(admin.auth).send({ reference: "TRF-1001" }).expect(200);
    await request(t.http).post(`/admin/payouts/${made.id}/paid`).set(admin.auth).send({}).expect(409);
    const paid = await payout(made.id);
    expect(paid).toMatchObject({ status: "PAID", reference: "TRF-1001" });
    expect(paid.paidAt).toBeTruthy();
    expect((await request(t.http).get("/admin/payouts/export").query({ status: "APPROVED" }).set(admin.auth).expect(200)).text).not.toContain(made.id);
    expect((await request(t.http).get("/admin/payouts/export").query({ status: "PAID" }).set(admin.auth).expect(200)).text).toContain("TRF-1001");

    const list = await request(t.http).get("/admin/payouts").query({ sellerId, status: "PAID" }).set(admin.auth).expect(200);
    expect(list.body.items.map((p: { id: string }) => p.id)).toContain(made.id);
    expect(list.body.totals.PAID.count).toBeGreaterThanOrEqual(1);
  });

  it("lets a draft be thrown away, releasing its parcels for the next statement", async () => {
    await deliveredOrder(cheap, 1);
    const made = (await generate().expect(200)).body.created[0];
    expect((await request(t.http).get("/seller/payouts").set(owner.auth).expect(200)).body.upcoming.parcelCount).toBe(0);
    await request(t.http).post(`/admin/payouts/${made.id}/discard`).set(admin.auth).expect(200);
    await request(t.http).get(`/admin/payouts/${made.id}`).set(admin.auth).expect(404);
    expect((await request(t.http).get("/seller/payouts").set(owner.auth).expect(200)).body.upcoming.parcelCount).toBe(1);
    const again = (await generate().expect(200)).body.created[0];
    expect(again.netFils).toBe(made.netFils);
  });
});
