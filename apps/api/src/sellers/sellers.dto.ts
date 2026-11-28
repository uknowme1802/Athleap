import { z } from "zod";
import { toFils } from "@looma/shared";

/** Largest price (AED 100,000) and stock a seller can enter; guards against typos like an extra zero. */
export const MAX_PRICE_FILS = 10_000_000;
export const MAX_STOCK = 100_000;
/** Most rows accepted in one bulk upload. */
export const MAX_CSV_ROWS = 1000;

const text = (min: number, max: number) => z.string().trim().min(min).max(max);

export const applyBody = z.object({
  businessName: text(2, 100),
  tradeLicenceNo: text(3, 50),
  /** UAE tax registration number: 15 digits. */
  vatNumber: z
    .string()
    .trim()
    .regex(/^\d{15}$/, "A UAE TRN is 15 digits")
    .optional(),
  /** Business address, printed on tax invoices. */
  address: text(5, 200).optional(),
  bankName: text(2, 100).optional(),
  /** UAE IBAN: AE plus 21 digits. Spaces are ignored. */
  iban: z
    .string()
    .transform((s) => s.replace(/\s+/g, "").toUpperCase())
    .pipe(z.string().regex(/^AE\d{21}$/, "A UAE IBAN is AE followed by 21 digits"))
    .optional(),
});

export const priceFils = z.number().int().min(100).max(MAX_PRICE_FILS);
export const stockQty = z.number().int().min(0).max(MAX_STOCK);

export const createOfferBody = z
  .object({
    sku: text(1, 64),
    priceFils,
    wasPriceFils: priceFils.nullish(),
    stock: stockQty,
    express: z.boolean().default(false),
  })
  .refine((o) => o.wasPriceFils == null || o.wasPriceFils > o.priceFils, {
    message: "The original price must be higher than the selling price",
    path: ["wasPriceFils"],
  });
export type OfferInput = z.infer<typeof createOfferBody>;

export const updateOfferBody = z
  .object({
    priceFils: priceFils.optional(),
    wasPriceFils: priceFils.nullable().optional(),
    stock: stockQty.optional(),
    express: z.boolean().optional(),
    status: z.enum(["ACTIVE", "PAUSED"]).optional(),
  })
  .refine((o) => Object.keys(o).length > 0, { message: "Nothing to change" });

export const listOffersQuery = z.object({
  status: z.enum(["PENDING_REVIEW", "ACTIVE", "PAUSED", "REJECTED"]).optional(),
  q: z.string().trim().min(1).max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

export const catalogQuery = z.object({
  q: z.string().trim().min(2).max(100),
});

export const brandAuthBody = z.object({
  brandSlug: text(1, 64),
  evidenceUrl: z.string().url().max(500).optional(),
});

export const bulkJsonBody = z.object({ csv: z.string().min(1).max(2_000_000) });

// ───────────── CSV rows ─────────────

const yes = new Set(["yes", "y", "true", "1", "express"]);
const no = new Set(["", "no", "n", "false", "0"]);

/** Reads an AED amount like "249", "249.50" or "1,249.00" into fils. */
function aedToFils(raw: string): number | null {
  const clean = raw.replace(/,/g, "").replace(/^aed\s*/i, "");
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) return null;
  return toFils(Number(clean));
}

/** One CSV row as an offer, or a plain-language reason it cannot be used. */
export function parseOfferRow(row: Record<string, string>): { ok: true; value: OfferInput } | { ok: false; error: string } {
  const sku = row["sku"];
  if (!sku) return { ok: false, error: "sku is missing" };

  const price = aedToFils(row["price_aed"] ?? "");
  if (price === null) return { ok: false, error: "price_aed must be a number like 249 or 249.50" };

  let was: number | null = null;
  if (row["was_price_aed"]) {
    was = aedToFils(row["was_price_aed"]);
    if (was === null) return { ok: false, error: "was_price_aed must be a number like 349 or 349.50" };
  }

  if (!/^\d+$/.test(row["stock"] ?? "")) return { ok: false, error: "stock must be a whole number" };
  const stock = Number(row["stock"]);

  const exp = (row["express"] ?? "").toLowerCase();
  if (!yes.has(exp) && !no.has(exp)) return { ok: false, error: "express must be yes or no" };

  const parsed = createOfferBody.safeParse({ sku, priceFils: price, wasPriceFils: was, stock, express: yes.has(exp) });
  if (!parsed.success) return { ok: false, error: parsed.error.issues.map((i) => i.message).join("; ") };
  return { ok: true, value: parsed.data };
}
