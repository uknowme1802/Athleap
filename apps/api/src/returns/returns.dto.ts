import { z } from "zod";
import { RETURN_REASONS } from "@looma/shared";

const page = {
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
};

export const requestReturnBody = z.object({
  orderNumber: z.string().trim().min(1).max(40),
  reason: z.enum(RETURN_REASONS),
  note: z.string().trim().max(500).optional(),
  items: z
    .array(z.object({ offerId: z.string().min(1), quantity: z.number().int().min(1).max(50) }))
    .min(1, "Choose at least one item to return")
    .max(50)
    .refine((items) => new Set(items.map((i) => i.offerId)).size === items.length, "List each item once"),
});

export const myReturnsQuery = z.object({ orderNumber: z.string().trim().max(40).optional(), ...page });

export const adminReturnsQuery = z.object({
  status: z.enum(["REQUESTED", "APPROVED", "PICKED_UP", "RECEIVED", "REFUNDED", "REJECTED"]).optional(),
  q: z.string().trim().max(60).optional(),
  ...page,
});

export const decisionBody = z
  .object({ decision: z.enum(["APPROVE", "REJECT"]), note: z.string().trim().max(500).optional() })
  .refine((b) => b.decision === "APPROVE" || !!b.note, { message: "Tell the customer why the return is rejected", path: ["note"] });

export const receiveBody = z.object({
  items: z
    .array(
      z.object({
        returnItemId: z.string().min(1),
        acceptedQuantity: z.number().int().min(0).max(50),
        restock: z.boolean().default(false),
      }),
    )
    .min(1),
  note: z.string().trim().max(500).optional(),
});

export const refundBody = z.object({
  /** Leave out to refund everything that was accepted. */
  amountFils: z.number().int().min(1).optional(),
  note: z.string().trim().max(300).optional(),
});
