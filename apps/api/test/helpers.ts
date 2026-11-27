import { Test } from "@nestjs/testing";
import { INestApplication } from "@nestjs/common";
import request from "supertest";
import { AppModule } from "../src/app.module";
import { SmsSender } from "../src/auth/sms.sender";

export class CapturingSms extends SmsSender {
  sent: { phone: string; message: string }[] = [];
  async send(phone: string, message: string) {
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
  return {
    app,
    http,
    sms,
    async signIn() {
      const phone = newPhone();
      await request(http).post("/auth/otp/request").send({ phone }).expect(200);
      const res = await request(http).post("/auth/otp/verify").send({ phone, code: sms.lastCode(phone) }).expect(200);
      const token = res.body.accessToken as string;
      const me = await request(http).get("/me").set({ Authorization: `Bearer ${token}` }).expect(200);
      return { phone, userId: me.body.id as string, token, auth: { Authorization: `Bearer ${token}` } };
    },
  };
}
