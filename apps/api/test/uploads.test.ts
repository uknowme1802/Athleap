import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { INestApplication } from "@nestjs/common";
import { PrismaClient } from "@prisma/client";
import request from "supertest";
import sharp from "sharp";
import { ImageStorage, S3ImageStorage } from "../src/uploads/image.storage";
import { bootApp, TestApp } from "./helpers";

/** Keeps uploads in memory so tests touch neither disk nor S3. */
class MemoryStorage extends ImageStorage {
  files = new Map<string, { body: Buffer; contentType: string }>();
  async put(key: string, body: Buffer, contentType: string) {
    this.files.set(key, { body, contentType });
    return `https://images.test/${key}`;
  }
  owns(url: string) {
    return url.startsWith("https://images.test/");
  }
}

const png = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 3, background: "#cc3333" } }).png().toBuffer();

describe("S3 storage", () => {
  it("writes immutable, typed objects and returns the public URL", async () => {
    const sent: PutObjectCommand[] = [];
    const s3 = { send: async (c: PutObjectCommand) => void sent.push(c) } as unknown as S3Client;
    const storage = new S3ImageStorage(s3, "looma-media", "https://cdn.example.com/");
    const url = await storage.put("images/a.webp", Buffer.from("x"), "image/webp");
    expect(url).toBe("https://cdn.example.com/images/a.webp");
    expect(sent[0].input).toMatchObject({
      Bucket: "looma-media",
      Key: "images/a.webp",
      ContentType: "image/webp",
      CacheControl: "public, max-age=31536000, immutable",
    });
    expect(storage.owns("https://cdn.example.com/images/a.webp")).toBe(true);
    expect(storage.owns("https://evil.example.com/images/a.webp")).toBe(false);
    expect(storage.owns("https://cdn.example.com.evil.com/x")).toBe(false);
  });
});

