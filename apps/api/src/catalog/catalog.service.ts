import { Injectable, NotFoundException } from "@nestjs/common";
import { Gender, Prisma } from "@prisma/client";
import { availableQty, isBuyable, OfferLike, pickBuyBox, toFils } from "@looma/shared";
import { PrismaService } from "../prisma/prisma.service";
import { ListProductsQuery } from "./catalog.dto";

const offerInclude = {
  seller: { select: { slug: true, businessName: true, status: true, isLooma: true, rating: true } },
} as const;
type OfferRow = Prisma.OfferGetPayload<{ include: typeof offerInclude }>;
type Offer = OfferRow & OfferLike;

/** Flattens a DB offer into the shape the buy-box rule works on. */
function toLike(o: OfferRow): Offer {
  return { ...o, sellerStatus: o.seller.status, sellerIsLooma: o.seller.isLooma, sellerRating: o.seller.rating };
}

function publicOffer(o: Offer) {
  return {
    offerId: o.id,
    seller: { slug: o.seller.slug, name: o.seller.businessName, isLooma: o.seller.isLooma, rating: o.seller.rating },
    priceFils: o.priceFils,
    wasPriceFils: o.wasPriceFils,
    available: isBuyable(o) ? availableQty(o) : 0,
    express: o.express,
  };
}

@Injectable()
export class CatalogService {
  constructor(private readonly db: PrismaService) {}

  async listBrands() {
    const rows = await this.db.brand.findMany({
      orderBy: { name: "asc" },
      include: { _count: { select: { products: { where: { isPublished: true } } } } },
    });
    return rows.map((b) => ({
      slug: b.slug,
      name: b.name,
      tagline: b.tagline,
      logoUrl: b.logoUrl,
      productCount: b._count.products,
    }));
  }

  async listCategories() {
    const rows = await this.db.category.findMany({
      orderBy: { sortOrder: "asc" },
      include: { parent: { select: { slug: true } }, _count: { select: { products: { where: { isPublished: true } } } } },
    });
    return rows.map((c) => ({
      slug: c.slug,
      name: c.name,
      parentSlug: c.parent?.slug ?? null,
      productCount: c._count.products,
    }));
  }

  async getSeller(slug: string) {
    const s = await this.db.seller.findUnique({ where: { slug } });
    if (!s || s.status !== "APPROVED") throw new NotFoundException("Seller not found");
    const productCount = await this.db.product.count({
      where: { isPublished: true, variants: { some: { offers: { some: { sellerId: s.id, status: "ACTIVE" } } } } },
    });
    return { slug: s.slug, name: s.businessName, isLooma: s.isLooma, rating: s.rating, productCount };
  }

  /**
   * Product listing. Offer-level filters (size, price, sale, express, seller) interact with each
   * other, so they are applied in memory on the already narrowed product set. Fine for the launch
   * catalog; full-text search and large-scale filtering move to Meilisearch.
   */
  async listProducts(q: ListProductsQuery) {
    const where: Prisma.ProductWhereInput = { isPublished: true };
    if (q.q) where.title = { contains: q.q, mode: "insensitive" };
    if (q.gender) where.gender = { in: q.gender.map((g) => g.toUpperCase() as Gender) };
    if (q.category) where.category = { slug: { in: q.category } };
    if (q.brand) where.brand = { slug: { in: q.brand } };
    if (q.slug) where.slug = { in: q.slug };

    const rows = await this.db.product.findMany({
      where,
      include: {
        brand: { select: { slug: true, name: true } },
        category: { select: { slug: true, name: true } },
        variants: { include: { offers: { include: offerInclude } } },
      },
    });

    const minFils = q.minPrice !== undefined ? toFils(q.minPrice) : undefined;
    const maxFils = q.maxPrice !== undefined ? toFils(q.maxPrice) : undefined;

    const items = rows.flatMap((p) => {
      const variants = q.size ? p.variants.filter((v) => q.size!.includes(v.size)) : p.variants;
      let offers = variants.flatMap((v) => v.offers.map(toLike));
      if (q.seller) offers = offers.filter((o) => q.seller!.includes(o.seller.slug));
      if (q.express) offers = offers.filter((o) => o.express);

      const buyBox = pickBuyBox(offers);
      if (!buyBox) return [];
      if (minFils !== undefined && buyBox.priceFils < minFils) return [];
      if (maxFils !== undefined && buyBox.priceFils > maxFils) return [];
      if (q.sale && !(buyBox.wasPriceFils && buyBox.wasPriceFils > buyBox.priceFils)) return [];

      const buyable = offers.filter(isBuyable);
      const sizesInStock = [
        ...new Set(p.variants.filter((v) => v.offers.some((o) => isBuyable(toLike(o)))).map((v) => v.size)),
      ];
      return [
        {
          slug: p.slug,
          title: p.title,
          gender: p.gender,
          brand: p.brand,
          category: p.category,
          images: p.images,
          colour: p.variants[0]?.colour ?? null,
          priceFils: buyBox.priceFils,
          wasPriceFils: buyBox.wasPriceFils,
          buyBoxSeller: buyBox.seller.slug,
          sellerCount: new Set(buyable.map((o) => o.sellerId)).size,
          express: buyable.some((o) => o.express),
          sizesInStock,
          createdAt: p.createdAt,
        },
      ];
    });

    items.sort((a, b) =>
      q.sort === "price_asc"
        ? a.priceFils - b.priceFils
        : q.sort === "price_desc"
          ? b.priceFils - a.priceFils
          : b.createdAt.getTime() - a.createdAt.getTime() || a.slug.localeCompare(b.slug),
    );

    const start = (q.page - 1) * q.limit;
    return {
      total: items.length,
      page: q.page,
      limit: q.limit,
      items: items.slice(start, start + q.limit).map(({ createdAt: _c, ...rest }) => rest),
    };
  }

  async getProduct(slug: string) {
    const p = await this.db.product.findFirst({
      where: { slug, isPublished: true },
      include: {
        brand: { select: { slug: true, name: true } },
        category: { select: { slug: true, name: true } },
        variants: { include: { offers: { include: offerInclude } }, orderBy: { size: "asc" } },
      },
    });
    if (!p) throw new NotFoundException("Product not found");

    const productBuyBox = pickBuyBox(p.variants.flatMap((v) => v.offers.map(toLike)));

    return {
      slug: p.slug,
      title: p.title,
      description: p.description,
      gender: p.gender,
      brand: p.brand,
      category: p.category,
      images: p.images,
      sizeChart: p.sizeChart,
      buyBox: productBuyBox ? publicOffer(productBuyBox) : null,
      variants: p.variants.map((v) => {
        const offers = v.offers.map(toLike).sort((a, b) => a.priceFils - b.priceFils);
        const bb = pickBuyBox(offers);
        return {
          variantId: v.id,
          sku: v.sku,
          colour: v.colour,
          size: v.size,
          inStock: !!bb,
          buyBox: bb ? publicOffer(bb) : null,
          offers: offers.filter(isBuyable).map(publicOffer),
        };
      }),
    };
  }
}
