import { z } from "zod";

const isProd = process.env.NODE_ENV === "production";

// Dev/test fall back to obvious placeholder secrets. Production must set real ones.
const secret = (name: string) =>
  isProd
    ? z.string().min(32, `${name} must be set to a random string of at least 32 characters in production`)
    : z.string().min(16).default(`dev-only-${name.toLowerCase()}-not-a-real-secret`);

const schema = z.object({
  JWT_SECRET: secret("JWT_SECRET"),
  OTP_SECRET: secret("OTP_SECRET"),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().positive().default(15 * 60),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(30),
  OTP_TTL_SECONDS: z.coerce.number().int().positive().default(5 * 60),
  OTP_MAX_ATTEMPTS: z.coerce.number().int().positive().default(5),
  OTP_MAX_REQUESTS_PER_10_MIN: z.coerce.number().int().positive().default(3),
});

export type AppConfig = z.infer<typeof schema>;

export const CONFIG = Symbol("APP_CONFIG");

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  return schema.parse(env);
}
