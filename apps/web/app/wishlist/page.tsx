"use client";

import Link from "next/link";
import { getProductById } from "@/lib/data";
import { useStore } from "@/lib/store";
import ProductCard from "@/components/ProductCard";

export default function WishlistPage() {
  const { ready, wishlist } = useStore();
  if (!ready) return <div className="container section">Loading…</div>;
  const items = wishlist.map(getProductById).filter(Boolean);
  return (
    <div className="container section">
      <h1>Wishlist <span className="muted">({items.length})</span></h1>
      {items.length === 0 ? (
        <div className="empty">
          <p className="muted">Tap the heart on any product to save it here.</p>
          <Link href="/shop" className="btn btn-primary">Browse products</Link>
        </div>
      ) : (
        <div className="grid wide">{items.map((p) => <ProductCard key={p!.id} p={p!} />)}</div>
      )}
    </div>
  );
}
