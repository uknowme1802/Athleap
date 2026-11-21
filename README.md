# Looma (working name): branded apparel marketplace

Multi-seller marketplace for branded footwear, jackets and clothing in the UAE.
Looma sells its own stock ("Sold by Looma") alongside approved third-party sellers.
See `../Looma marketplace end-to-end development and deployment plan.md`.

## Layout (monorepo, pnpm + Turborepo)

```
apps/web         Next.js website (phase 1 demo, placeholder data for now)
apps/api         NestJS backend API (phase 2, in progress)
packages/shared  shared types and money/VAT helpers
packages/config  shared TypeScript config
infra/           docker-compose for local Postgres, Redis, Meilisearch
```

## Run it

Needs Node.js 20+, pnpm 10 (`corepack enable` or `npm i -g pnpm@10`) and Docker.

```bash
pnpm install
pnpm infra:up                      # Postgres :5432, Redis :6379, Meilisearch :7700
cp .env.example .env
pnpm --filter @looma/shared build  # once, API imports the built package
pnpm --filter @looma/web dev       # http://localhost:3000
pnpm --filter @looma/api dev       # http://localhost:4000/v1/health
pnpm test                          # API tests (catalog tests need infra:up + db:deploy + db:seed)
```

## What's in this first version

- Home page: gender tiles, categories, brands, trending / deals / new-in rails
- Shop: search, filters for gender, category, brand, shoe size, clothing size, price, sale, express delivery and seller; sorting
- Product page: gallery, size picker with per-seller stock, multiple seller offers (lowest price is the default "buy box"), quantity, wishlist, size guide
- Cart and checkout: UAE address (7 emirates), UAE mobile validation, card (demo) or cash on delivery, prices in AED incl. 5% VAT, free delivery over AED 150
- Order confirmation, wishlist, brands page, seller storefronts
- Seller Centre (`/sell`): sales stats, listings with buy-box status and low stock, add-a-listing form that goes to review

## Placeholder data

Brands, sellers, products and images are fictional and generated in `apps/web/lib/data.ts`.
Product images are SVG drawings (`apps/web/components/ProductArt.tsx`). Cart, wishlist, orders and
seller drafts are stored in the browser (`apps/web/lib/store.tsx`).

## Before launch (next steps)

1. Backend and database (e.g. Postgres + Prisma or Supabase) for products, sellers, orders, users.
2. Customer and seller accounts (sign-in with phone OTP / email).
3. Payment gateway: Stripe, Telr or Checkout.com (UAE cards, Apple Pay), plus split payouts to sellers.
4. Seller onboarding with trade licence / brand authorisation checks, image uploads, admin review.
5. Delivery partner integration (e.g. Aramex, Quiq, Jeebly) and order tracking.
6. Arabic language and right-to-left layout.
7. Mobile app with React Native (Expo) sharing the same API and data types.
8. Deploy on Vercel (or AWS me-central-1 for UAE data residency).
