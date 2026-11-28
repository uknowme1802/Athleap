import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from "@nestjs/common";
import { OfferStatus, Prisma, SellerStatus } from "@prisma/client";
import { z } from "zod";
import { PrismaService } from "../prisma/prisma.service";
import { SearchIndexer } from "../search/search.indexer";

const page = {
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
};

export const adminSellersQuery = z.object({
  status: z.enum(["PENDING", "APPROVED", "SUSPENDED", "REJECTED"]).optional(),
  ...page,
});
export const adminOffersQuery = z.object({
  status: z.enum(["PENDING_REVIEW", "ACTIVE", "PAUSED", "REJECTED"]).default("PENDING_REVIEW"),
  ...page,
});
export const adminBrandAuthQuery = z.object({ pending: z.enum(["true", "false"]).default("true"), ...page });
export const sellerStatusBody = z.object({
  status: z.enum(["APPROVED", "REJECTED", "SUSPENDED"]),
  commissionBps: z.number().int().min(0).max(5000).optional(),
});
export const reviewBody = z.object({
  decision: z.enum(["APPROVE", "REJECT"]),
  note: z.string().trim().max(500).optional(),
});

/** Which seller status changes are allowed. Anything else is a mistake worth refusing. */
const SELLER_TRANSITIONS: Record<SellerStatus, SellerStatus[]> = {
  PENDING: ["APPROVED", "REJECTED"],
  APPROVED: ["SUSPENDED"],
  SUSPENDED: ["APPROVED"],
  REJECTED: ["APPROVED"],
};

/**
 * What Athleap staff need to let sellers sell: approve sellers, approve their listings and brand
 * claims. The full admin panel is built in phase 3; these are the API calls it will use.
 */
@Injectable()
export class AdminService {
  private readonly log = new Logger(AdminService.name);

  constructor(
    private readonly db: PrismaService,
    private readonly search: SearchIndexer,
  ) {}

