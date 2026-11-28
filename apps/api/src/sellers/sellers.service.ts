import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import { OfferStatus, Prisma, Seller, SellerStaff } from "@prisma/client";
import { randomBytes } from "node:crypto";
import { PrismaService } from "../prisma/prisma.service";
import { SearchIndexer } from "../search/search.indexer";
import { parseCsv } from "./csv";
import { MAX_CSV_ROWS, OfferInput, parseOfferRow } from "./sellers.dto";

type Applicant = {
  businessName: string;
  tradeLicenceNo: string;
  vatNumber?: string;
  address?: string;
  bankName?: string;
  iban?: string;
};

const slugify = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || "seller";

/** AE070331234567890123456 -> AE07•••••••••••••••3456 so bank details are not shown in full. */
const maskIban = (iban: string | null) => (iban ? `${iban.slice(0, 4)}${"•".repeat(iban.length - 8)}${iban.slice(-4)}` : null);

const isUnique = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";

const offerView = (
  o: Prisma.OfferGetPayload<{ include: { variant: { include: { product: { include: { brand: true } } } } } }>,
) => ({
  id: o.id,
  status: o.status,
  priceFils: o.priceFils,
  wasPriceFils: o.wasPriceFils,
  stock: o.stock,
  reserved: o.reserved,
  express: o.express,
  sku: o.variant.sku,
  colour: o.variant.colour,
  size: o.variant.size,
  product: { slug: o.variant.product.slug, title: o.variant.product.title, brand: o.variant.product.brand.name },
  updatedAt: o.updatedAt,
});
const offerInclude = { variant: { include: { product: { include: { brand: true } } } } } as const;

export interface RowError {
  row: number;
  sku: string;
  error: string;
}

@Injectable()
export class SellersService {
  private readonly log = new Logger(SellersService.name);

  constructor(
    private readonly db: PrismaService,
    private readonly search: SearchIndexer,
  ) {}

  // ───────────────────────────── onboarding ─────────────────────────────

  /** A signed-in customer applies to sell. Athleap reviews the application before listings can go live. */
  async apply(userId: string, input: Applicant) {
    if (await this.db.sellerStaff.findFirst({ where: { userId } })) {
      throw new ConflictException("You already have a seller account or application");
    }
    const base = slugify(input.businessName);
    for (let attempt = 0; attempt < 5; attempt++) {
      const slug = attempt === 0 ? base : `${base}-${randomBytes(2).toString("hex")}`;
      try {
        const seller = await this.db.$transaction(async (tx) => {
          const s = await tx.seller.create({
            data: {
              slug,
              businessName: input.businessName,
              tradeLicenceNo: input.tradeLicenceNo,
              vatNumber: input.vatNumber,
              address: input.address,
              bankName: input.bankName,
              iban: input.iban,
              staff: { create: { userId, role: "OWNER" } },
            },
          });
          await tx.user.updateMany({ where: { id: userId, role: "CUSTOMER" }, data: { role: "SELLER_STAFF" } });
          await tx.auditLog.create({
            data: { actorId: userId, action: "seller.applied", entityType: "Seller", entityId: s.id, after: { slug, status: s.status } },
          });
          return s;
        });
        return this.sellerView(seller, "OWNER");
      } catch (e) {
        if (isUnique(e) && String((e as Prisma.PrismaClientKnownRequestError).meta?.target).includes("slug")) continue;
        if (isUnique(e)) throw new ConflictException("You already have a seller account or application");
        throw e;
      }
    }
    throw new ConflictException("Could not create a unique store address. Please try a slightly different name.");
  }

  async me(userId: string) {
    const { seller, staff } = await this.staffSeller(userId);
    const [counts, auths] = await Promise.all([
      this.db.offer.groupBy({ by: ["status"], where: { sellerId: seller.id }, _count: true }),
      this.db.brandAuthorisation.findMany({ where: { sellerId: seller.id }, include: { brand: { select: { slug: true, name: true } } } }),
    ]);
    return {
      ...this.sellerView(seller, staff.role),
      offerCounts: Object.fromEntries(counts.map((c) => [c.status, c._count])),
      brandAuthorisations: auths.map((a) => ({
        id: a.id,
        brand: a.brand,
        status: a.approvedAt ? "APPROVED" : "PENDING",
        evidenceUrl: a.evidenceUrl,
      })),
    };
  }

  private sellerView(s: Seller, role: string) {
    return {
      slug: s.slug,
      businessName: s.businessName,
      status: s.status,
      isLooma: s.isLooma,
      commissionBps: s.commissionBps,
      tradeLicenceNo: s.tradeLicenceNo,
      vatNumber: s.vatNumber,
      address: s.address,
      bankName: s.bankName,
      iban: maskIban(s.iban),
      role,
    };
  }

