import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { pickBuyBox } from "@looma/shared";
import { PrismaService } from "../prisma/prisma.service";
import { MAX_WISHLIST } from "./wishlist.dto";

const productSelect = {
  id: true,
  slug: true,
  title: true,
  images: true,
  isPublished: true,
  brand: { select: { slug: true, name: true } },
  variants: {
    select: {
      colour: true,
      offers: {
        select: {
          id: true,
          priceFils: true,
          wasPriceFils: true,
          stock: true,
          reserved: true,
          express: true,
          status: true,
          seller: { select: { status: true, isLooma: true, rating: true } },
        },
      },
    },
  },
} satisfies Prisma.ProductSelect;
type ProductRow = Prisma.ProductGetPayload<{ select: typeof productSelect }>;

/** Card shown for a saved product: live buy-box price, or no price when nothing can be bought. */
function card(p: ProductRow) {
  const offers = p.variants.flatMap((v) =>
    v.offers.map((o) => ({
      ...o,
      sellerStatus: o.seller.status,
      sellerIsLooma: o.seller.isLooma,
      sellerRating: o.seller.rating,
    })),
  );
  const buyBox = pickBuyBox(offers);
  return {
    slug: p.slug,
    title: p.title,
    brand: p.brand,
    image: p.images[0] ?? null,
    colour: p.variants[0]?.colour ?? null,
    inStock: buyBox !== null,
    priceFils: buyBox?.priceFils ?? null,
    wasPriceFils: buyBox?.wasPriceFils ?? null,
  };
}

@Injectable()
export class WishlistService {
  constructor(private readonly db: PrismaService) {}

  /** Saved products, most recently saved first. Unpublished products are hidden. */
  async list(userId: string) {
    const rows = await this.db.wishlistItem.findMany({
      where: { userId, product: { isPublished: true } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      include: { product: { select: productSelect } },
    });
    return { items: rows.map((r) => ({ ...card(r.product), savedAt: r.createdAt })) };
  }

  /** Saves a product. Saving one that is already saved changes nothing. */
  async add(userId: string, slug: string) {
    const product = await this.requirePublished(slug);
    const existing = await this.db.wishlistItem.findUnique({
      where: { userId_productId: { userId, productId: product.id } },
    });
    if (!existing) {
      if ((await this.db.wishlistItem.count({ where: { userId } })) >= MAX_WISHLIST) {
        throw new ConflictException("Your wishlist is full");
      }
      await this.db.wishlistItem.upsert({
        where: { userId_productId: { userId, productId: product.id } },
        create: { userId, productId: product.id },
        update: {},
      });
    }
    return this.list(userId);
  }

  /** Removes a product; removing one that is not saved is fine. */
  async remove(userId: string, slug: string) {
    await this.db.wishlistItem.deleteMany({ where: { userId, product: { slug } } });
  }

  /**
   * Folds a guest (browser-held) wishlist into the account after sign-in. Unknown or unpublished
   * products are skipped and reported; products already saved are left alone, so repeating the
   * call changes nothing. Stops adding once the wishlist is full.
   */
  async merge(userId: string, slugs: string[]) {
    const unique = [...new Set(slugs)];
    const products = await this.db.product.findMany({
      where: { slug: { in: unique }, isPublished: true },
      select: { id: true, slug: true },
    });
    const known = new Map(products.map((p) => [p.slug, p.id]));
    const saved = new Set(
      (await this.db.wishlistItem.findMany({ where: { userId }, select: { productId: true } })).map((i) => i.productId),
    );

    const skipped: string[] = [];
    let size = saved.size;
    for (const slug of unique) {
      const id = known.get(slug);
      if (!id) {
        skipped.push(slug);
        continue;
      }
      if (saved.has(id)) continue;
      if (size >= MAX_WISHLIST) {
        skipped.push(slug);
        continue;
      }
      await this.db.wishlistItem.upsert({
        where: { userId_productId: { userId, productId: id } },
        create: { userId, productId: id },
        update: {},
      });
      size++;
    }
    return { ...(await this.list(userId)), skipped };
  }

  private async requirePublished(slug: string) {
    const product = await this.db.product.findFirst({ where: { slug, isPublished: true }, select: { id: true } });
    if (!product) throw new NotFoundException("That product does not exist");
    return product;
  }
}
