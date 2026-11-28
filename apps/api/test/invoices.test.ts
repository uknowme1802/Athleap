import { INestApplication } from "@nestjs/common";
import { PrismaClient } from "@prisma/client";
import { vatIncluded } from "@looma/shared";
import request from "supertest";
import { bootApp, TestApp } from "./helpers";

const address = {
  label: "Home",
  fullName: "Invoice Test Buyer",
  phone: "0501234567",
  emirate: "Dubai",
  area: "Al Barsha",
  building: "Tower 4",
  flat: "12",
};
const PLATFORM_TRN = "100000000000003";

describe.skipIf(!process.env.DATABASE_URL)("tax invoices and credit notes", () => {
  let t: TestApp;
  let app: INestApplication;
  let admin: Awaited<ReturnType<TestApp["signInAdmin"]>>;
  const db = new PrismaClient();
  const users: string[] = [];
  const sellerIds: string[] = [];
  let registered: { id: string; priceFils: number };
  let unregistered: { id: string; priceFils: number };

  beforeAll(async () => {
    t = await bootApp();
    app = t.app;
    admin = await t.signInAdmin();
    const stamp = Date.now();
    const variants = await db.variant.findMany({ where: { product: { isPublished: true } }, orderBy: { id: "asc" }, take: 2 });
    const mk = async (variantId: string, slug: string, fields: { businessName: string; vatNumber: string | null; address: string | null }, priceFils: number) => {
      const seller = await db.seller.create({ data: { slug: `${slug}-${stamp}`, status: "APPROVED", tradeLicenceNo: "TL-1", ...fields } });
      sellerIds.push(seller.id);
      const offer = await db.offer.create({ data: { variantId, sellerId: seller.id, priceFils, stock: 50, status: "ACTIVE" } });
      return { id: offer.id, priceFils };
    };
    registered = await mk(variants[0]!.id, "inv-vat", { businessName: "Invoice Test Trading LLC", vatNumber: "100123456700003", address: "Shop 5, Al Quoz, Dubai" }, 4000);
    unregistered = await mk(variants[1]!.id, "inv-novat", { businessName: "Small Seller", vatNumber: null, address: null }, 3000);
  });

  afterAll(async () => {
    const orderIds = (await db.order.findMany({ where: { userId: { in: users } }, select: { id: true } })).map((o) => o.id);
    await db.refund.deleteMany({ where: { payment: { orderId: { in: orderIds } } } });
    await db.return.deleteMany({ where: { userId: { in: users } } });
    await db.payment.deleteMany({ where: { orderId: { in: orderIds } } });
    await db.order.deleteMany({ where: { id: { in: orderIds } } }); // takes the invoices with it
    // Never run these without ids: an undefined filter would match every row.
    if (sellerIds.length) {
      await db.offer.deleteMany({ where: { sellerId: { in: sellerIds } } });
      await db.seller.deleteMany({ where: { id: { in: sellerIds } } });
    }
    await db.auditLog.deleteMany({ where: { actorId: admin.userId } });
    await db.user.deleteMany({ where: { id: { in: [...users, admin.userId] } } });
    await app.close();
    await db.$disconnect();
  });

  /** A cash on delivery order with 2 of the registered seller's item and 1 of the other's. Nothing shipped yet. */
  async function placeOrder() {
    const u = await t.signIn();
    users.push(u.userId);
    const addr = await request(t.http).post("/addresses").set(u.auth).send(address).expect(201);
    await request(t.http).post("/cart/items").set(u.auth).send({ offerId: registered.id, quantity: 2 }).expect(200);
    await request(t.http).post("/cart/items").set(u.auth).send({ offerId: unregistered.id, quantity: 1 }).expect(200);
    const placed = await request(t.http).post("/orders").set(u.auth).send({ addressId: addr.body.id, paymentMethod: "CASH_ON_DELIVERY" }).expect(201);
    const number = placed.body.number as string;
    const detail = (await request(t.http).get(`/admin/orders/${number}`).set(admin.auth).expect(200)).body;
    const parcels = detail.parcels as { id: string; seller: { name: string } }[];
    return { user: u, number, parcelA: parcels.find((p) => p.seller.name === "Invoice Test Trading LLC")!, parcelB: parcels.find((p) => p.seller.name === "Small Seller")! };
  }

  const step = (number: string, parcelId: string, body: object) =>
    request(t.http).post(`/admin/orders/${number}/parcels/${parcelId}/status`).set(admin.auth).send(body).expect(200);
  const ship = async (number: string, parcelId: string) => {
    await step(number, parcelId, { status: "ACCEPTED" });
    await step(number, parcelId, { status: "PACKED" });
    await step(number, parcelId, { status: "SHIPPED", carrier: "Aramex" });
  };
  const invoices = async (u: { auth: { Authorization: string } }, number: string) =>
    (await request(t.http).get(`/orders/${number}/invoices`).set(u.auth).expect(200)).body.items as {
      id: string;
      number: string;
      kind: string;
      scope: string;
      taxable: boolean;
      supplierName: string;
      supplierTrn: string | null;
      parentNumber: string | null;
      netFils: number;
      vatFils: number;
      grossFils: number;
    }[];

  it("needs sign-in, and shows an order's invoices only to its customer or staff", async () => {
    await request(t.http).get("/orders/LM-1/invoices").expect(401);
    await request(t.http).get("/invoices/x/pdf").expect(401);
    const o = await placeOrder();
    await ship(o.number, o.parcelA.id);
    const [inv] = await invoices(o.user, o.number);
    const stranger = await t.signIn();
    users.push(stranger.userId);
    await request(t.http).get(`/orders/${o.number}/invoices`).set(stranger.auth).expect(404);
    await request(t.http).get(`/invoices/${inv!.id}`).set(stranger.auth).expect(404);
    await request(t.http).get(`/invoices/${inv!.id}/pdf`).set(stranger.auth).expect(404);
    await request(t.http).get(`/invoices/${inv!.id}`).set(admin.auth).expect(200);
    await request(t.http).get("/admin/invoices").set(stranger.auth).expect(403);
  });

  it("issues nothing before an order ships, then an invoice per parcel plus one fees invoice", async () => {
    const o = await placeOrder();
    expect(await invoices(o.user, o.number)).toEqual([]);

    await ship(o.number, o.parcelA.id);
    const first = await invoices(o.user, o.number);
    expect(first.map((i) => i.scope).sort()).toEqual(["GOODS", "SERVICES"]);

    await ship(o.number, o.parcelB.id);
    const all = await invoices(o.user, o.number);
    expect(all).toHaveLength(3); // the second parcel adds its own invoice, not a second fees invoice
    expect(all.every((i) => /^INV-\d{4}-\d{6}$/.test(i.number))).toBe(true);
    expect(new Set(all.map((i) => i.number)).size).toBe(3);

    // The seller's invoice carries the seller's TRN; VAT is the 5% inside the VAT-inclusive price.
    const goodsA = all.find((i) => i.supplierName === "Invoice Test Trading LLC")!;
    const detailA = (await request(t.http).get(`/invoices/${goodsA.id}`).set(o.user.auth).expect(200)).body;
    expect(detailA).toMatchObject({ taxable: true, supplierTrn: "100123456700003", supplierAddress: "Shop 5, Al Quoz, Dubai", customerName: "Invoice Test Buyer", grossFils: 2 * registered.priceFils });
    expect(detailA.customerAddress).toContain("Flat 12");
    expect(detailA.vatFils).toBe(vatIncluded(2 * registered.priceFils));
    expect(detailA.netFils + detailA.vatFils).toBe(detailA.grossFils);
    expect(detailA.lines).toEqual([expect.objectContaining({ quantity: 2, grossFils: 2 * registered.priceFils })]);

    // A seller with no TRN cannot charge VAT: a plain invoice, no VAT shown.
    const goodsB = all.find((i) => i.supplierName === "Small Seller")!;
    expect(goodsB).toMatchObject({ taxable: false, supplierTrn: null, vatFils: 0, grossFils: unregistered.priceFils, netFils: unregistered.priceFils });

    // Delivery (AED 15) and cash on delivery (AED 10) fees are Athleap's own supply.
    const fees = all.find((i) => i.scope === "SERVICES")!;
    expect(fees).toMatchObject({ taxable: true, supplierTrn: PLATFORM_TRN, grossFils: 2500, vatFils: vatIncluded(1500) + vatIncluded(1000) });
    expect(((await request(t.http).get(`/invoices/${fees.id}`).set(o.user.auth).expect(200)).body.lines as { description: string }[]).map((l) => l.description)).toEqual([
      "Delivery fee",
      "Cash on delivery fee",
    ]);

    // Shipping again changes nothing.
    expect(await invoices(o.user, o.number)).toHaveLength(3);
  });

  it("prints a PDF", async () => {
    const o = await placeOrder();
    await ship(o.number, o.parcelA.id);
    const goods = (await invoices(o.user, o.number)).find((i) => i.scope === "GOODS")!;
    const res = await request(t.http)
      .get(`/invoices/${goods.id}/pdf`)
      .set(o.user.auth)
      .buffer(true)
      .parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on("data", (c: Buffer) => chunks.push(c));
        r.on("end", () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(res.headers["content-type"]).toContain("application/pdf");
    expect(res.headers["content-disposition"]).toContain(`${goods.number}.pdf`);
    const bytes = res.body as Buffer;
    expect(bytes.subarray(0, 5).toString()).toBe("%PDF-");
    expect(bytes.length).toBeGreaterThan(1500);
    expect(bytes.subarray(-6).toString()).toContain("%%EOF");
  });

  it("issues a credit note against the invoice when a return is refunded", async () => {
    const o = await placeOrder();
    await ship(o.number, o.parcelA.id);
    await ship(o.number, o.parcelB.id);
    await step(o.number, o.parcelA.id, { status: "DELIVERED" });
    await step(o.number, o.parcelB.id, { status: "DELIVERED" }); // cash is collected, and the order paid, once everything is delivered
    const goods = (await invoices(o.user, o.number)).find((i) => i.scope === "GOODS")!;

    const ask = await request(t.http).post("/returns").set(o.user.auth).send({ orderNumber: o.number, reason: "SIZE_FIT", items: [{ offerId: registered.id, quantity: 1 }] }).expect(201);
    const returnId = ask.body.id as string;
    const post = (path: string, body: object = {}) => request(t.http).post(`/admin/returns/${returnId}/${path}`).set(admin.auth).send(body).expect(200);
    await post("decision", { decision: "APPROVE" });
    await post("picked-up");
    const ret = (await request(t.http).get(`/admin/returns/${returnId}`).set(admin.auth).expect(200)).body;
    await post("receive", { items: ret.items.map((i: { id: string; quantity: number }) => ({ returnItemId: i.id, acceptedQuantity: i.quantity, restock: true })) });
    expect((await invoices(o.user, o.number)).some((i) => i.kind === "CREDIT_NOTE")).toBe(false); // not until the refund is recorded
    await post("refund");

    const note = (await invoices(o.user, o.number)).find((i) => i.kind === "CREDIT_NOTE")!;
    expect(note.number).toMatch(/^CN-\d{4}-\d{6}$/);
    expect(note).toMatchObject({
      parentNumber: goods.number,
      taxable: true,
      supplierTrn: "100123456700003",
      grossFils: registered.priceFils,
      vatFils: vatIncluded(registered.priceFils),
    });
    const detail = (await request(t.http).get(`/invoices/${note.id}`).set(o.user.auth).expect(200)).body;
    expect(detail.lines).toEqual([expect.objectContaining({ quantity: 1, grossFils: registered.priceFils })]);
    const pdf = await request(t.http).get(`/invoices/${note.id}/pdf`).set(o.user.auth).expect(200);
    expect(pdf.headers["content-type"]).toContain("application/pdf");
  });

  it("credits a smaller refund as one line", async () => {
    const o = await placeOrder();
    await ship(o.number, o.parcelA.id);
    await ship(o.number, o.parcelB.id);
    await step(o.number, o.parcelA.id, { status: "DELIVERED" });
    await step(o.number, o.parcelB.id, { status: "DELIVERED" }); // cash is collected, and the order paid, once everything is delivered
    const ask = await request(t.http).post("/returns").set(o.user.auth).send({ orderNumber: o.number, reason: "DEFECTIVE", items: [{ offerId: registered.id, quantity: 1 }] }).expect(201);
    const returnId = ask.body.id as string;
    const post = (path: string, body: object = {}) => request(t.http).post(`/admin/returns/${returnId}/${path}`).set(admin.auth).send(body).expect(200);
    await post("decision", { decision: "APPROVE" });
    await post("picked-up");
    const ret = (await request(t.http).get(`/admin/returns/${returnId}`).set(admin.auth).expect(200)).body;
    await post("receive", { items: ret.items.map((i: { id: string; quantity: number }) => ({ returnItemId: i.id, acceptedQuantity: i.quantity, restock: false })) });
    await post("refund", { amountFils: 1500 });
    const note = (await invoices(o.user, o.number)).find((i) => i.kind === "CREDIT_NOTE")!;
    expect(note).toMatchObject({ grossFils: 1500, vatFils: vatIncluded(1500) });
    const detail = (await request(t.http).get(`/invoices/${note.id}`).set(o.user.auth).expect(200)).body;
    expect(detail.lines.map((l: { description: string }) => l.description)).toEqual(["Refund for returned items"]);
  });

  it("catches up orders that shipped before invoices existed", async () => {
    const o = await placeOrder();
    await ship(o.number, o.parcelA.id);
    await ship(o.number, o.parcelB.id);
    const order = await db.order.findFirstOrThrow({ where: { number: o.number }, select: { id: true } });
    await db.taxInvoice.deleteMany({ where: { orderId: order.id } }); // as if they had never been made
    const again = await invoices(o.user, o.number);
    expect(again.map((i) => i.scope).sort()).toEqual(["GOODS", "GOODS", "SERVICES"]);
  });

  it("lets staff search invoices", async () => {
    const o = await placeOrder();
    await ship(o.number, o.parcelA.id);
    const found = await request(t.http).get("/admin/invoices").query({ q: o.number }).set(admin.auth).expect(200);
    expect(found.body.total).toBe(2);
    expect(found.body.items.every((i: { orderNumber: string }) => i.orderNumber === o.number)).toBe(true);
    const byKind = await request(t.http).get("/admin/invoices").query({ q: o.number, kind: "CREDIT_NOTE" }).set(admin.auth).expect(200);
    expect(byKind.body.total).toBe(0);
    await request(t.http).get("/admin/invoices").query({ kind: "NOPE" }).set(admin.auth).expect(400);
  });
});