  /** The seller account the signed-in user works for. */
  async staffSeller(userId: string): Promise<{ seller: Seller; staff: SellerStaff }> {
    const staff = await this.db.sellerStaff.findFirst({ where: { userId }, include: { seller: true }, orderBy: { id: "asc" } });
    if (!staff) throw new ForbiddenException("You do not have a seller account. Apply to sell first.");
    const { seller, ...rest } = staff;
    return { seller, staff: rest };
  }

  /** Same, but the seller must be approved: only approved sellers can list. */
  private async activeSeller(userId: string) {
    const { seller } = await this.staffSeller(userId);
    if (seller.status === "PENDING") throw new ForbiddenException("Your seller application is still being reviewed");
    if (seller.status !== "APPROVED") throw new ForbiddenException("Your seller account is not active. Please contact Athleap.");
    return seller;
  }

  // ───────────────────────────── brand authorisation ─────────────────────────────

  async requestBrandAuthorisation(userId: string, input: { brandSlug: string; evidenceUrl?: string }) {
    const seller = await this.activeSeller(userId);
    const brand = await this.db.brand.findUnique({ where: { slug: input.brandSlug } });
    if (!brand) throw new NotFoundException("That brand does not exist");
    try {
      const a = await this.db.brandAuthorisation.create({
        data: { brandId: brand.id, sellerId: seller.id, evidenceUrl: input.evidenceUrl },
      });
      return { id: a.id, brand: { slug: brand.slug, name: brand.name }, status: "PENDING" as const };
    } catch (e) {
      if (isUnique(e)) throw new ConflictException("You have already asked to sell this brand");
      throw e;
    }
  }

  // ───────────────────────────── listings ─────────────────────────────

  /** Finds catalog variants (by SKU, barcode, product or brand name) a seller can attach an offer to. */
  async searchCatalog(userId: string, q: string) {
    const { seller } = await this.staffSeller(userId);
    const variants = await this.db.variant.findMany({
      where: {
        product: { isPublished: true },
        OR: [
          { sku: { equals: q, mode: "insensitive" } },
          { barcode: q },
          { product: { title: { contains: q, mode: "insensitive" } } },
          { product: { brand: { name: { contains: q, mode: "insensitive" } } } },
        ],
      },
      include: { product: { include: { brand: true } }, offers: { where: { sellerId: seller.id } } },
      orderBy: [{ product: { title: "asc" } }, { size: "asc" }],
      take: 30,
    });
    return {
      items: variants.map((v) => ({
        sku: v.sku,
        barcode: v.barcode,
        colour: v.colour,
        size: v.size,
        product: { slug: v.product.slug, title: v.product.title, brand: v.product.brand.name },
        myOffer: v.offers[0]
          ? { id: v.offers[0].id, status: v.offers[0].status, priceFils: v.offers[0].priceFils, stock: v.offers[0].stock }
          : null,
      })),
    };
  }

  async listOffers(userId: string, q: { status?: OfferStatus; q?: string; page: number; limit: number }) {
    const { seller } = await this.staffSeller(userId);
    const where: Prisma.OfferWhereInput = {
      sellerId: seller.id,
      ...(q.status ? { status: q.status } : {}),
      ...(q.q
        ? {
            variant: {
              OR: [
                { sku: { contains: q.q, mode: "insensitive" } },
                { product: { title: { contains: q.q, mode: "insensitive" } } },
              ],
            },
          }
        : {}),
    };
    const [total, rows] = await Promise.all([
      this.db.offer.count({ where }),
      this.db.offer.findMany({
        where,
        include: offerInclude,
        orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
        skip: (q.page - 1) * q.limit,
        take: q.limit,
      }),
    ]);
    return { total, page: q.page, limit: q.limit, items: rows.map(offerView) };
  }

  /** Lists a seller's offer on a catalog variant. Fails if they already have one (use update instead). */
  async createOffer(userId: string, input: OfferInput) {
    const seller = await this.activeSeller(userId);
    const variant = await this.db.variant.findFirst({
      where: { sku: input.sku, product: { isPublished: true } },
      include: { product: { select: { id: true, brandId: true } } },
    });
    if (!variant) throw new NotFoundException(`No catalog item has the SKU ${input.sku}`);
    if (!(await this.mayListBrand(seller, variant.product.brandId))) {
      throw new ForbiddenException("You are not approved to sell this brand yet. Request brand approval first.");
    }
    try {
      const { offer } = await this.writeOffer(seller, variant, input, userId);
      return this.getOffer(offer.id);
    } catch (e) {
      if (e instanceof ExistingOffer) throw new ConflictException("You already list this item. Update that listing instead.");
      throw e;
    }
  }