  async listSellers(q: { status?: SellerStatus; page: number; limit: number }) {
    const where: Prisma.SellerWhereInput = q.status ? { status: q.status } : {};
    const [total, rows] = await Promise.all([
      this.db.seller.count({ where }),
      this.db.seller.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "asc" }],
        skip: (q.page - 1) * q.limit,
        take: q.limit,
        include: { _count: { select: { offers: true } } },
      }),
    ]);
    return {
      total,
      page: q.page,
      limit: q.limit,
      items: rows.map((s) => ({
        id: s.id,
        slug: s.slug,
        businessName: s.businessName,
        tradeLicenceNo: s.tradeLicenceNo,
        vatNumber: s.vatNumber,
        status: s.status,
        commissionBps: s.commissionBps,
        offerCount: s._count.offers,
        createdAt: s.createdAt,
      })),
    };
  }

  async setSellerStatus(adminId: string, sellerId: string, input: { status: SellerStatus; commissionBps?: number }) {
    const seller = await this.db.seller.findUnique({ where: { id: sellerId } });
    if (!seller) throw new NotFoundException("Seller not found");
    if (seller.isLooma) throw new ConflictException("Athleap's own seller account cannot be changed here");
    if (!SELLER_TRANSITIONS[seller.status].includes(input.status)) {
      throw new ConflictException(`A ${seller.status.toLowerCase()} seller cannot be set to ${input.status.toLowerCase()}`);
    }
    const data: Prisma.SellerUpdateInput = { status: input.status };
    if (input.commissionBps !== undefined) data.commissionBps = input.commissionBps;
    if (input.status === "APPROVED" && (!seller.tradeLicenceNo || !seller.iban)) {
      throw new BadRequestException("The seller needs a trade licence number and a bank account (IBAN) before approval");
    }
    const updated = await this.db.seller.update({ where: { id: seller.id }, data });
    await this.audit(adminId, "seller.status_changed", "Seller", seller.id, { status: seller.status, commissionBps: seller.commissionBps }, {
      status: updated.status,
      commissionBps: updated.commissionBps,
    });
    // Suspending or approving a seller changes which offers can be bought.
    const offers = await this.db.offer.findMany({ where: { sellerId: seller.id }, select: { id: true } });
    await this.touchSearch(offers.map((o) => o.id));
    return { id: updated.id, slug: updated.slug, status: updated.status, commissionBps: updated.commissionBps };
  }

  async listOffers(q: { status: OfferStatus; page: number; limit: number }) {
    const where: Prisma.OfferWhereInput = { status: q.status };
    const [total, rows] = await Promise.all([
      this.db.offer.count({ where }),
      this.db.offer.findMany({
        where,
        orderBy: [{ createdAt: "asc" }, { id: "asc" }], // oldest first: first come, first reviewed
        skip: (q.page - 1) * q.limit,
        take: q.limit,
        include: {
          seller: { select: { slug: true, businessName: true, status: true } },
          variant: { include: { product: { include: { brand: { select: { slug: true, name: true } } } } } },
        },
      }),
    ]);
    return {
      total,
      page: q.page,
      limit: q.limit,
      items: rows.map((o) => ({
        id: o.id,
        status: o.status,
        priceFils: o.priceFils,
        wasPriceFils: o.wasPriceFils,
        stock: o.stock,
        express: o.express,
        sku: o.variant.sku,
        size: o.variant.size,
        colour: o.variant.colour,
        product: { slug: o.variant.product.slug, title: o.variant.product.title },
        brand: o.variant.product.brand,
        seller: o.seller,
        createdAt: o.createdAt,
      })),
    };
  }

  async reviewOffer(adminId: string, offerId: string, input: { decision: "APPROVE" | "REJECT"; note?: string }) {
    const to: OfferStatus = input.decision === "APPROVE" ? "ACTIVE" : "REJECTED";
    // Only a listing waiting for review can be decided; the condition also stops two reviewers clashing.
    const res = await this.db.offer.updateMany({ where: { id: offerId, status: "PENDING_REVIEW" }, data: { status: to } });
    if (res.count === 0) {
      const exists = await this.db.offer.findUnique({ where: { id: offerId }, select: { status: true } });
      if (!exists) throw new NotFoundException("Listing not found");
      throw new ConflictException(`This listing is already ${exists.status.toLowerCase().replace("_", " ")}`);
    }
    await this.audit(adminId, `offer.${input.decision === "APPROVE" ? "approved" : "rejected"}`, "Offer", offerId, { status: "PENDING_REVIEW" }, {
      status: to,
      note: input.note ?? null,
    });
    await this.touchSearch([offerId]);
    return { id: offerId, status: to };
  }

  async listBrandAuthorisations(q: { pending: "true" | "false"; page: number; limit: number }) {
    const where: Prisma.BrandAuthorisationWhereInput = q.pending === "true" ? { approvedAt: null } : { approvedAt: { not: null } };
    const [total, rows] = await Promise.all([
      this.db.brandAuthorisation.count({ where }),
      this.db.brandAuthorisation.findMany({
        where,
        orderBy: { id: "asc" },
        skip: (q.page - 1) * q.limit,
        take: q.limit,
        include: { brand: { select: { slug: true, name: true } }, seller: { select: { id: true, slug: true, businessName: true } } },
      }),
    ]);
    return {
      total,
      page: q.page,
      limit: q.limit,
      items: rows.map((a) => ({ id: a.id, brand: a.brand, seller: a.seller, evidenceUrl: a.evidenceUrl, approvedAt: a.approvedAt })),
    };
  }

  /** Approving lets the seller list the brand. Rejecting removes the request so they can ask again with better proof. */
  async reviewBrandAuthorisation(adminId: string, id: string, input: { decision: "APPROVE" | "REJECT"; note?: string }) {
    const a = await this.db.brandAuthorisation.findUnique({ where: { id } });
    if (!a) throw new NotFoundException("Request not found");
    if (a.approvedAt) throw new ConflictException("This brand request was already approved");
    if (input.decision === "APPROVE") await this.db.brandAuthorisation.update({ where: { id }, data: { approvedAt: new Date() } });
    else await this.db.brandAuthorisation.delete({ where: { id } });
    await this.audit(adminId, `brand_authorisation.${input.decision === "APPROVE" ? "approved" : "rejected"}`, "BrandAuthorisation", id, null, {
      brandId: a.brandId,
      sellerId: a.sellerId,
      note: input.note ?? null,
    });
    return { id, status: input.decision === "APPROVE" ? "APPROVED" : "REJECTED" };
  }

  private audit(actorId: string, action: string, entityType: string, entityId: string, before: unknown, after: unknown) {
    return this.db.auditLog.create({
      data: {
        actorId,
        action,
        entityType,
        entityId,
        before: (before ?? undefined) as Prisma.InputJsonValue | undefined,
        after: (after ?? undefined) as Prisma.InputJsonValue | undefined,
      },
    });
  }

  private async touchSearch(offerIds: string[]) {
    try {
      await this.search.queueOffers(offerIds);
    } catch (e) {
      this.log.warn(`Could not queue search update: ${e}`);
    }
  }
}
