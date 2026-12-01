import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { availableQty, isBuyable } from "@looma/shared";
import { PrismaService } from "../prisma/prisma.service";
import { MAX_CART_LINES, MAX_LINE_QTY } from "./cart.dto";

const offerSelect = {
  id: true,
  priceFils: true,
  wasPriceFils: true,
  stock: true,
  reserved: true,
  express: true,
  status: true,
  seller: { select: { slug: true, businessName: true, status: true, isLooma: true } },
  variant: {
    select: {
      id: true,
      colour: true,
      size: true,
      images: true,
      product: { select: { slug: true, title: true, images: true, isPublished: true, brand: { select: { name: true } }, category: { select: { slug: true } } } },
    },
  },
} satisfies Prisma.OfferSelect;
type OfferRow = Prisma.OfferGetPayload<{ select: typeof offerSelect }>;

/** Why a line cannot be checked out right now. */
type LineIssue = "UNAVAILABLE" | "LOW_STOCK";

function isPurchasable(o: OfferRow): boolean {
  return (
    o.variant.product.isPublished &&
    isBuyable({ ...o, sellerStatus: o.seller.status, sellerIsLooma: o.seller.isLooma, sellerRating: null })
  );
}

@Injectable()
export class CartService {
  constructor(private readonly db: PrismaService) {}

  /** The signed-in customer's cart, priced from the live offers. */
  async get(userId: string) {
    const cart = await this.db.cart.findUnique({
      where: { userId },
      include: { items: { orderBy: { id: "asc" }, include: { offer: { select: offerSelect } } } },
    });
    return this.view((cart?.items ?? []).map((i) => ({ offer: i.offer, quantity: i.quantity })));
  }

  /**
   * Prices a cart held in the visitor's browser, so guests see live prices and stock before they
   * sign in. Unknown offers are left out and reported. Nothing is stored.
   */
  async preview(items: { offerId: string; quantity: number }[]) {
    const wanted = new Map<string, number>();
    for (const g of items) wanted.set(g.offerId, Math.max(wanted.get(g.offerId) ?? 0, g.quantity));
    const rows = await this.db.offer.findMany({ where: { id: { in: [...wanted.keys()] } }, select: offerSelect });
    const byId = new Map(rows.map((o) => [o.id, o]));
    const skipped = [...wanted.keys()].filter((id) => !byId.has(id));
    const lines = [...wanted].flatMap(([id, quantity]) => (byId.has(id) ? [{ offer: byId.get(id)!, quantity }] : []));
    return { ...this.view(lines), skipped };
  }

  private view(items: { offer: OfferRow; quantity: number }[]) {
    const lines = items.map((i) => {
      const o = i.offer;
      const available = isPurchasable(o) ? availableQty(o) : 0;
      let issue: LineIssue | null = null;
      if (available === 0) issue = "UNAVAILABLE";
      else if (i.quantity > available) issue = "LOW_STOCK";
      const image = o.variant.images[0] ?? o.variant.product.images[0] ?? null;
      return {
        offerId: o.id,
        quantity: i.quantity,
        available,
        issue,
        priceFils: o.priceFils,
        wasPriceFils: o.wasPriceFils,
        lineTotalFils: o.priceFils * i.quantity,
        express: o.express,
        seller: { slug: o.seller.slug, name: o.seller.businessName, isLooma: o.seller.isLooma },
        product: {
          slug: o.variant.product.slug,
          title: o.variant.product.title,
          brand: o.variant.product.brand.name,
          category: o.variant.product.category.slug,
          colour: o.variant.colour,
          size: o.variant.size,
          image,
        },
      };
    });
    const ok = lines.filter((l) => l.issue === null);
    return {
      lines,
      itemCount: lines.reduce((n, l) => n + l.quantity, 0),
      // Only lines that can be bought as they stand count towards the total.
      subtotalFils: ok.reduce((n, l) => n + l.lineTotalFils, 0),
      hasIssues: ok.length !== lines.length,
    };
  }

