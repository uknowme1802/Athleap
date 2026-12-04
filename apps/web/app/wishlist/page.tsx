"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { ProductSummary } from "@looma/api-client";
import { api } from "@/lib/api";
import { useStore } from "@/lib/store";
import ProductCard from "@/components/ProductCard";
import { ShopSkeleton } from "@/components/Skeleton";

export default function WishlistPage() {
  const { ready, wishlist } = useStore();
  const [items, setItems] = useState<ProductSummary[] | null>(null);
  const [failed, setFailed] = useState(false);
  const key = wishlist.join(",");

  // Saved items are looked up by slug, so guests and signed-in customers see the same cards.
  useEffect(() => {
    if (!ready) return;
    let live = true;
    if (!key) {
      setItems([]);
      return;
    }
    api()
      .catalog.products({ slug: key.split(","), limit: 60 })
      .then((r) => live && (setItems(r.items), setFailed(false)))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [ready, key]);

  if (!ready || (items === null && !failed)) return <ShopSkeleton />;
  const shown = (items ?? []).filter((p) => wishlist.includes(p.slug));
  const hidden = wishlist.length - shown.length;

  return (
    <div className="container section">
      <h1>Wishlist <span className="muted">({wishlist.length})</span></h1>
      {failed && <div className="error">We could not load your saved items just now.</div>}
      {wishlist.length === 0 ? (
        <div className="empty">
          <p className="muted">Tap the heart on any product to save it here.</p>
          <Link href="/shop" className="btn btn-primary">Browse products</Link>
        </div>
      ) : (
        <>
          <div className="grid wide">{shown.map((p) => <ProductCard key={p.slug} p={p} />)}</div>
          {hidden > 0 && !failed && <p className="muted small">{hidden} saved {hidden === 1 ? "item is" : "items are"} out of stock right now.</p>}
        </>
      )}
    </div>
  );
}
