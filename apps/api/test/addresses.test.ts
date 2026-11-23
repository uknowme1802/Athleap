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

const valid = {
  fullName: "Aisha Khan",
  phone: "0501234567",
  emirate: "Dubai",
  area: "Al Barsha",
  building: "Tower 4",
  flat: "1204",
};

describe.skipIf(!process.env.DATABASE_URL)("addresses", () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication["getHttpServer"]>;
  let sms: CapturingSms;
  const db = new PrismaClient();
  const phones: string[] = [];
  let token: string;
  let userId: string;

  const auth = () => ({ Authorization: `Bearer ${token}` });
  const post = (body: object) => request(http).post("/addresses").set(auth()).send(body);
  const list = async () => (await request(http).get("/addresses").set(auth()).expect(200)).body.items as {
    id: string;
    isDefault: boolean;
    building: string;
  }[];

  async function signIn() {
    const phone = newPhone();
    phones.push(phone);
    await request(http).post("/auth/otp/request").send({ phone }).expect(200);
    const res = await request(http).post("/auth/otp/verify").send({ phone, code: sms.lastCode(phone) }).expect(200);
    userId = res.body.user.id;
    return res.body.accessToken as string;
  }

  /** A minimal order shipped to the address, so the address counts as used. */
  const orderTo = (addressId: string) =>
    db.order.create({
      data: {
        number: `LM-T${Date.now()}${Math.floor(Math.random() * 1e6)}`,
        userId,
        addressId,
        paymentMethod: "CARD",
        subtotalFils: 10000,
        totalFils: 10000,
        vatFils: 476,
      },
    });

  beforeAll(async () => {
    sms = new CapturingSms();
    const mod = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(SmsSender)
      .useValue(sms)
      .compile();
    app = mod.createNestApplication();
    await app.init();
    http = app.getHttpServer();
  });

  beforeEach(async () => {
    token = await signIn();
  });

  afterAll(async () => {
    const users = await db.user.findMany({ where: { phone: { in: phones } }, select: { id: true } });
    const ids = users.map((u) => u.id);
    await db.order.deleteMany({ where: { userId: { in: ids } } }); // orders block deleting users and addresses
    await db.otpCode.deleteMany({ where: { phone: { in: phones } } });
    await db.user.deleteMany({ where: { id: { in: ids } } }); // cascades to addresses
    await db.$disconnect();
    await app.close();
  });

  it("requires sign-in", async () => {
    await request(http).get("/addresses").expect(401);
    await request(http).post("/addresses").send(valid).expect(401);
  });

  it("starts empty", async () => {
    expect(await list()).toEqual([]);
  });

  it("creates an address, normalises the phone and makes the first one the default", async () => {
    const res = await post(valid).expect(201);
    expect(res.body).toMatchObject({ ...valid, phone: "+971501234567", isDefault: true, label: null, latitude: null });
    expect(res.body.userId).toBeUndefined();
    expect(res.body.deletedAt).toBeUndefined();
  });

  it("validates input", async () => {
    await post({ ...valid, emirate: "Atlantis" }).expect(400);
    await post({ ...valid, phone: "12345" }).expect(400);
    await post({ ...valid, fullName: "   " }).expect(400);
    await post({ ...valid, building: undefined }).expect(400);
    await post({ ...valid, latitude: 25.2 }).expect(400); // coordinates come as a pair
    await post({ ...valid, latitude: 95, longitude: 55 }).expect(400);
    await post({ ...valid, latitude: 25.2, longitude: 55.27 }).expect(201);
  });

  it("keeps exactly one default and lists it first", async () => {
    const a = (await post({ ...valid, building: "A" }).expect(201)).body;
    const b = (await post({ ...valid, building: "B" }).expect(201)).body;
    expect(a.isDefault).toBe(true);
    expect(b.isDefault).toBe(false);

    const c = (await post({ ...valid, building: "C", isDefault: true }).expect(201)).body;
    let items = await list();
    expect(items.filter((i) => i.isDefault).map((i) => i.id)).toEqual([c.id]);
    expect(items[0].id).toBe(c.id);

    const res = await request(http).put(`/addresses/${a.id}/default`).set(auth()).expect(200);
    items = res.body.items;
    expect(items.filter((i: { isDefault: boolean }) => i.isDefault).map((i: { id: string }) => i.id)).toEqual([a.id]);
    expect(items[0].id).toBe(a.id);
  });

  it("edits fields in place and can clear optional ones", async () => {
    const a = (await post({ ...valid, label: "Home" }).expect(201)).body;
    const res = await request(http)
      .patch(`/addresses/${a.id}`)
      .set(auth())
      .send({ building: "Tower 9", label: null, flat: null })
      .expect(200);
    expect(res.body).toMatchObject({ id: a.id, building: "Tower 9", label: null, flat: null, area: "Al Barsha" });
    await request(http).patch(`/addresses/${a.id}`).set(auth()).send({}).expect(400);
    await request(http).patch(`/addresses/${a.id}`).set(auth()).send({ isDefault: false }).expect(400);
  });

  it("limits how many addresses can be saved", async () => {
    for (let i = 0; i < 10; i++) await post({ ...valid, building: `B${i}` }).expect(201);
    await post(valid).expect(409);
  });

  it("promotes another address when the default is deleted", async () => {
    const a = (await post({ ...valid, building: "A" }).expect(201)).body;
    const b = (await post({ ...valid, building: "B" }).expect(201)).body;
    await request(http).delete(`/addresses/${a.id}`).set(auth()).expect(204);
    const items = await list();
    expect(items.map((i) => [i.id, i.isDefault])).toEqual([[b.id, true]]);
    await request(http).delete(`/addresses/${a.id}`).set(auth()).expect(404);
  });

  it("never shows one customer another's addresses", async () => {
    const a = (await post(valid).expect(201)).body;
    token = await signIn();
    expect(await list()).toEqual([]);
    await request(http).get(`/addresses/${a.id}`).set(auth()).expect(404);
    await request(http).patch(`/addresses/${a.id}`).set(auth()).send({ area: "Hacked" }).expect(404);
    await request(http).put(`/addresses/${a.id}/default`).set(auth()).expect(404);
    await request(http).delete(`/addresses/${a.id}`).set(auth()).expect(404);
    const row = await db.address.findUniqueOrThrow({ where: { id: a.id } });
    expect(row.area).toBe("Al Barsha");
    expect(row.deletedAt).toBeNull();
  });

  describe("addresses used by orders", () => {
    it("archives instead of deleting, so the order keeps its address", async () => {
      const a = (await post({ ...valid, building: "A" }).expect(201)).body;
      const b = (await post({ ...valid, building: "B" }).expect(201)).body;
      const order = await orderTo(a.id);

      await request(http).delete(`/addresses/${a.id}`).set(auth()).expect(204);
      expect((await list()).map((i) => i.id)).toEqual([b.id]);
      await request(http).get(`/addresses/${a.id}`).set(auth()).expect(404);

      const kept = await db.address.findUniqueOrThrow({ where: { id: order.addressId } });
      expect(kept.deletedAt).not.toBeNull();
      expect(kept.isDefault).toBe(false);
      expect((await list())[0]).toMatchObject({ id: b.id, isDefault: true });
    });

    it("edits by replacing: the old address is archived unchanged and the new one inherits default", async () => {
      const a = (await post({ ...valid, building: "Old" }).expect(201)).body;
      const order = await orderTo(a.id);

      const res = await request(http).patch(`/addresses/${a.id}`).set(auth()).send({ building: "New" }).expect(200);
      expect(res.body.id).not.toBe(a.id);
      expect(res.body).toMatchObject({ building: "New", area: "Al Barsha", isDefault: true });

      const old = await db.address.findUniqueOrThrow({ where: { id: order.addressId } });
      expect(old).toMatchObject({ building: "Old", isDefault: false });
      expect(old.deletedAt).not.toBeNull();

      const items = await list();
      expect(items.map((i) => i.id)).toEqual([res.body.id]);
    });

    it("still edits in place when no order used the address", async () => {
      const a = (await post(valid).expect(201)).body;
      const res = await request(http).patch(`/addresses/${a.id}`).set(auth()).send({ building: "Same id" }).expect(200);
      expect(res.body.id).toBe(a.id);
    });

    it("archived addresses do not count towards the limit", async () => {
      const first = (await post({ ...valid, building: "used" }).expect(201)).body;
      await orderTo(first.id);
      for (let i = 0; i < 9; i++) await post({ ...valid, building: `B${i}` }).expect(201);
      await request(http).delete(`/addresses/${first.id}`).set(auth()).expect(204);
      await post({ ...valid, building: "fits again" }).expect(201);
    });
  });
});
