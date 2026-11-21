import Link from "next/link";
import { brands, categories, products } from "@/lib/data";
import ProductCard from "@/components/ProductCard";
import ProductArt from "@/components/ProductArt";

const catColors: Record<string, [string, string]> = {
  shoes: ["#111111", "#ffffff"],
  jackets: ["#2b2926", "#e6dfcf"],
  tshirts: ["#4a453c", "#efe8d8"],
  hoodies: ["#111111", "#d8cfba"],
  pants: ["#6b6350", "#e2dac8"],
  shorts: ["#cdbf9f", "#111111"],
  tracksuits: ["#2b2926", "#cdbf9f"],
};

export default function Home() {
  const trending = products.filter((p) => p.bestseller).slice(0, 10);
  const newIn = products.filter((p) => p.isNew).slice(0, 10);
  const deals = products.filter((p) => p.offers[0].wasPrice).slice(0, 10);
  return (
    <>
      <section className="hero">
        <div className="container hero-inner">
          <div>
            <span className="eyebrow">Winter drop · 2026</span>
            <h1>Branded kicks and sportswear, delivered tomorrow.</h1>
            <p>Shop shoes, jackets and clothing from top sportswear brands, sold by Looma and trusted UAE sellers.</p>
            <div className="hero-cta">
              <Link href="/shop?category=shoes" className="btn btn-primary">Shop shoes</Link>
              <Link href="/shop?sale=1" className="btn btn-ghost">See the sale</Link>
            </div>
          </div>
          <div className="hero-art">
            <ProductArt category="shoes" colors={["#111111", "#fffcf5"]} />
          </div>
        </div>
      </section>

      <section className="container section">
        <div className="gender-tiles">
          {[
            { id: "men", label: "Men", c: "#111111" },
            { id: "women", label: "Women", c: "#3a362f" },
            { id: "kids", label: "Kids", c: "#6b6350" },
          ].map((g) => (
            <Link key={g.id} href={`/shop?gender=${g.id}`} className="gender-tile" style={{ background: g.c }}>
              <span>{g.label}</span>
              <small>Shop now →</small>
            </Link>
          ))}
        </div>
      </section>

      <section className="container section">
        <div className="section-head"><h2>Shop by category</h2></div>
        <div className="cat-grid">
          {categories.map((c) => (
            <Link key={c.id} href={`/shop?category=${c.id}`} className="cat-tile">
              <ProductArt category={c.id} colors={catColors[c.id]} />
              <strong>{c.name}</strong>
              <span className="muted">{c.blurb}</span>
            </Link>
          ))}
        </div>
      </section>

      <section className="container section">
        <div className="section-head"><h2>Top brands</h2><Link href="/brands">All brands →</Link></div>
        <div className="brand-row">
          {brands.map((b) => (
            <Link key={b.id} href={`/shop?brand=${b.id}`} className="brand-chip" style={{ borderColor: b.color }}>
              <span className="brand-dot" style={{ background: b.color }}>{b.name[0]}</span>
              <span>
                <strong>{b.name}</strong>
                <small className="muted">{b.tagline}</small>
              </span>
            </Link>
          ))}
        </div>
      </section>

      <Rail title="Trending now" href="/shop?sort=popular" items={trending} />

      <section className="container section">
        <div className="promo">
          <div>
            <h3>Got stock? Sell on Looma.</h3>
            <p>List your branded footwear and apparel, reach shoppers across all seven emirates, and get paid weekly.</p>
          </div>
          <Link href="/sell" className="btn btn-light">Open seller dashboard</Link>
        </div>
      </section>

      <Rail title="Deals" href="/shop?sale=1" items={deals} />
      <Rail title="New in" href="/shop?sort=new" items={newIn} />
    </>
  );
}

function Rail({ title, href, items }: { title: string; href: string; items: typeof products }) {
  return (
    <section className="container section">
      <div className="section-head"><h2>{title}</h2><Link href={href}>View all →</Link></div>
      <div className="rail">
        {items.map((p) => <ProductCard key={p.id} p={p} />)}
      </div>
    </section>
  );
}
