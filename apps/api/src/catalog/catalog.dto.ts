import { BadRequestException } from "@nestjs/common";
import { z } from "zod";

const list = z
  .string()
  .transform((s) => s.split(",").map((x) => x.trim()).filter(Boolean))
  .optional();

const flag = z.enum(["true", "false"]).transform((v) => v === "true").optional();

export const listProductsQuery = z.object({
  q: z.string().trim().min(1).max(100).optional(),
  gender: list,
  category: list,
  brand: list,
  seller: list,
  slug: list, // exact product slugs, e.g. to show a saved wishlist
  size: list,
  minPrice: z.coerce.number().nonnegative().optional(), // AED
  maxPrice: z.coerce.number().nonnegative().optional(), // AED
  sale: flag,
  express: flag,
  sort: z.enum(["newest", "price_asc", "price_desc"]).default("newest"),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(60).default(24),
});
export type ListProductsQuery = z.infer<typeof listProductsQuery>;

export function parseOrThrow<T extends z.ZodTypeAny>(schema: T, input: unknown): z.infer<T> {
  const r = schema.safeParse(input);
  if (!r.success) {
    throw new BadRequestException({
      message: "Invalid request",
      errors: r.error.issues.map((i) => ({ field: i.path.join("."), message: i.message })),
    });
  }
  return r.data;
}
