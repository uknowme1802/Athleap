import { z } from "zod";
import { normalizeUaeMobile } from "@looma/shared";

/** Most saved addresses per customer. */
export const MAX_ADDRESSES = 10;

export const EMIRATES = [
  "Abu Dhabi",
  "Dubai",
  "Sharjah",
  "Ajman",
  "Umm Al Quwain",
  "Ras Al Khaimah",
  "Fujairah",
] as const;

const text = (max: number) => z.string().trim().min(1).max(max);

const phone = z.string().transform((s, ctx) => {
  const n = normalizeUaeMobile(s);
  if (!n) ctx.addIssue({ code: "custom", message: "Enter a valid UAE mobile number" });
  return n ?? "";
});

const fields = {
  label: text(40),
  fullName: text(100),
  phone,
  emirate: z.enum(EMIRATES),
  area: text(100),
  building: text(150),
  flat: text(50),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
};

/** Latitude and longitude only make sense as a pair. */
const pairedCoords = (b: { latitude?: number | null; longitude?: number | null }) =>
  (b.latitude === undefined || b.latitude === null) === (b.longitude === undefined || b.longitude === null);
const coordsMessage = { message: "Send latitude and longitude together", path: ["latitude"] };

export const createAddressBody = z
  .object({
    label: fields.label.nullish(),
    fullName: fields.fullName,
    phone: fields.phone,
    emirate: fields.emirate,
    area: fields.area,
    building: fields.building,
    flat: fields.flat.nullish(),
    latitude: fields.latitude.nullish(),
    longitude: fields.longitude.nullish(),
    isDefault: z.boolean().optional(),
  })
  .refine(pairedCoords, coordsMessage);

/** Optional text fields can be cleared by sending null. isDefault can only be turned on. */
export const updateAddressBody = z
  .object({
    label: fields.label.nullable().optional(),
    fullName: fields.fullName.optional(),
    phone: fields.phone.optional(),
    emirate: fields.emirate.optional(),
    area: fields.area.optional(),
    building: fields.building.optional(),
    flat: fields.flat.nullable().optional(),
    latitude: fields.latitude.nullable().optional(),
    longitude: fields.longitude.nullable().optional(),
    isDefault: z.literal(true).optional(),
  })
  .refine((b) => Object.keys(b).length > 0, "Nothing to update")
  .refine(pairedCoords, coordsMessage);

export type CreateAddress = z.infer<typeof createAddressBody>;
export type UpdateAddress = z.infer<typeof updateAddressBody>;
