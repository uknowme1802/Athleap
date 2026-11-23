import { z } from "zod";

/** Most products one customer can save. */
export const MAX_WISHLIST = 200;

export const mergeBody = z.object({
  slugs: z.array(z.string().min(1).max(200)).max(MAX_WISHLIST),
});