  /** Adds units of an offer; adding one already in the cart increases its quantity. */
  async addItem(userId: string, offerId: string, quantity: number) {
    const offer = await this.requirePurchasable(offerId);
    const cart = await this.db.cart.upsert({ where: { userId }, create: { userId }, update: {} });
    const existing = await this.db.cartItem.findUnique({ where: { cartId_offerId: { cartId: cart.id, offerId } } });
    const target = (existing?.quantity ?? 0) + quantity;
    this.assertQty(offer, target);
    if (!existing) await this.assertRoomForNewLine(cart.id);
    await this.db.cartItem.upsert({
      where: { cartId_offerId: { cartId: cart.id, offerId } },
      create: { cartId: cart.id, offerId, quantity: target },
      update: { quantity: target },
    });
    return this.get(userId);
  }

  async setQuantity(userId: string, offerId: string, quantity: number) {
    const item = await this.findItem(userId, offerId);
    this.assertQty(await this.requirePurchasable(offerId), quantity);
    await this.db.cartItem.update({ where: { id: item.id }, data: { quantity } });
    return this.get(userId);
  }

  async removeItem(userId: string, offerId: string) {
    const item = await this.findItem(userId, offerId);
    await this.db.cartItem.delete({ where: { id: item.id } });
    return this.get(userId);
  }

  async clear(userId: string) {
    await this.db.cartItem.deleteMany({ where: { cart: { userId } } });
  }

  /**
   * Folds a guest (browser-held) cart into the account cart after sign-in.
   * For each offer the larger of the two quantities wins, so repeating the call changes nothing.
   * Offers that are gone or unbuyable are skipped and reported; quantities are capped to stock.
   */
  async merge(userId: string, guest: { offerId: string; quantity: number }[]) {
    const wanted = new Map<string, number>();
    for (const g of guest) wanted.set(g.offerId, Math.max(wanted.get(g.offerId) ?? 0, g.quantity));

    const offers = await this.db.offer.findMany({ where: { id: { in: [...wanted.keys()] } }, select: offerSelect });
    const byId = new Map(offers.map((o) => [o.id, o]));
    const cart = await this.db.cart.upsert({ where: { userId }, create: { userId }, update: {} });
    const current = new Map(
      (await this.db.cartItem.findMany({ where: { cartId: cart.id } })).map((i) => [i.offerId, i.quantity]),
    );

    const skipped: string[] = [];
    const adjusted: string[] = [];
    let lines = current.size;
    for (const [offerId, qty] of wanted) {
      const offer = byId.get(offerId);
      if (!offer || !isPurchasable(offer)) {
        skipped.push(offerId);
        continue;
      }
      const isNew = !current.has(offerId);
      if (isNew && lines >= MAX_CART_LINES) {
        skipped.push(offerId);
        continue;
      }
      const target = Math.min(Math.max(qty, current.get(offerId) ?? 0), MAX_LINE_QTY, availableQty(offer));
      if (target < qty) adjusted.push(offerId);
      if (target === (current.get(offerId) ?? 0)) continue;
      await this.db.cartItem.upsert({
        where: { cartId_offerId: { cartId: cart.id, offerId } },
        create: { cartId: cart.id, offerId, quantity: target },
        update: { quantity: target },
      });
      if (isNew) lines++;
    }
    return { cart: await this.get(userId), skipped, adjusted };
  }

  private async requirePurchasable(offerId: string): Promise<OfferRow> {
    const offer = await this.db.offer.findUnique({ where: { id: offerId }, select: offerSelect });
    if (!offer) throw new NotFoundException("That offer does not exist");
    if (!isPurchasable(offer)) throw new ConflictException("This item is no longer available");
    return offer;
  }

  private assertQty(offer: OfferRow, qty: number) {
    if (qty > MAX_LINE_QTY) throw new ConflictException(`You can buy at most ${MAX_LINE_QTY} of an item`);
    const available = availableQty(offer);
    if (qty > available) throw new ConflictException(`Only ${available} left in stock`);
  }

  private async assertRoomForNewLine(cartId: string) {
    const n = await this.db.cartItem.count({ where: { cartId } });
    if (n >= MAX_CART_LINES) throw new ConflictException("Your cart is full");
  }

  private async findItem(userId: string, offerId: string) {
    const item = await this.db.cartItem.findFirst({ where: { offerId, cart: { userId } } });
    if (!item) throw new NotFoundException("That item is not in your cart");
    return item;
  }
}