describe.skipIf(!process.env.DATABASE_URL)("image uploads", () => {
  let t: TestApp;
  let app: INestApplication;
  let storage: MemoryStorage;
  const db = new PrismaClient();
  const userIds: string[] = [];
  const sellerIds: string[] = [];
  let admin: Record<string, string>;
  let seller: Record<string, string>;
  let customer: Record<string, string>;

  beforeAll(async () => {
    storage = new MemoryStorage();
    t = await bootApp((b) => b.overrideProvider(ImageStorage).useValue(storage));
    app = t.app;

    const a = await t.signInAdmin();
    userIds.push(a.userId);
    admin = a.auth;

    const c = await t.signIn();
    userIds.push(c.userId);
    customer = c.auth;

    const s = await t.signIn();
    userIds.push(s.userId);
    seller = s.auth;
    const applied = await request(t.http)
      .post("/seller/apply")
      .set(seller)
      .send({ businessName: "Image Test Trading", tradeLicenceNo: "TL-1", iban: "AE070331234567890123456" })
      .expect(201);
    const row = await db.seller.findUniqueOrThrow({ where: { slug: applied.body.slug } });
    sellerIds.push(row.id);
  });

  afterAll(async () => {
    await db.seller.deleteMany({ where: { id: { in: sellerIds } } });
    await db.auditLog.deleteMany({ where: { OR: [{ actorId: { in: userIds } }, { entityId: { in: sellerIds } }] } });
    await db.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
    await db.$disconnect();
  });

  const upload = (auth: Record<string, string>, body: Buffer, name = "photo.png") =>
    request(t.http).post("/uploads/images").set(auth).attach("file", body, name);

  it("requires sign-in and an approved seller or admin", async () => {
    const img = await png(800, 800);
    await request(t.http).post("/uploads/images").attach("file", img, "a.png").expect(401);
    await upload(customer, img).expect(403); // not a seller
    await upload(seller, img).expect(403); // application still pending
    const row = await db.seller.findUniqueOrThrow({ where: { id: sellerIds[0] } });
    await request(t.http).post(`/admin/sellers/${row.id}/status`).set(admin).send({ status: "APPROVED" }).expect(200);
    await upload(seller, img).expect(201);
  });

  it("resizes a large picture to three WebP sizes and stores each one", async () => {
    const res = await upload(admin, await png(2400, 1600)).expect(201);
    expect(res.body.sizes.map((s: { width: number }) => s.width)).toEqual([320, 640, 1200]);
    expect(res.body.sizes.map((s: { height: number }) => s.height)).toEqual([213, 427, 800]);
    expect(res.body.url).toBe(res.body.sizes[2].url);
    for (const s of res.body.sizes) {
      const key = s.url.replace("https://images.test/", "");
      expect(key).toMatch(/^images\/\d{4}\/\d{2}\/[0-9a-f-]{36}\/\d+\.webp$/);
      const stored = storage.files.get(key)!;
      expect(stored.contentType).toBe("image/webp");
      expect((await sharp(stored.body).metadata()).format).toBe("webp");
      expect((await sharp(stored.body).metadata()).width).toBe(s.width);
    }
  });

  it("does not enlarge small pictures", async () => {
    const mid = await upload(admin, await png(700, 700)).expect(201);
    expect(mid.body.sizes.map((s: { width: number }) => s.width)).toEqual([320, 640]);
    const small = await upload(admin, await png(250, 300)).expect(201);
    expect(small.body.sizes.map((s: { width: number }) => s.width)).toEqual([250]);
  });

  it("does not keep the original or its metadata", async () => {
    const withExif = await sharp({ create: { width: 600, height: 600, channels: 3, background: "#336" } })
      .jpeg()
      .withExif({ IFD0: { Copyright: "secret-owner" } })
      .toBuffer();
    expect((await sharp(withExif).metadata()).exif).toBeDefined();
    const res = await upload(admin, withExif, "photo.jpg").expect(201);
    for (const s of res.body.sizes) {
      const out = storage.files.get(s.url.replace("https://images.test/", ""))!.body;
      expect(out.includes(Buffer.from("secret-owner"))).toBe(false);
    }
  });

  it("applies the camera orientation", async () => {
    // Stored as 800 wide by 400 tall but tagged to be shown rotated, so people see 400 by 800.
    const rotated = await sharp({ create: { width: 800, height: 400, channels: 3, background: "#363" } })
      .jpeg()
      .withMetadata({ orientation: 6 })
      .toBuffer();
    const res = await upload(admin, rotated, "photo.jpg").expect(201);
    // Seen as 400 wide by 800 tall, so only the 320 size fits and it keeps the rotated shape.
    expect(res.body.sizes).toMatchObject([{ width: 320, height: 640 }]);
  });

  it("accepts JPG and WebP too", async () => {
    const jpg = await sharp({ create: { width: 500, height: 500, channels: 3, background: "#999" } }).jpeg().toBuffer();
    const webp = await sharp({ create: { width: 500, height: 500, channels: 3, background: "#999" } }).webp().toBuffer();
    await upload(admin, jpg, "a.jpg").expect(201);
    await upload(admin, webp, "a.webp").expect(201);
  });

  it("refuses things that are not allowed pictures, whatever they are called", async () => {
    await upload(admin, Buffer.from("just some text"), "cat.png").expect(400);
    await upload(admin, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'), "a.png").expect(400);
    const gif = await sharp({ create: { width: 400, height: 400, channels: 3, background: "#fff" } }).gif().toBuffer();
    await upload(admin, gif, "a.gif").expect(400);
    await upload(admin, (await png(100, 100)), "tiny.png").expect(400);
    await upload(admin, (await png(9000, 300)), "wide.png").expect(400);
    await upload(admin, (await png(800, 800)).subarray(0, 60), "cut.png").expect(400);
    await request(t.http).post("/uploads/images").set(admin).expect(400); // no file
  });

  it("refuses files over 8 MB", async () => {
    const big = Buffer.alloc(9 * 1024 * 1024, 1);
    const res = await upload(admin, big);
    expect(res.status).toBe(413);
  });

  describe("attaching to the catalog", () => {
    it("lets admins set product pictures from Athleap uploads only", async () => {
      const product = await db.product.findFirstOrThrow({ where: { isPublished: true }, orderBy: { slug: "asc" } });
      const up = await upload(admin, await png(900, 900)).expect(201);
      try {
        const ok = await request(t.http)
          .put(`/admin/products/${product.slug}/images`)
          .set(admin)
          .send({ urls: [up.body.url, up.body.sizes[0].url] })
          .expect(200);
        expect(ok.body.images).toHaveLength(2);
        const page = await request(t.http).get(`/products/${product.slug}`).expect(200);
        expect(page.body.images).toEqual([up.body.url, up.body.sizes[0].url]);

        await request(t.http).put(`/admin/products/${product.slug}/images`).set(admin).send({ urls: ["https://evil.example.com/x.png"] }).expect(400);
        await request(t.http).put(`/admin/products/${product.slug}/images`).set(admin).send({ urls: ["not a url"] }).expect(400);
        await request(t.http).put(`/admin/products/nope/images`).set(admin).send({ urls: [] }).expect(404);
        await request(t.http).put(`/admin/products/${product.slug}/images`).set(customer).send({ urls: [] }).expect(403);
        expect(await db.auditLog.count({ where: { entityId: product.id, action: "product.images_changed" } })).toBeGreaterThan(0);
      } finally {
        await db.product.update({ where: { id: product.id }, data: { images: product.images } });
        await db.auditLog.deleteMany({ where: { entityId: product.id, action: "product.images_changed" } });
      }
    });

    it("lets admins set and clear a brand logo", async () => {
      const brand = await db.brand.findFirstOrThrow({ orderBy: { slug: "asc" } });
      const up = await upload(admin, await png(600, 600)).expect(201);
      try {
        const ok = await request(t.http).put(`/admin/brands/${brand.slug}/logo`).set(admin).send({ url: up.body.sizes[0].url }).expect(200);
        expect(ok.body.logoUrl).toBe(up.body.sizes[0].url);
        const brands = await request(t.http).get("/brands").expect(200);
        expect(brands.body.find((b: { slug: string }) => b.slug === brand.slug).logoUrl).toBe(up.body.sizes[0].url);
        await request(t.http).put(`/admin/brands/${brand.slug}/logo`).set(admin).send({ url: "https://evil.example.com/x.png" }).expect(400);
        await request(t.http).put(`/admin/brands/${brand.slug}/logo`).set(admin).send({ url: null }).expect(200);
        await request(t.http).put(`/admin/brands/nope/logo`).set(admin).send({ url: null }).expect(404);
      } finally {
        await db.brand.update({ where: { id: brand.id }, data: { logoUrl: brand.logoUrl } });
        await db.auditLog.deleteMany({ where: { entityId: brand.id, action: "brand.logo_changed" } });
      }
    });
  });

  it("does not serve files from the folder route when storage is not local", async () => {
    await request(t.http).get("/uploads/images/2026/11/00000000-0000-0000-0000-000000000000/320.webp").expect(404);
    await request(t.http).get("/uploads/../../etc/passwd").expect(404);
  });
});