  async updateOffer(
    userId: string,
    offerId: string,
    patch: { priceFils?: number; wasPriceFils?: number | null; stock?: number; express?: boolean; status?: "ACTIVE" | "PAUSED" },
  ) {
    const seller = await this.activeSeller(userId);
    const offer = await this.db.offer.findFirst({ where: { id: offerId, sellerId: seller.id } });
    if (!offer) throw new NotFoundException("Listing not found");

    const price = patch.priceFils ?? offer.priceFils;
    const was = patch.wasPriceFils === undefined ? offer.wasPriceFils : patch.wasPriceFils;
    if (was != null && was <= price) {
      throw new BadRequestException({
        message: "Invalid request",
        errors: [{ field: "wasPriceFils", message: "The original price must be higher than the selling price" }],
      });
    }

    const data: Prisma.OfferUpdateManyMutationInput = {};
    if (patch.priceFils !== undefined) data.priceFils = patch.priceFils;
    if (patch.wasPriceFils !== undefined) data.wasPriceFils = patch.wasPriceFils;
    if (patch.stock !== undefined) data.stock = patch.stock;
    if (patch.express !== undefined) data.express = patch.express;

    if (patch.status) {
      const ok =
        patch.status === offer.status ||
        (patch.status === "PAUSED" && offer.status === "ACTIVE") ||
        (patch.status === "ACTIVE" && offer.status === "PAUSED");
      if (!ok) {
        throw new ConflictException(
          offer.status === "PENDING_REVIEW"
            ? "This listing is waiting for Athleap to review it"
            : offer.status === "REJECTED"
              ? "This listing was rejected. Edit it to send it for review again."
              : `A ${offer.status.toLowerCase()} listing cannot be set to ${patch.status.toLowerCase()}`,
        );
      }
      data.status = patch.status;
    } else if (offer.status === "REJECTED") {
      data.status = "PENDING_REVIEW"; // editing a rejected listing sends it back for review
    }

    // The stock condition keeps a seller from dropping stock below what customers are checking out with.
    const updated = await this.db.offer.updateMany({
      where: { id: offer.id, sellerId: seller.id, ...(patch.stock !== undefined ? { reserved: { lte: patch.stock } } : {}) },
      data,
    });
    if (updated.count === 0) {
      throw new ConflictException(
        `Stock cannot go below the ${offer.reserved} units customers are checking out right now. Try again in a few minutes.`,
      );
    }
    await this.db.auditLog.create({
      data: {
        actorId: userId,
        action: "offer.updated",
        entityType: "Offer",
        entityId: offer.id,
        before: { priceFils: offer.priceFils, wasPriceFils: offer.wasPriceFils, stock: offer.stock, express: offer.express, status: offer.status },
        after: data as Prisma.InputJsonValue,
      },
    });
    await this.touchSearch([offer.variantId]);
    return this.getOffer(offer.id);
  }

  private async getOffer(id: string) {
    return offerView(await this.db.offer.findUniqueOrThrow({ where: { id }, include: offerInclude }));
  }

  // ───────────────────────────── bulk upload ─────────────────────────────

