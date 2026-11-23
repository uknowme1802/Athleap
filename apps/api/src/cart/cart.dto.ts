import { z } from "zod";

/** Most units of one offer a customer can hold in the cart. */
export const MAX_LINE_QTY = 10;
/** Most distinct lines a cart can hold. */
export const MAX_CART_LINES = 50;

const quantity = z.number().int().min(1).max(MAX_LINE_QTY);
const offerId = z.string().min(1).max(64);

export const addItemBody = z.object({ offerId, quantity: quantity.default(1) });
export const setQuantityBody = z.object({ quantity });
export const mergeBody = z.object({
  items: z.array(z.object({ offerId, quantity })).max(MAX_CART_LINES),
});
