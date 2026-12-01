import { z } from "zod";
import { CANCEL_DESCRIPTION_MAX, CANCEL_DESCRIPTION_MIN, isValidCancelReason, type CancelAudience } from "@looma/shared";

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

/** Category, issue and a few words on why. Customers and staff each choose from their own list. */
function reasonBody(audience: CancelAudience) {
  return z
    .object({
      category: z.string().trim().min(1).max(60),
      issue: z.string().trim().min(1).max(80),
      description: z.string().trim().min(CANCEL_DESCRIPTION_MIN, "Please tell us a little more").max(CANCEL_DESCRIPTION_MAX),
    })
    .refine((v) => isValidCancelReason(audience, v.category, v.issue), { message: "Choose an issue from the list", path: ["issue"] });
}
export const cancelReasonBody = reasonBody("customer");
export const staffCancelReasonBody = reasonBody("staff");
export type CancelReason = z.infer<typeof cancelReasonBody>;
