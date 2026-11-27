import { Test } from "@nestjs/testing";
import { INestApplication } from "@nestjs/common";
import { PrismaClient } from "@prisma/client";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { SmsSender } from "../src/auth/sms.sender";

class CapturingSms extends SmsSender {
  sent: { phone: string; message: string }[] = [];
  async send(phone: string, message: string) {
    this.sent.push({ phone, message });
  }
  lastCode(phone: string): string {
    const m = [...this.sent].reverse().find((s) => s.phone === phone);
    return m!.message.match(/\d{6}/)![0];
  }
}

const newPhone = () => `+97150${Math.floor(1_000_000 + Math.random() * 9_000_000)}`;

describe.skipIf(!process.env.DATABASE_URL)("cart", () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication["getHttpServer"]>;
  let sms: CapturingSms;
  const db = new PrismaClient();
  const phones: string[] = [];
  let offers: { id: string; stock: number }[] = [];
  let token: string;

  const auth = () => ({ Authorization: `Bearer ${token}` });

  async function signIn() {
    const phone = newPhone();
    phones.push(phone);
    await request(http).post("/auth/otp/request").send({ phone }).expect(200);
    const res = await request(http).post("/auth/otp/verify").send({ phone, code: sms.lastCode(phone) }).expect(200);
    return res.body.accessToken as string;
  }

  beforeAll(async () => {
    sms = new CapturingSms();
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(SmsSender)
      .useValue(sms)
      .compile();
    app = mod.createNestApplication();
    await app.init();
    http = app.getHttpServer();
    // Distinct, plainly buyable seeded offers with enough stock to test with.
    offers = await db.offer.findMany({
      where: {
        status: "ACTIVE",
        seller: { status: "APPROVED" },
        stock: { gte: 12 },
        reserved: 0,
        variant: { product: { isPublished: true } },
      },
      select: { id: true, stock: true },
      take: 3,
    });
    expect(offers.length).toBe(3);
  });

  beforeEach(async () => {
    token = await signIn();
  });

  afterAll(async () => {
    await db.otpCode.deleteMany({ where: { phone: { in: phones } } });
    await db.user.deleteMany({ where: { phone: { in: phones } } }); // cascades to carts
    await db.$disconnect();
    await app.close();
  });

  it("requires sign-in", async () => {
    await request(http).get("/cart").expect(401);
    await request(http).post("/cart/items").send({ offerId: offers[0].id }).expect(401);
  });

  it("starts empty", async () => {
    const res = await request(http).get("/cart").set(auth()).expect(200);
    expect(res.body).toMatchObject({ lines: [], itemCount: 0, subtotalFils: 0, hasIssues: false });
  });

  it("adds, increases, sets and removes items with correct totals", async () => {
    const [a, b] = offers;
    await request(http).post("/cart/items").set(auth()).send({ offerId: a.id, quantity: 2 }).expect(200);
    const r = await request(http).post("/cart/items").set(auth()).send({ offerId: a.id }).expect(200);
    expect(r.body.lines).toHaveLength(1);
    expect(r.body.lines[0]).toMatchObject({ offerId: a.id, quantity: 3, issue: null });
    expect(r.body.subtotalFils).toBe(r.body.lines[0].priceFils * 3);

    await request(http).post("/cart/items").set(auth()).send({ offerId: b.id, quantity: 1 }).expect(200);
    const s = await request(http).patch(`/cart/items/${a.id}`).set(auth()).send({ quantity: 5 }).expect(200);
    expect(s.body.itemCount).toBe(6);

    const d = await request(http).delete(`/cart/items/${a.id}`).set(auth()).expect(200);
    expect(d.body.lines.map((l: { offerId: string }) => l.offerId)).toEqual([b.id]);
    await request(http).delete(`/cart/items/${a.id}`).set(auth()).expect(404);
  });

  it("rejects bad input, unknown offers and over-limit quantities", async () => {
    await request(http).post("/cart/items").set(auth()).send({ offerId: offers[0].id, quantity: 0 }).expect(400);
    await request(http).post("/cart/items").set(auth()).send({ offerId: offers[0].id, quantity: 1.5 }).expect(400);
    await request(http).post("/cart/items").set(auth()).send({}).expect(400);
    await request(http).post("/cart/items").set(auth()).send({ offerId: "nope" }).expect(404);
    await request(http).post("/cart/items").set(auth()).send({ offerId: offers[0].id, quantity: 10 }).expect(200);
    // 10 held + 1 more exceeds the per-line cap
    await request(http).post("/cart/items").set(auth()).send({ offerId: offers[0].id, quantity: 1 }).expect(409);
  });

  it("will not add more than is in stock", async () => {
    const o = await db.offer.findFirstOrThrow({
      where: { status: "ACTIVE", seller: { status: "APPROVED" }, stock: { gte: 2, lte: 9 }, reserved: 0 },
    });
    await request(http).post("/cart/items").set(auth()).send({ offerId: o.id, quantity: o.stock + 1 }).expect(409);
    await request(http).post("/cart/items").set(auth()).send({ offerId: o.id, quantity: o.stock }).expect(200);
  });

  it("will not add paused offers, and flags lines that become unavailable", async () => {
    const o = offers[2];
    await request(http).post("/cart/items").set(auth()).send({ offerId: o.id, quantity: 2 }).expect(200);
    await db.offer.update({ where: { id: o.id }, data: { status: "PAUSED" } });
    try {
      const res = await request(http).get("/cart").set(auth()).expect(200);
      expect(res.body.lines[0]).toMatchObject({ issue: "UNAVAILABLE", available: 0 });
      expect(res.body).toMatchObject({ hasIssues: true, subtotalFils: 0 });
      await request(http).post("/cart/items").set(auth()).send({ offerId: o.id }).expect(409);
    } finally {
      await db.offer.update({ where: { id: o.id }, data: { status: "ACTIVE" } });
    }
  });

  it("flags lines when stock drops below the quantity held", async () => {
    const o = offers[2];
    await request(http).post("/cart/items").set(auth()).send({ offerId: o.id, quantity: 5 }).expect(200);
    await db.offer.update({ where: { id: o.id }, data: { reserved: o.stock - 2 } });
    try {
      const res = await request(http).get("/cart").set(auth()).expect(200);
      expect(res.body.lines[0]).toMatchObject({ issue: "LOW_STOCK", available: 2, quantity: 5 });
    } finally {
      await db.offer.update({ where: { id: o.id }, data: { reserved: 0 } });
    }
  });

  it("keeps carts separate per user", async () => {
    await request(http).post("/cart/items").set(auth()).send({ offerId: offers[0].id }).expect(200);
    token = await signIn();
    const res = await request(http).get("/cart").set(auth()).expect(200);
    expect(res.body.lines).toEqual([]);
  });

  it("clears the cart", async () => {
    await request(http).post("/cart/items").set(auth()).send({ offerId: offers[0].id }).expect(200);
    await request(http).delete("/cart").set(auth()).expect(204);
    const res = await request(http).get("/cart").set(auth()).expect(200);
    expect(res.body.lines).toEqual([]);
  });

  describe("guest preview", () => {
    it("prices a browser-held cart without signing in or storing anything", async () => {
      const [a, b] = offers;
      const res = await request(http)
        .post("/cart/preview")
        .send({ items: [{ offerId: a.id, quantity: 2 }, { offerId: b.id, quantity: 1 }, { offerId: "gone", quantity: 1 }] })
        .expect(200);
      expect(res.body.skipped).toEqual(["gone"]);
      expect(res.body.lines.map((l: { offerId: string }) => l.offerId)).toEqual([a.id, b.id]);
      expect(res.body).toMatchObject({ itemCount: 3, hasIssues: false });
      expect(res.body.subtotalFils).toBe(res.body.lines.reduce((n: number, l: { lineTotalFils: number }) => n + l.lineTotalFils, 0));
      expect(res.body.lines[0].product).toMatchObject({ slug: expect.any(String), title: expect.any(String), size: expect.any(String) });
    });

    it("flags lines that cannot be bought and validates the payload", async () => {
      const o = offers[2];
      await db.offer.update({ where: { id: o.id }, data: { status: "PAUSED" } });
      try {
        const res = await request(http).post("/cart/preview").send({ items: [{ offerId: o.id, quantity: 1 }] }).expect(200);
        expect(res.body.lines[0]).toMatchObject({ issue: "UNAVAILABLE", available: 0 });
        expect(res.body).toMatchObject({ hasIssues: true, subtotalFils: 0 });
      } finally {
        await db.offer.update({ where: { id: o.id }, data: { status: "ACTIVE" } });
      }
      await request(http).post("/cart/preview").send({}).expect(400);
      await request(http).post("/cart/preview").send({ items: [{ offerId: "x", quantity: 99 }] }).expect(400);
      expect((await request(http).post("/cart/preview").send({ items: [] }).expect(200)).body.lines).toEqual([]);
    });
  });

  describe("guest merge", () => {
    it("merges, takes the larger quantity, skips bad offers, and is idempotent", async () => {
      const [a, b] = offers;
      await request(http).post("/cart/items").set(auth()).send({ offerId: a.id, quantity: 4 }).expect(200);
      const body = {
        items: [
          { offerId: a.id, quantity: 2 }, // account already holds 4: stays 4
          { offerId: b.id, quantity: 3 },
          { offerId: "gone", quantity: 1 },
        ],
      };
      const first = await request(http).post("/cart/merge").set(auth()).send(body).expect(200);
      expect(first.body.skipped).toEqual(["gone"]);
      const qty = (res: request.Response) =>
        Object.fromEntries(res.body.cart.lines.map((l: { offerId: string; quantity: number }) => [l.offerId, l.quantity]));
      expect(qty(first)).toEqual({ [a.id]: 4, [b.id]: 3 });

      const second = await request(http).post("/cart/merge").set(auth()).send(body).expect(200);
      expect(qty(second)).toEqual({ [a.id]: 4, [b.id]: 3 });
    });

    it("caps guest quantities to stock and reports the adjustment", async () => {
      const o = await db.offer.findFirstOrThrow({
        where: { status: "ACTIVE", seller: { status: "APPROVED" }, stock: { gte: 2, lte: 9 }, reserved: 0 },
      });
      const res = await request(http)
        .post("/cart/merge")
        .set(auth())
        .send({ items: [{ offerId: o.id, quantity: 10 }] })
        .expect(200);
      expect(res.body.adjusted).toEqual([o.id]);
      expect(res.body.cart.lines[0].quantity).toBe(o.stock);
    });

    it("validates the payload", async () => {
      await request(http).post("/cart/merge").set(auth()).send({}).expect(400);
      await request(http).post("/cart/merge").set(auth()).send({ items: [{ offerId: "x", quantity: 0 }] }).expect(400);
    });
  });
});
