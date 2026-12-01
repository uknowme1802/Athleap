import { z } from "zod";

/** How long stock stays held for an order waiting for payment. */
export const RESERVATION_MINUTES = 15;

export const checkoutBody = z.object({
  addressId: z.string().min(1).max(64),
  paymentMethod: z.enum(["CARD", "UPI", "PAY_LATER", "CASH_ON_DELIVERY"]),
  couponCode: z.string().trim().min(1).max(40).optional(),
});

export const listOrdersQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(10),
});
