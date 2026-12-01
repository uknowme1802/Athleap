"use client";
import LeapIcon from "@/components/LeapIcon";

import Link from "next/link";
import type { ProductSummary } from "@looma/api-client";
import { aed, discountPct } from "@/lib/format";
import { useStore } from "@/lib/store";
import ProductImage from "./ProductImage";

export default function ProductCard({ p }: { p: ProductSummary }) {
  const { wishlist, toggleWishlist } = useStore();
  const off = discountPct(p.priceFils, p.wasPriceFils);
  const saved = wishlist.includes(p.slug);
  return (
    <div className="card">
      <Link href={`/product/${p.slug}`} className="card-img">
        <ProductImage images={p.images} category={p.category.slug} colour={p.colour} label={p.title} />
        <div className="card-tags">{off > 0 && <span className="tag tag-sale">-{off}%</span>}</div>
      </Link>
      <button
        className={"wish" + (saved ? " on" : "")}
        onClick={() => void toggleWishlist(p.slug).catch(() => undefined)}
        aria-label={saved ? "Remove from wishlist" : "Add to wishlist"}
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill={saved ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2"><path d="M12 21s-7.5-4.6-9.5-9.3C1.1 8.3 3.4 4.5 7.1 4.5c2 0 3.5 1.1 4.9 2.8 1.4-1.7 2.9-2.8 4.9-2.8 3.7 0 6 3.8 4.6 7.2C19.5 16.4 12 21 12 21z" /></svg>
      </button>
      <Link href={`/product/${p.slug}`} className="card-body">
        <div className="card-brand">{p.brand.name}</div>
        <div className="card-name">{p.title}</div>
        <div className="card-price">
          <strong>{aed(p.priceFils)}</strong>
          {p.wasPriceFils && <s>{aed(p.wasPriceFils)}</s>}
        </div>
        <div className="card-meta">{p.express && <span className="express"><LeapIcon />Leap</span>}</div>
        {p.sellerCount > 1 && <div className="card-offers muted">{p.sellerCount} sellers</div>}
      </Link>
    </div>
  );
}
