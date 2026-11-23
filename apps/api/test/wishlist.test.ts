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

describe.skipIf(!process.env.DATABASE_URL)("wishlist", () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication["getHttpServer"]>;
  let sms: CapturingSms;
  const db = new PrismaClient();
  const phones: string[] = [];
  let slugs: string[] = [];
  let tempSlug: string;
  let tempId: string;
  let token: string;

  const auth = () => ({ Authorization: `Bearer ${token}` });
  const slugsOf = (res: request.Response) => res.body.items.map((i: { slug: string }) => i.slug);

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
    slugs = (await db.product.findMany({ where: { isPublished: true }, select: { slug: true }, take: 2 })).map((p) => p.slug);
    expect(slugs.length).toBe(2);

    // A throwaway product, so tests that pause offers or unpublish never touch shared seed data.
    const base = await db.product.findFirstOrThrow({ where: { isPublished: true } });
    const seller = await db.seller.findFirstOrThrow({ where: { status: "APPROVED" } });
    tempSlug = `wishlist-test-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
    const temp = await db.product.create({
      data: {
        slug: tempSlug,
        title: "Wishlist test product",
        brandId: base.brandId,
        categoryId: base.categoryId,
        isPublished: true,
        variants: {
          create: {
            sku: `${tempSlug}-sku`,
            colour: "Black",
            size: "42",
            offers: { create: { sellerId: seller.id, priceFils: 12_345, stock: 5, status: "ACTIVE" } },
          },
        },
      },
    });
    tempId = temp.id;
  });

  beforeEach(async () => {
    token = await signIn();
  });

  afterAll(async () => {
    await db.otpCode.deleteMany({ where: { phone: { in: phones } } });
    await db.user.deleteMany({ where: { phone: { in: phones } } }); // cascades to wishlist items
    await db.product.deleteMany({ where: { id: tempId } }); // cascades to variants and offers
    await db.$disconnect();
    await app.close();
  });

  it("requires sign-in", async () => {
    await request(http).get("/wishlist").expect(401);
    await request(http).put(`/wishlist/${slugs[0]}`).expect(401);
  });

  it("starts empty", async () => {
    const res = await request(http).get("/wishlist").set(auth()).expect(200);
    expect(res.body.items).toEqual([]);
  });

  it("saves products newest first with live prices, and saving twice changes nothing", async () => {
    await request(http).put(`/wishlist/${slugs[0]}`).set(auth()).expect(200);
    await request(http).put(`/wishlist/${slugs[0]}`).set(auth()).expect(200);
    const res = await request(http).put(`/wishlist/${slugs[1]}`).set(auth()).expect(200);
    expect(slugsOf(res)).toEqual([slugs[1], slugs[0]]);
    expect(res.body.items[0]).toMatchObject({ slug: slugs[1], inStock: true });
    expect(res.body.items[0].priceFils).toBeGreaterThan(0);
    expect(res.body.items[0].brand.name).toBeTruthy();
  });

  it("returns 404 for unknown products", async () => {
    await request(http).put("/wishlist/no-such-product").set(auth()).expect(404);
  });

  it("removes products, and removing one that is not saved is fine", async () => {
    await request(http).put(`/wishlist/${slugs[0]}`).set(auth()).expect(200);
    await request(http).delete(`/wishlist/${slugs[0]}`).set(auth()).expect(204);
    await request(http).delete(`/wishlist/${slugs[0]}`).set(auth()).expect(204);
    const res = await request(http).get("/wishlist").set(auth()).expect(200);
    expect(res.body.items).toEqual([]);
  });

  it("keeps wishlists separate per user", async () => {
    await request(http).put(`/wishlist/${slugs[0]}`).set(auth()).expect(200);
    token = await signIn();
    const res = await request(http).get("/wishlist").set(auth()).expect(200);
    expect(res.body.items).toEqual([]);
  });

  it("shows a saved product without a price once nothing can be bought", async () => {
    const saved = await request(http).put(`/wishlist/${tempSlug}`).set(auth()).expect(200);
    expect(saved.body.items[0]).toMatchObject({ slug: tempSlug, inStock: true, priceFils: 12_345 });
    await db.offer.updateMany({ where: { variant: { productId: tempId } }, data: { status: "PAUSED" } });
    try {
      const res = await request(http).get("/wishlist").set(auth()).expect(200);
      expect(res.body.items[0]).toMatchObject({ slug: tempSlug, inStock: false, priceFils: null });
    } finally {
      await db.offer.updateMany({ where: { variant: { productId: tempId } }, data: { status: "ACTIVE" } });
    }
  });

  it("hides products that get unpublished", async () => {
    await request(http).put(`/wishlist/${tempSlug}`).set(auth()).expect(200);
    await db.product.update({ where: { id: tempId }, data: { isPublished: false } });
    try {
      const res = await request(http).get("/wishlist").set(auth()).expect(200);
      expect(slugsOf(res)).not.toContain(tempSlug);
      await request(http).put(`/wishlist/${tempSlug}`).set(auth()).expect(404);
    } finally {
      await db.product.update({ where: { id: tempId }, data: { isPublished: true } });
    }
  });

  describe("guest merge", () => {
    it("merges, skips unknown slugs, ignores duplicates, and is idempotent", async () => {
      await request(http).put(`/wishlist/${slugs[0]}`).set(auth()).expect(200);
      const body = { slugs: [slugs[0], slugs[1], slugs[1], "gone"] };
      const first = await request(http).post("/wishlist/merge").set(auth()).send(body).expect(200);
      expect(first.body.skipped).toEqual(["gone"]);
      expect([...slugsOf(first)].sort()).toEqual([slugs[0], slugs[1]].sort());
      const second = await request(http).post("/wishlist/merge").set(auth()).send(body).expect(200);
      expect(slugsOf(second)).toEqual(slugsOf(first));
    });

    it("validates the payload", async () => {
      await request(http).post("/wishlist/merge").set(auth()).send({}).expect(400);
      await request(http).post("/wishlist/merge").set(auth()).send({ slugs: [""] }).expect(400);
    });
  });

  it("the database refuses a wishlist row for a product that does not exist (foreign key)", async () => {
    const user = await db.user.findUniqueOrThrow({ where: { phone: phones[phones.length - 1] } });
    await expect(db.wishlistItem.create({ data: { userId: user.id, productId: "missing" } })).rejects.toThrow();
  });
});
