# Athleap

A multi-seller marketplace for branded sportswear and sneakers, built for the UAE: dirham pricing with 5% VAT,
the seven emirates, UAE mobile sign-in, cash on delivery and next-day "Leap" delivery.

**Demo project.** Payments use a demo gateway (nobody is charged), sign-in codes are not sent by SMS, and the
products are sample data. See [Known limitations](#known-limitations).

Live demo: https://athleap-kappa.vercel.app

| Home | Shop | Product |
|---|---|---|
| ![Home](docs/screenshots/home.png) | ![Shop](docs/screenshots/shop.png) | ![Product](docs/screenshots/product.png) |

## What it does

**Shoppers**
- Browse and search with filters (gender, category, brand, shoe and clothing size, price, sale, Leap delivery, seller) and sorting
- Product pages with several seller offers; the lowest price is the default "buy box"
- Guest cart that merges into the account on sign-in; wishlist; coupons
- Checkout with a UAE address, cash on delivery (fee, limit, SMS code to confirm the order) or card (demo)
- Order tracking, cancellations (customer requests are held for admin approval), returns and refunds, and a "report a problem" dispute thread

**Sellers** (`/sell`)
- Apply, list products from the catalogue, set price and stock, bulk upload by CSV
- Brand authorisation review, shipments, weekly payout statements with commission

**Admin** (`/admin`)
- Approve sellers and listings; manage orders, parcels and courier shipments, refunds, returns, disputes
- Coupons, banners, product pictures, VAT tax invoices, fraud rules (velocity checks, blocked numbers, COD limits)
- Message log for every SMS, email and WhatsApp notification

## How it is built

```
apps/web         Next.js 15 (App Router), React 19, server-rendered storefront and admin
apps/api         NestJS 11 REST API, Prisma 6, PostgreSQL
packages/shared  Money in integer fils, VAT, delivery fee and cancellation rules shared by web and API
packages/api-client  Typed API client used by the website
infra/           Local Docker compose; Terraform for AWS (ECS, RDS, S3 + CloudFront)
```

Decisions worth knowing about:
- **Money is integer fils**, never floats. VAT is 5% inclusive. Price, discount, delivery and COD fee rules live
  in `packages/shared` and are used by both the cart preview and the order service, so the two cannot disagree.
- **Phone-first sign-in**: one-time codes, hashed, with attempt limits and rate limits; JWT access tokens with
  refresh tokens.
- **Adapters for everything external** (SMS, email, WhatsApp, payments, courier, search, image storage), each with
  a local fake, so the whole flow runs without accounts. Search falls back to the database when Meilisearch is off.
- **Images** are processed on upload (EXIF stripped, WebP at three sizes) and stored on S3-compatible storage.
- **Orders** split into one parcel per seller, with separate shipment, return and payout tracking.
- **Tests**: 265 API tests (vitest + supertest against a real database), plus client and web unit tests.

## Run it locally

Needs Node.js 22, pnpm 10 and Docker.

```bash
pnpm install
pnpm infra:up                        # Postgres, Redis, Meilisearch
cp .env.example .env
pnpm --filter @looma/shared build    # once
pnpm --filter @looma/api db:deploy   # apply migrations
pnpm --filter @looma/api db:seed     # sample catalogue, sellers and an admin
pnpm dev                             # web on :3000, API on :4000
pnpm test
```

The seeded admin signs in with phone `0500000000`; in development the code is printed in the API log and shown
on the admin Messages page.

## Deploying

A free demo stack (Vercel + Render + Neon + Cloudflare R2) is described step by step in
[DEPLOY-FREE.md](DEPLOY-FREE.md). The production design (ECS Fargate, RDS, S3 + CloudFront, GitHub Actions, Terraform)
is in `infra/` and the plan in [the development plan](Looma%20marketplace%20end-to-end%20development%20and%20deployment%20plan.md).

## Known limitations

- Card payments use a demo gateway; a real provider is not connected yet.
- SMS, email and WhatsApp are logged, not sent.
- The courier is a built-in fake (rates, labels, tracking and COD reconciliation are simulated).
- Product photos are drawn placeholders; no real catalogue or seller data.
- English only; Arabic and right-to-left layout are planned.
- The free API host sleeps when idle, so the first request after a quiet spell can take about a minute.

The repository was renamed from "Looma" to "Athleap", so some internal package names still say `@looma/*`.
