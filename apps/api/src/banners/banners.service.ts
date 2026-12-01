import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { Banner } from "@prisma/client";
import { z } from "zod";
import { PrismaService } from "../prisma/prisma.service";

/** A site path ("/shop?sale=1") or an https address. Anything else (javascript:, data:) is refused. */
const link = z
  .string()
  .trim()
  .max(500)
  .refine((v) => (v.startsWith("/") && !v.startsWith("//")) || /^https:\/\//i.test(v), "Use a path like /shop or an https:// address");
/** An uploaded image path or an https address. */
const image = z
  .string()
  .trim()
  .max(500)
  .refine(
    (v) => (v.startsWith("/") && !v.startsWith("//")) || /^https:\/\//i.test(v) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//i.test(v),
    "Use an uploaded picture or an https:// address",
  );
const date = z.string().datetime({ offset: true }).transform((s) => new Date(s));

const fields = z.object({
  title: z.string().trim().min(1).max(120),
  subtitle: z.string().trim().max(240).nullable().optional(),
  imageUrl: image.nullable().optional(),
  linkUrl: link.nullable().optional(),
  linkLabel: z.string().trim().max(40).nullable().optional(),
  placement: z.enum(["HERO", "STRIP"]),
  sortOrder: z.number().int().min(0).max(1000).optional(),
  isActive: z.boolean().optional(),
  startsAt: date.nullable().optional(),
  endsAt: date.nullable().optional(),
});
export const createBannerBody = fields;
export const updateBannerBody = fields.partial();

function checkDates(startsAt?: Date | null, endsAt?: Date | null) {
  if (startsAt && endsAt && endsAt <= startsAt) throw new BadRequestException("The end date must be after the start date");
}

/** Empty strings from a form count as "not set". */
function blank<T extends { subtitle?: string | null; imageUrl?: string | null; linkUrl?: string | null; linkLabel?: string | null }>(i: T): T {
  const out = { ...i };
  for (const k of ["subtitle", "imageUrl", "linkUrl", "linkLabel"] as const) if (out[k] === "") out[k] = null;
  return out;
}

export function bannerView(b: Banner) {
  return {
    id: b.id,
    title: b.title,
    subtitle: b.subtitle,
    imageUrl: b.imageUrl,
    linkUrl: b.linkUrl,
    linkLabel: b.linkLabel,
    placement: b.placement,
    sortOrder: b.sortOrder,
    isActive: b.isActive,
    startsAt: b.startsAt,
    endsAt: b.endsAt,
  };
}

@Injectable()
export class BannersService {
  constructor(private readonly db: PrismaService) {}

  /** What the home page shows: switched on and inside their dates. */
  async live(now = new Date()) {
    const rows = await this.db.banner.findMany({
      where: {
        isActive: true,
        AND: [{ OR: [{ startsAt: null }, { startsAt: { lte: now } }] }, { OR: [{ endsAt: null }, { endsAt: { gt: now } }] }],
      },
      orderBy: [{ sortOrder: "asc" }, { createdAt: "desc" }],
    });
    return rows.map((b) => ({
      id: b.id,
      title: b.title,
      subtitle: b.subtitle,
      imageUrl: b.imageUrl,
      linkUrl: b.linkUrl,
      linkLabel: b.linkLabel,
      placement: b.placement,
    }));
  }

  async list() {
    const rows = await this.db.banner.findMany({ orderBy: [{ placement: "asc" }, { sortOrder: "asc" }, { createdAt: "desc" }] });
    return rows.map(bannerView);
  }

  async create(adminId: string, raw: z.infer<typeof createBannerBody>) {
    const input = blank(raw);
    checkDates(input.startsAt, input.endsAt);
    const b = await this.db.$transaction(async (tx) => {
      const created = await tx.banner.create({
        data: {
          title: input.title,
          subtitle: input.subtitle ?? null,
          imageUrl: input.imageUrl ?? null,
          linkUrl: input.linkUrl ?? null,
          linkLabel: input.linkLabel ?? null,
          placement: input.placement,
          sortOrder: input.sortOrder ?? 0,
          isActive: input.isActive ?? true,
          startsAt: input.startsAt ?? null,
          endsAt: input.endsAt ?? null,
        },
      });
      await tx.auditLog.create({ data: { actorId: adminId, action: "banner.created", entityType: "Banner", entityId: created.id, after: { title: created.title, placement: created.placement } } });
      return created;
    });
    return bannerView(b);
  }

  async update(adminId: string, id: string, raw: z.infer<typeof updateBannerBody>) {
    const input = blank(raw);
    const current = await this.db.banner.findUnique({ where: { id } });
    if (!current) throw new NotFoundException("Banner not found");
    checkDates(input.startsAt === undefined ? current.startsAt : input.startsAt, input.endsAt === undefined ? current.endsAt : input.endsAt);
    const b = await this.db.$transaction(async (tx) => {
      const updated = await tx.banner.update({ where: { id }, data: input });
      await tx.auditLog.create({ data: { actorId: adminId, action: "banner.updated", entityType: "Banner", entityId: id, before: bannerView(current) as object, after: bannerView(updated) as object } });
      return updated;
    });
    return bannerView(b);
  }

  async remove(adminId: string, id: string) {
    const current = await this.db.banner.findUnique({ where: { id } });
    if (!current) throw new NotFoundException("Banner not found");
    await this.db.$transaction(async (tx) => {
      await tx.banner.delete({ where: { id } });
      await tx.auditLog.create({ data: { actorId: adminId, action: "banner.deleted", entityType: "Banner", entityId: id, before: { title: current.title } } });
    });
    return { ok: true };
  }
}