  /**
   * Creates or updates many offers from a CSV with the columns
   * `sku, price_aed, stock` and optionally `was_price_aed, express`.
   * Rows are independent: good rows are saved and bad rows are reported with their line number.
   */
  async bulkUpsert(userId: string, csv: string) {
    const seller = await this.activeSeller(userId);

    let rows: Record<string, string>[];
    try {
      rows = parseCsv(csv);
    } catch (e) {
      throw new BadRequestException(`The file could not be read: ${(e as Error).message}`);
    }
    if (rows.length === 0) throw new BadRequestException("The file has no rows");
    if (rows.length > MAX_CSV_ROWS) throw new BadRequestException(`Upload at most ${MAX_CSV_ROWS} rows at a time`);
    const missing = ["sku", "price_aed", "stock"].filter((c) => !(c in rows[0]));
    if (missing.length) throw new BadRequestException(`The file is missing these columns: ${missing.join(", ")}`);

    const errors: RowError[] = [];
    const parsed: { row: number; input: OfferInput }[] = [];
    const seen = new Set<string>();
    rows.forEach((r, i) => {
      const row = i + 2; // the header is line 1
      const p = parseOfferRow(r);
      if (!p.ok) return void errors.push({ row, sku: r["sku"] ?? "", error: p.error });
      const key = p.value.sku.toLowerCase();
      if (seen.has(key)) return void errors.push({ row, sku: p.value.sku, error: "This SKU appears more than once in the file" });
      seen.add(key);
      parsed.push({ row, input: p.value });
    });

    const variants = await this.db.variant.findMany({
      where: { sku: { in: parsed.map((p) => p.input.sku) }, product: { isPublished: true } },
      include: { product: { select: { id: true, brandId: true } } },
    });
    const bySku = new Map(variants.map((v) => [v.sku.toLowerCase(), v]));
    const authorised = new Set(
      seller.isLooma
        ? []
        : (await this.db.brandAuthorisation.findMany({ where: { sellerId: seller.id, approvedAt: { not: null } } })).map((a) => a.brandId),
    );

    let created = 0;
    let updated = 0;
    const touched: string[] = [];
    for (const { row, input } of parsed) {
      const variant = bySku.get(input.sku.toLowerCase());
      if (!variant) {
        errors.push({ row, sku: input.sku, error: "No catalog item has this SKU" });
        continue;
      }
      if (!seller.isLooma && !authorised.has(variant.product.brandId)) {
        errors.push({ row, sku: input.sku, error: "You are not approved to sell this brand" });
        continue;
      }
      try {
        const r = await this.writeOffer(seller, variant, { ...input, sku: variant.sku }, userId, { upsert: true });
        r.created ? created++ : updated++;
        touched.push(variant.id);
      } catch (e) {
        if (e instanceof StockBelowReserved) errors.push({ row, sku: input.sku, error: e.message });
        else throw e;
      }
    }
    await this.touchSearch(touched);
    errors.sort((a, b) => a.row - b.row);
    return { total: rows.length, created, updated, failed: errors.length, errors };
  }

  // ───────────────────────────── shared ─────────────────────────────

  private async mayListBrand(seller: Seller, brandId: string) {
    if (seller.isLooma) return true;
    const a = await this.db.brandAuthorisation.findUnique({ where: { brandId_sellerId: { brandId, sellerId: seller.id } } });
    return !!a?.approvedAt;
  }

  /**
   * Creates the seller's offer on a variant, or with `upsert` updates the existing one. New offers
   * from approved third-party sellers wait for review; Athleap's own stock goes live straight away.
   */
  private async writeOffer(
    seller: Seller,
    variant: { id: string },
    input: OfferInput,
    actorId: string,
    opts: { upsert?: boolean } = {},
  ): Promise<{ offer: { id: string }; created: boolean }> {
    const data = {
      priceFils: input.priceFils,
      wasPriceFils: input.wasPriceFils ?? null,
      stock: input.stock,
      express: input.express,
    };
    const existing = await this.db.offer.findUnique({
      where: { variantId_sellerId: { variantId: variant.id, sellerId: seller.id } },
    });

    if (existing) {
      if (!opts.upsert) throw new ExistingOffer();
      const res = await this.db.offer.updateMany({
        where: { id: existing.id, reserved: { lte: input.stock } },
        data: { ...data, ...(existing.status === "REJECTED" ? { status: "PENDING_REVIEW" as const } : {}) },
      });
      if (res.count === 0) {
        throw new StockBelowReserved(`Stock cannot go below the ${existing.reserved} units customers are checking out right now`);
      }
      await this.db.auditLog.create({
        data: {
          actorId,
          action: "offer.updated",
          entityType: "Offer",
          entityId: existing.id,
          before: { priceFils: existing.priceFils, wasPriceFils: existing.wasPriceFils, stock: existing.stock, express: existing.express },
          after: data,
        },
      });
      return { offer: existing, created: false };
    }

    try {
      const offer = await this.db.offer.create({
        data: {
          ...data,
          variantId: variant.id,
          sellerId: seller.id,
          status: seller.isLooma ? "ACTIVE" : "PENDING_REVIEW",
        },
      });
      await this.db.auditLog.create({
        data: { actorId, action: "offer.created", entityType: "Offer", entityId: offer.id, after: { ...data, status: offer.status } },
      });
      await this.touchSearch([variant.id]);
      return { offer, created: true };
    } catch (e) {
      // Someone (or a double click) created it a moment ago.
      if (isUnique(e)) {
        if (!opts.upsert) throw new ExistingOffer();
        return this.writeOffer(seller, variant, input, actorId, opts);
      }
      throw e;
    }
  }

  private async touchSearch(variantIds: string[]) {
    try {
      await this.search.queueVariants(variantIds);
    } catch (e) {
      this.log.warn(`Could not queue search update: ${e}`);
    }
  }
}

class ExistingOffer extends Error {}
class StockBelowReserved extends Error {}
