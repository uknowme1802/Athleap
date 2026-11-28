import { z } from "zod";
import { normalizeUaeMobile } from "@looma/shared";

const phone = z
  .string()
  .transform((s, ctx) => {
    const n = normalizeUaeMobile(s);
    if (!n) ctx.addIssue({ code: "custom", message: "Enter a valid UAE mobile number" });
    return n ?? "";
  });

export const requestOtpBody = z.object({ phone });
export const verifyOtpBody = z.object({ phone, code: z.string().regex(/^\d{6}$/, "Code must be 6 digits") });
export const refreshBody = z.object({ refreshToken: z.string().min(20).max(200) });
export const passwordLoginBody = z.object({
  email: z.string().trim().toLowerCase().email().max(200),
  password: z.string().min(1).max(200),
});
export const updateMeBody = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    email: z.string().trim().toLowerCase().email().max(200).optional(),
    /** Which channels order updates arrive on. WhatsApp is sent only after the customer switches it on. */
    notifications: z
      .object({ sms: z.boolean().optional(), email: z.boolean().optional(), whatsapp: z.boolean().optional() })
      .refine((n) => n.sms !== undefined || n.email !== undefined || n.whatsapp !== undefined, "Nothing to update")
      .optional(),
  })
  .refine((b) => b.name !== undefined || b.email !== undefined || b.notifications !== undefined, "Nothing to update");
export const setPasswordBody = z.object({
  password: z.string().min(10, "Use at least 10 characters").max(200),
});
