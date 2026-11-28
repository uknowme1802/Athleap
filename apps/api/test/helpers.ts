import { Test } from "@nestjs/testing";
import { INestApplication } from "@nestjs/common";
import { PrismaClient } from "@prisma/client";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { SmsSender } from "../src/auth/sms.sender";

export class CapturingSms extends SmsSender {
  sent: { phone: string; message: string }[] = [];
  /** Set to make every send fail, to test retries. */
  failWith: string | null = null;
  async send(phone: string, message: string) {
    if (this.failWith) throw new Error(this.failWith);
    this.sent.push({ phone, message });
  }
  lastCode(phone: string): string {
    const m = [...this.sent].reverse().find((s) => s.phone === phone);
    return m!.message.match(/\d{6}/)![0];
  }
}

export const newPhone = () => `+97150${Math.floor(1_000_000 + Math.random() * 9_000_000)}`;

export interface TestApp {
  app: INestApplication;
  http: ReturnType<INestApplication["getHttpServer"]>;
  sms: CapturingSms;
  /** Signs a fresh customer in and returns their id, phone and bearer header. */
  signIn(): Promise<{ phone: string; userId: string; token: string; auth: { Authorization: string } }>;
  /** A fresh admin: a new user is promoted, then signs in again so the token carries the ADMIN role. */
  signInAdmin(): Promise<{ phone: string; userId: string; token: string; auth: { Authorization: string } }>;
}

/** Boots the whole app with a capturing SMS sender. `configure` can override more providers. */
export async function bootApp(
  configure?: (b: ReturnType<typeof Test.createTestingModule>) => ReturnType<typeof Test.createTestingModule>,
): Promise<TestApp> {
  const sms = new CapturingSms();
  let builder = Test.createTestingModule({ imports: [AppModule] }).overrideProvider(SmsSender).useValue(sms);
  if (configure) builder = configure(builder);
  const mod = await builder.compile();
  const app = mod.createNestApplication();
  await app.init();
  const http = app.getHttpServer();
  const db = new PrismaClient();
  const signIn: TestApp["signIn"] = async () => {
    const phone = newPhone();
    await request(http).post("/auth/otp/request").send({ phone }).expect(200);
    const res = await request(http).post("/auth/otp/verify").send({ phone, code: sms.lastCode(phone) }).expect(200);
    const token = res.body.accessToken as string;
    const me = await request(http).get("/me").set({ Authorization: `Bearer ${token}` }).expect(200);
    return { phone, userId: me.body.id as string, token, auth: { Authorization: `Bearer ${token}` } };
  };
  return {
    app,
    http,
    sms,
    signIn,
    async signInAdmin() {
      const first = await signIn();
      await db.user.update({ where: { id: first.userId }, data: { role: "ADMIN" } });
      await request(http).post("/auth/otp/request").send({ phone: first.phone }).expect(200);
      const res = await request(http).post("/auth/otp/verify").send({ phone: first.phone, code: sms.lastCode(first.phone) }).expect(200);
      const token = res.body.accessToken as string;
      return { ...first, token, auth: { Authorization: `Bearer ${token}` } };
    },
  };
}
