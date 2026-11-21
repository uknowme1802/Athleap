"use client";

import Link from "next/link";
import { useState } from "react";
import { getBrand, getCategory, getProduct, getSeller, products } from "@/lib/data";
import { aed, discountPct } from "@/lib/format";
import { useStore } from "@/lib/store";
import ProductArt from "./ProductArt";
import ProductCard from "./ProductCard";

export default function ProductView({ slug }: { slug: string }) {
  const p = getProduct(slug)!;
  const brand = getBrand(p.brandId)!;
  const cat = getCategory(p.category)!;
  const { addToCart, wishlist, toggleWishlist } = useStore();
  const [sellerId, setSellerId] = useState(p.offers[0].sellerId);
  const [size, setSize] = useState<string | null>(null);
  const [qty, setQty] = useState(1);
  const [msg, setMsg] = useState<string | null>(null);
  const [view, setView] = useState(0);

  const offer = p.offers.find((o) => o.sellerId === sellerId)!;
  const seller = getSeller(offer.sellerId)!;
  const off = discountPct(offer.price, offer.wasPrice);
  const left = size ? offer.stock[size] ?? 0 : 0;
  const saved = wishlist.includes(p.id);
  const related = products.filter((x) => x.id !== p.id && x.category === p.category && x.gender === p.gender).slice(0, 8);
  const views: [string, string][] = [p.colors, [p.colors[1], p.colors[0]], ["#1d1d24", p.colors[0]]];

  const add = () => {
    if (!size) { setMsg("Please choose a size first."); return; }
    if (left <= 0) { setMsg("That size is sold out from this seller."); return; }
    addToCart({ productId: p.id, sellerId, size }, qty);
    setMsg(`Added to cart: size ${size} × ${qty}.`);
  };

  return (
    <div className="container section">
      <nav className="crumbs muted">
        <Link href="/">Home</Link> / <Link href={`/shop?gender=${p.gender}`}>{p.gender[0].toUpperCase() + p.gender.slice(1)}</Link> /{" "}
        <Link href={`/shop?category=${p.category}`}>{cat.name}</Link> / <span>{brand.name}</span>
      </nav>
      <div className="pdp">
        <div className="pdp-gallery">
          <div className="pdp-main">
            <ProductArt category={p.category} colors={views[view]} label={p.name} />
          </div>
          <div className="pdp-thumbs">
            {views.map((c, i) => (
              <button key={i} className={"thumb" + (i === view ? " on" : "")} onClick={() => setView(i)} aria-label={`View ${i + 1}`}>
                <ProductArt category={p.category} colors={c} />
              </button>
            ))}
          </div>
        </div>

        <div className="pdp-info">
          <Link href={`/shop?brand=${brand.id}`} className="pdp-brand">{brand.name}</Link>
          <h1>{p.name}</h1>
          <div className="card-meta">
            <span className="stars">★ {p.rating}</span>
            <span className="muted">{p.reviews} ratings</span>
            {p.bestseller && <span className="tag tag-best">Bestseller</span>}
          </div>

          <div className="pdp-price">
            <strong>{aed(offer.price)}</strong>
            {offer.wasPrice && <><s>{aed(offer.wasPrice)}</s><span className="tag tag-sale">-{off}%</span></>}
            <div className="muted small">Inclusive of VAT</div>
          </div>

          <div className="muted">Colour: <strong className="ink">{p.colorName}</strong></div>

          <div className="pdp-sizes">
            <div className="row-between">
              <strong>Size {p.category === "shoes" ? "(EU)" : ""}</strong>
              <details className="size-guide">
                <summary>Size guide</summary>
                <p className="muted small">
                  {p.category === "shoes"
                    ? "EU 40 ≈ UK 6.5 ≈ US 7.5 (men). If you are between sizes, choose the larger one."
                    : "S: chest 88–96 cm · M: 96–104 cm · L: 104–112 cm · XL: 112–124 cm."}
                </p>
              </details>
            </div>
            <div className="size-grid lg">
              {p.sizes.map((s) => {
                const q = offer.stock[s] ?? 0;
                return (
                  <button
                    key={s}
                    disabled={q === 0}
                    className={"size-chip" + (size === s ? " on" : "") + (q === 0 ? " out" : "")}
                    onClick={() => { setSize(s); setMsg(null); }}
                  >
                    {s}
                  </button>
                );
              })}
            </div>
            {size && left > 0 && left <= 3 && <div className="warn small">Only {left} left from this seller</div>}
          </div>

          <div className="pdp-buy">
            <div className="qty">
              <button onClick={() => setQty((q) => Math.max(1, q - 1))} aria-label="Decrease">−</button>
              <span>{qty}</span>
              <button onClick={() => setQty((q) => Math.min(10, q + 1))} aria-label="Increase">+</button>
            </div>
            <button className="btn btn-primary grow" onClick={add}>Add to cart</button>
            <button className={"btn btn-ghost wish-btn" + (saved ? " on" : "")} onClick={() => toggleWishlist(p.id)} aria-label="Wishlist">
              {saved ? "♥" : "♡"}
            </button>
          </div>
          {msg && (
            <div className="notice small">
              {msg} {msg.startsWith("Added") && <Link href="/cart">View cart →</Link>}
            </div>
          )}

          <div className="seller-box">
            <div>
              <span className="muted small">Sold by</span>{" "}
              <Link href={`/sellers/${seller.id}`}><strong>{seller.firstParty ? "Looma" : seller.name}</strong></Link>
              {seller.firstParty && <span className="tag tag-new">Official</span>}
              <div className="muted small">★ {seller.rating} seller rating · {seller.location}</div>
            </div>
            <div className="small">
              {offer.express ? <span className="express">Express</span> : null}{" "}
              {offer.express ? "Get it tomorrow" : "Delivery in 2–4 days"}
            </div>
          </div>

          {p.offers.length > 1 && (
            <div className="offers">
              <strong>{p.offers.length} offers from different sellers</strong>
              {p.offers.map((o) => {
                const s = getSeller(o.sellerId)!;
                return (
                  <label key={o.sellerId} className={"offer" + (o.sellerId === sellerId ? " on" : "")}>
                    <input type="radio" name="offer" checked={o.sellerId === sellerId} onChange={() => { setSellerId(o.sellerId); setMsg(null); }} />
                    <span className="grow">
                      <strong>{s.firstParty ? "Looma" : s.name}</strong>
                      <span className="muted small"> ★ {s.rating} · {o.express ? "Express" : "Standard"}</span>
                    </span>
                    <strong>{aed(o.price)}</strong>
                  </label>
                );
              })}
            </div>
          )}

          <ul className="perks small">
            <li>Free delivery on orders over AED 150</li>
            <li>14-day free returns</li>
            <li>Cash on delivery available</li>
          </ul>

          <div className="pdp-desc">
            <h3>Overview</h3>
            <p>{p.description}</p>
            <ul>{p.features.map((x) => <li key={x}>{x}</li>)}</ul>
          </div>
        </div>
      </div>

      {related.length > 0 && (
        <section className="section">
          <div className="section-head"><h2>You may also like</h2></div>
          <div className="rail">{related.map((x) => <ProductCard key={x.id} p={x} />)}</div>
        </section>
      )}
    </div>
  );
}
