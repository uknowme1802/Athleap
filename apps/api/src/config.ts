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
  // Search. Without MEILI_URL the API answers searches from the database instead.
  MEILI_URL: z.string().url().optional(),
  MEILI_MASTER_KEY: z.string().optional(),
  // Image storage. Without S3_BUCKET, images are written to UPLOAD_DIR (development only).
  S3_BUCKET: z.string().optional(),
  S3_REGION: z.string().default("me-central-1"),
  S3_ENDPOINT: z.string().url().optional(), // for MinIO or another S3-compatible store
  S3_PUBLIC_BASE_URL: z.string().url().optional(), // CDN or bucket URL the browser loads images from
  UPLOAD_DIR: z.string().default(".uploads"),
  // UPI QR payments. The QR pays this UPI address in rupees, so the dirham total is converted at this rate.
  UPI_VPA: z.string().min(3).default("athleap@upi"),
  UPI_MERCHANT_NAME: z.string().min(2).default("Athleap"),
  UPI_AED_TO_INR: z.coerce.number().positive().default(22.7),
  // Printed on tax invoices. Athleap's own stock is invoiced under these details, and every invoice
  // names Athleap as the marketplace. Without a TRN in production, Athleap's documents are issued
  // as plain invoices with no VAT shown, so set PLATFORM_TRN before taking real orders.
  PLATFORM_LEGAL_NAME: z.string().min(2).default("Athleap"),
  PLATFORM_ADDRESS: z.string().min(2).default("Dubai, United Arab Emirates"),
  PLATFORM_TRN: isProd
    ? z.string().regex(/^\d{15}$/, "PLATFORM_TRN must be 15 digits").optional()
    : z.string().regex(/^\d{15}$/, "PLATFORM_TRN must be 15 digits").default("100000000000003"),
  // Where the website lives, for links in messages.
  PUBLIC_WEB_URL: z.string().url().default("http://localhost:3000"),
  PUBLIC_API_URL: z.string().url().default("http://localhost:4000"),
});

export type AppConfig = z.infer<typeof schema>;

export const CONFIG = Symbol("APP_CONFIG");

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  return schema.parse(env);
}
