import { Test } from "@nestjs/testing";
import { Controller, Get, INestApplication, UseGuards } from "@nestjs/common";
import { PrismaClient } from "@prisma/client";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { AuthModule } from "../src/auth/auth.module";
import { AuthGuard, Roles, RolesGuard } from "../src/auth/auth.guard";
import { SmsSender } from "../src/auth/sms.sender";

/** Captures outgoing texts so tests can read the one-time codes. */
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

@Controller("probe")
@UseGuards(AuthGuard, RolesGuard)
class ProbeController {
  @Get("admin")
  @Roles("ADMIN")
  admin() {
    return { ok: true };
  }
}

const rand7 = () => String(Math.floor(1_000_000 + Math.random() * 9_000_000));
const newPhone = () => `+97150${rand7()}`;

describe.skipIf(!process.env.DATABASE_URL)("phone sign-in", () => {
  let app: INestApplication;
  let http: ReturnType<INestApplication["getHttpServer"]>;
  let sms: CapturingSms;
  const db = new PrismaClient();
  const phones: string[] = [];

  const phoneForTest = () => {
    const p = newPhone();
    phones.push(p);
    return p;
  };

  async function signIn(phone: string) {
    await request(http).post("/auth/otp/request").send({ phone }).expect(200);
    const res = await request(http).post("/auth/otp/verify").send({ phone, code: sms.lastCode(phone) }).expect(200);
    return res.body as { accessToken: string; refreshToken: string; isNewUser: boolean; user: { id: string; role: string } };
  }

  beforeAll(async () => {
    sms = new CapturingSms();
    const mod = await Test.createTestingModule({ imports: [AppModule, AuthModule], controllers: [ProbeController] })
      .overrideProvider(SmsSender)
      .useValue(sms)
      .compile();
    app = mod.createNestApplication();
    await app.init();
    http = app.getHttpServer();
  });

  afterAll(async () => {
    await db.otpCode.deleteMany({ where: { phone: { in: phones } } });
    await db.user.deleteMany({ where: { phone: { in: phones } } });
    await db.$disconnect();
    await app.close();
  });

  it("signs a new user in with a texted code, then recognises them next time", async () => {
    const phone = phoneForTest();
    const first = await signIn(phone);
    expect(first.isNewUser).toBe(true);
    expect(first.user.role).toBe("CUSTOMER");
    expect(first.accessToken).toBeTruthy();

    const second = await signIn(phone);
    expect(second.isNewUser).toBe(false);
    expect(second.user.id).toBe(first.user.id);
  });

  it("accepts UAE numbers in local formats and rejects others", async () => {
    const digits = rand7();
    phones.push(`+97150${digits}`);
    await request(http).post("/auth/otp/request").send({ phone: `050 ${digits.slice(0, 3)} ${digits.slice(3)}` }).expect(200);
    expect(sms.sent.at(-1)!.phone).toBe(`+97150${digits}`);

    for (const bad of ["12345", "+14155550123", "0412345678", "", "abc"]) {
      await request(http).post("/auth/otp/request").send({ phone: bad }).expect(400);
    }
  });

  it("rejects a wrong code and a code for a different number", async () => {
    const phone = phoneForTest();
    await request(http).post("/auth/otp/request").send({ phone }).expect(200);
    const code = sms.lastCode(phone);
    const wrong = code === "000000" ? "000001" : "000000";
    await request(http).post("/auth/otp/verify").send({ phone, code: wrong }).expect(401);
    await request(http).post("/auth/otp/verify").send({ phone: phoneForTest(), code }).expect(401);
    await request(http).post("/auth/otp/verify").send({ phone, code }).expect(200);
  });

  it("makes each code single use", async () => {
    const phone = phoneForTest();
    await request(http).post("/auth/otp/request").send({ phone }).expect(200);
    const code = sms.lastCode(phone);
    await request(http).post("/auth/otp/verify").send({ phone, code }).expect(200);
    await request(http).post("/auth/otp/verify").send({ phone, code }).expect(401);
  });

  it("locks a code after too many wrong guesses, even if the right one comes next", async () => {
    const phone = phoneForTest();
    await request(http).post("/auth/otp/request").send({ phone }).expect(200);
    const code = sms.lastCode(phone);
    const wrong = code === "123456" ? "654321" : "123456";
    for (let i = 0; i < 5; i++) await request(http).post("/auth/otp/verify").send({ phone, code: wrong }).expect(401);
    await request(http).post("/auth/otp/verify").send({ phone, code }).expect(401);
  });

  it("limits how many codes can be requested for one number", async () => {
    const phone = phoneForTest();
    for (let i = 0; i < 3; i++) await request(http).post("/auth/otp/request").send({ phone }).expect(200);
    await request(http).post("/auth/otp/request").send({ phone }).expect(429);
  });

  it("does not store the code in plain text", async () => {
    const phone = phoneForTest();
    await request(http).post("/auth/otp/request").send({ phone }).expect(200);
    const row = await db.otpCode.findFirstOrThrow({ where: { phone } });
    expect(row.codeHash).not.toContain(sms.lastCode(phone));
    expect(row.codeHash).toHaveLength(64);
  });

  it("protects /me with a valid access token", async () => {
    await request(http).get("/me").expect(401);
    await request(http).get("/me").set("Authorization", "Bearer not-a-token").expect(401);

    const phone = phoneForTest();
    const { accessToken } = await signIn(phone);
    const me = (await request(http).get("/me").set("Authorization", `Bearer ${accessToken}`).expect(200)).body;
    expect(me).toMatchObject({ phone, role: "CUSTOMER", hasPassword: false });

    const updated = (await request(http).patch("/me").set("Authorization", `Bearer ${accessToken}`).send({ name: "Test Shopper" }).expect(200)).body;
    expect(updated.name).toBe("Test Shopper");
  });

  it("rotates refresh tokens, and revokes the whole session if an old one is replayed", async () => {
    const { refreshToken: r1 } = await signIn(phoneForTest());
    const second = (await request(http).post("/auth/refresh").send({ refreshToken: r1 }).expect(200)).body;
    expect(second.refreshToken).not.toBe(r1);

    // Replaying the first token is treated as theft: it fails and kills the newer token too.
    await request(http).post("/auth/refresh").send({ refreshToken: r1 }).expect(401);
    await request(http).post("/auth/refresh").send({ refreshToken: second.refreshToken }).expect(401);
  });

  it("logs out by revoking the refresh token", async () => {
    const { refreshToken } = await signIn(phoneForTest());
    await request(http).post("/auth/logout").send({ refreshToken }).expect(204);
    await request(http).post("/auth/refresh").send({ refreshToken }).expect(401);
  });

  it("supports optional email and password sign-in", async () => {
    const phone = phoneForTest();
    const { accessToken } = await signIn(phone);
    const auth = { Authorization: `Bearer ${accessToken}` };
    const email = `test-${rand7()}@example.com`;

    // A password needs an email first, and must be long enough.
    await request(http).post("/me/password").set(auth).send({ password: "correct horse battery" }).expect(400);
    await request(http).patch("/me").set(auth).send({ email }).expect(200);
    await request(http).post("/me/password").set(auth).send({ password: "short" }).expect(400);
    await request(http).post("/me/password").set(auth).send({ password: "correct horse battery" }).expect(204);

    const ok = await request(http).post("/auth/login").send({ email: email.toUpperCase(), password: "correct horse battery" }).expect(200);
    expect(ok.body.user.phone).toBe(phone);
    expect(ok.body.user.hasPassword).toBe(true);

    // Same message for a wrong password and an unknown email.
    const wrongPw = await request(http).post("/auth/login").send({ email, password: "nope nope nope" }).expect(401);
    const noUser = await request(http).post("/auth/login").send({ email: "nobody@example.com", password: "nope nope nope" }).expect(401);
    expect(wrongPw.body.message).toBe(noUser.body.message);
  });

  it("signs out other sessions when the password changes", async () => {
    const { accessToken, refreshToken } = await signIn(phoneForTest());
    const auth = { Authorization: `Bearer ${accessToken}` };
    await request(http).patch("/me").set(auth).send({ email: `test-${rand7()}@example.com` }).expect(200);
    await request(http).post("/me/password").set(auth).send({ password: "a brand new password" }).expect(204);
    await request(http).post("/auth/refresh").send({ refreshToken }).expect(401);
  });

  it("refuses an email that another account already uses", async () => {
    const email = `test-${rand7()}@example.com`;
    const a = await signIn(phoneForTest());
    const b = await signIn(phoneForTest());
    await request(http).patch("/me").set("Authorization", `Bearer ${a.accessToken}`).send({ email }).expect(200);
    await request(http).patch("/me").set("Authorization", `Bearer ${b.accessToken}`).send({ email }).expect(409);
  });

  it("enforces roles", async () => {
    const phone = phoneForTest();
    const customer = await signIn(phone);
    await request(http).get("/probe/admin").expect(401);
    await request(http).get("/probe/admin").set("Authorization", `Bearer ${customer.accessToken}`).expect(403);

    // Roles are read from the token, so the user signs in again after being promoted.
    await db.user.update({ where: { phone }, data: { role: "ADMIN" } });
    const admin = await signIn(phone);
    await request(http).get("/probe/admin").set("Authorization", `Bearer ${admin.accessToken}`).expect(200);
  });
});
