"use client";

import Link from "next/link";
import { bestOffer, getBrand, type Product } from "@/lib/data";
import { aed, discountPct } from "@/lib/format";
import { useStore } from "@/lib/store";
import ProductArt from "./ProductArt";

export default function ProductCard({ p }: { p: Product }) {
  const { wishlist, toggleWishlist } = useStore();
  const o = bestOffer(p);
  const brand = getBrand(p.brandId)!;
  const off = discountPct(o.price, o.wasPrice);
  const saved = wishlist.includes(p.id);
  return (
    <div className="card">
      <Link href={`/product/${p.slug}`} className="card-img">
        <ProductArt category={p.category} colors={p.colors} label={p.name} />
        <div className="card-tags">
          {p.isNew && <span className="tag tag-new">New</span>}
          {p.bestseller && <span className="tag tag-best">Bestseller</span>}
          {off > 0 && <span className="tag tag-sale">-{off}%</span>}
        </div>
      </Link>
      <button
        className={"wish" + (saved ? " on" : "")}
        onClick={() => toggleWishlist(p.id)}
        aria-label={saved ? "Remove from wishlist" : "Add to wishlist"}
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill={saved ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2"><path d="M12 21s-7.5-4.6-9.5-9.3C1.1 8.3 3.4 4.5 7.1 4.5c2 0 3.5 1.1 4.9 2.8 1.4-1.7 2.9-2.8 4.9-2.8 3.7 0 6 3.8 4.6 7.2C19.5 16.4 12 21 12 21z" /></svg>
      </button>
      <Link href={`/product/${p.slug}`} className="card-body">
        <div className="card-brand">{brand.name}</div>
        <div className="card-name">{p.name}</div>
        <div className="card-price">
          <strong>{aed(o.price)}</strong>
          {o.wasPrice && <s>{aed(o.wasPrice)}</s>}
        </div>
        <div className="card-meta">
          <span className="stars">★ {p.rating}</span>
          <span className="muted">({p.reviews})</span>
          {o.express && <span className="express">Express</span>}
        </div>
        {p.offers.length > 1 && <div className="card-offers muted">{p.offers.length} sellers</div>}
      </Link>
    </div>
  );
}
