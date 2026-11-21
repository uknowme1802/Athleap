/**
 * Dev seed: loads the phase 1 demo catalog (apps/web/lib/data.ts) into Postgres.
 * Idempotent: safe to run repeatedly. Never run against production.
 *
 *   pnpm --filter @looma/api db:seed
 */
import { Gender, OfferStatus, PrismaClient, SellerStaffRole, SellerStatus, UserRole } from "@prisma/client";
import { brands, categories, products, sellers } from "../../web/lib/data";

const prisma = new PrismaClient();

const toFils = (aed: number) => Math.round(aed * 100);
const GENDER: Record<string, Gender> = { men: "MEN", women: "WOMEN", kids: "KIDS", unisex: "UNISEX" };

async function main() {
  if (process.env.NODE_ENV === "production") throw new Error("Refusing to seed in production");

  // Categories
  const categoryId = new Map<string, string>();
  for (const [i, c] of categories.entries()) {
    const row = await prisma.category.upsert({
      where: { slug: c.id },
      update: { name: c.name, sortOrder: i },
      create: { slug: c.id, name: c.name, sortOrder: i },
    });
    categoryId.set(c.id, row.id);
  }

  // Brands
  const brandId = new Map<string, string>();
  for (const b of brands) {
    const row = await prisma.brand.upsert({
      where: { slug: b.id },
      update: { name: b.name, tagline: b.tagline },
      create: { slug: b.id, name: b.name, tagline: b.tagline },
    });
    brandId.set(b.id, row.id);
  }

  // Sellers (+ one owner user each) and an admin
  await prisma.user.upsert({
    where: { phone: "+971500000000" },
    update: {},
    create: { phone: "+971500000000", name: "Looma Admin", role: UserRole.ADMIN, phoneVerifiedAt: new Date() },
  });
  const sellerId = new Map<string, string>();
  for (const [i, s] of sellers.entries()) {
    const row = await prisma.seller.upsert({
      where: { slug: s.id },
      update: { businessName: s.name, rating: s.rating },
      create: {
        slug: s.id,
        businessName: s.name,
        rating: s.rating,
        isLooma: !!s.firstParty,
        status: SellerStatus.APPROVED,
        commissionBps: s.firstParty ? 0 : 1500,
      },
    });
    sellerId.set(s.id, row.id);
    const owner = await prisma.user.upsert({
      where: { phone: `+97150000010${i}` },
      update: {},
      create: { phone: `+97150000010${i}`, name: `${s.name} owner`, role: UserRole.SELLER_STAFF, phoneVerifiedAt: new Date() },
    });
    await prisma.sellerStaff.upsert({
      where: { sellerId_userId: { sellerId: row.id, userId: owner.id } },
      update: {},
      create: { sellerId: row.id, userId: owner.id, role: SellerStaffRole.OWNER },
    });
  }

  // Products -> Variants (one per size) -> Offers (one per seller per variant)
  for (const p of products) {
    const product = await prisma.product.upsert({
      where: { slug: p.slug },
      update: { title: p.name, description: p.description, isPublished: true },
      create: {
        slug: p.slug,
        title: p.name,
        description: p.description,
        gender: GENDER[p.gender],
        brandId: brandId.get(p.brandId)!,
        categoryId: categoryId.get(p.category)!,
        isPublished: true,
      },
    });

    for (const size of p.sizes) {
      const sku = `${p.slug}-${size}`.toUpperCase();
      const variant = await prisma.variant.upsert({
        where: { sku },
        update: {},
        create: { productId: product.id, sku, colour: p.colorName, size },
      });
      for (const o of p.offers) {
        const data = {
          priceFils: toFils(o.price),
          wasPriceFils: o.wasPrice ? toFils(o.wasPrice) : null,
          stock: o.stock[size] ?? 0,
          express: o.express,
          status: OfferStatus.ACTIVE,
        };
        await prisma.offer.upsert({
          where: { variantId_sellerId: { variantId: variant.id, sellerId: sellerId.get(o.sellerId)! } },
          update: data,
          create: { variantId: variant.id, sellerId: sellerId.get(o.sellerId)!, ...data },
        });
      }
    }
  }

  const [b, s, p, v, o] = await Promise.all([
    prisma.brand.count(),
    prisma.seller.count(),
    prisma.product.count(),
    prisma.variant.count(),
    prisma.offer.count(),
  ]);
  console.log(`Seeded: ${b} brands, ${s} sellers, ${p} products, ${v} variants, ${o} offers`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
