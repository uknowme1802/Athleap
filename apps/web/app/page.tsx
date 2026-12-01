import Link from "next/link";
import { serverApi } from "@/lib/api";
import { brandColor } from "@/lib/art";
import { CATEGORY_BLURB } from "@/lib/constants";
import { load } from "@/lib/server";
import ProductCard from "@/components/ProductCard";
import ProductArt from "@/components/ProductArt";
import { artFor } from "@/lib/art";
import type { ProductSummary, PublicBanner } from "@looma/api-client";

export const dynamic = "force-dynamic";

const catColors: Record<string, [string, string]> = {
  shoes: ["#111111", "#ffffff"],
  jackets: ["#2b2b2b", "#e4e4e4"],
  tshirts: ["#444444", "#ececec"],
  hoodies: ["#111111", "#d4d4d4"],
  pants: ["#777777", "#e0e0e0"],
  shorts: ["#bdbdbd", "#111111"],
  tracksuits: ["#2b2b2b", "#bdbdbd"],
};

const NONE = { total: 0, page: 1, limit: 10, items: [] as ProductSummary[] };

export default async function Home() {
  const [categories, brands, newIn, deals, express, banners] = await Promise.all([
    load(serverApi.catalog.categories(), []),
    load(serverApi.catalog.brands(), []),
    load(serverApi.catalog.products({ sort: "newest", limit: 10 }), NONE),
    load(serverApi.catalog.products({ sale: true, sort: "price_asc", limit: 10 }), NONE),
    load(serverApi.catalog.products({ express: true, limit: 10 }), NONE),
    load(serverApi.banners(), [] as PublicBanner[]),
  ]);
  const heroBanners = banners.data.filter((b) => b.placement === "HERO");
  const failed = categories.failed && brands.failed && newIn.failed;

  return (
    <>
      {heroBanners.map((b) => <HeroBanner key={b.id} b={b} />)}
      {heroBanners.length === 0 && (
      <section className="hero">
        <div className="container hero-inner">
          <div className="hero-copy">
            <span className="eyebrow">Winter drop 2026</span>
            <h1>Run it. Wear it. Own it.</h1>
            <p>Branded shoes, jackets and clothing from top sportswear brands, delivered across the UAE.</p>
            <div className="hero-cta">
              <Link href="/shop?category=shoes" className="btn btn-light">Shop shoes</Link>
              <Link href="/shop?sale=1" className="btn btn-outline-light">Shop sale</Link>
            </div>
          </div>
          <div className="hero-art">
            <ProductArt category="shoes" colors={["#111111", "#ffffff"]} />
          </div>
        </div>
      </section>
      )}

      {failed && (
        <section className="container section">
          <div className="error">We could not load the shop just now. Please refresh in a moment.</div>
        </section>
      )}

      <section className="container section">
        <div className="gender-tiles">
          {[
            { id: "men", label: "Men", c: "#111111" },
            { id: "women", label: "Women", c: "#3a3a3a" },
            { id: "kids", label: "Kids", c: "#777777" },
          ].map((g) => (
            <Link key={g.id} href={`/shop?gender=${g.id}`} className="gender-tile" style={{ background: g.c }}>
              <span>{g.label}</span>
              <small>Shop now</small>
            </Link>
          ))}
        </div>
      </section>

      {categories.data.length > 0 && (
        <section className="container section">
          <div className="section-head"><h2>Shop by category</h2></div>
          <div className="cat-grid">
            {categories.data.map((c) => (
              <Link key={c.slug} href={`/shop?category=${c.slug}`} className="cat-tile">
                <ProductArt category={artFor(c.slug)} colors={catColors[c.slug] ?? ["#444444", "#ececec"]} />
                <strong>{c.name}</strong>
                <span className="muted">{CATEGORY_BLURB[c.slug] ?? `${c.productCount} products`}</span>
              </Link>
            ))}
          </div>
        </section>
      )}

      {brands.data.length > 0 && (
        <section className="container section">
          <div className="section-head"><h2>Top brands</h2><Link href="/brands">All brands</Link></div>
          <div className="brand-row">
            {brands.data.map((b) => (
              <Link key={b.slug} href={`/shop?brand=${b.slug}`} className="brand-chip" style={{ borderColor: brandColor(b.slug) }}>
                {b.logoUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={b.logoUrl} alt="" className="brand-logo" />
                ) : (
                  <span className="brand-dot" style={{ background: brandColor(b.slug) }}>{b.name[0]}</span>
                )}
                <span>
                  <strong>{b.name}</strong>
                  {b.tagline && <small className="muted">{b.tagline}</small>}
                </span>
              </Link>
            ))}
          </div>
        </section>
      )}

      <Rail title="New in" href="/shop?sort=new" items={newIn.data.items} />

      <section className="container section">
        <div className="promo">
          <div>
            <h3>Got stock? Sell on Athleap.</h3>
            <p>List your branded footwear and apparel, reach shoppers across all seven emirates, and get paid weekly.</p>
          </div>
          <Link href="/sell" className="btn btn-light">Open seller centre</Link>
        </div>
      </section>

      <Rail title="Deals" href="/shop?sale=1" items={deals.data.items} />
      <Rail title="Leap delivery" href="/shop?express=1" items={express.data.items} />
    </>
  );
}

function HeroBanner({ b }: { b: PublicBanner }) {
  return (
    <section className={"hero-banner" + (b.imageUrl ? " has-image" : "")}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {b.imageUrl && <img src={b.imageUrl} alt="" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" }} />}
      <div className="container hero-banner-inner">
        <h2>{b.title}</h2>
        {b.subtitle && <p>{b.subtitle}</p>}
        {b.linkUrl && <Link href={b.linkUrl} className="btn btn-light">{b.linkLabel || "Shop now"}</Link>}
      </div>
    </section>
  );
}

function Rail({ title, href, items }: { title: string; href: string; items: ProductSummary[] }) {
  if (items.length === 0) return null;
  return (
    <section className="container section">
      <div className="section-head"><h2>{title}</h2><Link href={href}>View all</Link></div>
      <div className="rail">
        {items.map((p) => <ProductCard key={p.slug} p={p} />)}
      </div>
    </section>
  );
}
