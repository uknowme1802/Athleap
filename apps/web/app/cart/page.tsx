"use client";

import Link from "next/link";
import { useState } from "react";
import { orderTotals } from "@looma/shared";
import type { CartLine } from "@looma/api-client";
import { aed } from "@/lib/format";
import { errorText, useStore } from "@/lib/store";
import ProductImage from "@/components/ProductImage";
import { ListSkeleton } from "@/components/Skeleton";

export default function CartPage() {
  const { ready, cart, setQty, removeFromCart, toggleWishlist, wishlist } = useStore();
  const [error, setError] = useState<string | null>(null);

  if (!ready) return <ListSkeleton />;

  if (cart.lines.length === 0)
    return (
      <div className="container section empty">
        <h1>Your cart is empty</h1>
        <p className="muted">Find something you like and it will show up here.</p>
        <Link href="/shop" className="btn btn-primary">Start shopping</Link>
      </div>
    );

  const t = orderTotals(cart.subtotalFils, "CARD");
  const run = (fn: () => Promise<void>) => fn().then(() => setError(null), (e) => setError(errorText(e)));
  const moveToWishlist = (l: CartLine) =>
    run(async () => {
      if (!wishlist.includes(l.product.slug)) await toggleWishlist(l.product.slug);
      await removeFromCart(l.offerId);
    });

  return (
    <div className="container section">
      <h1>Cart <span className="muted">({cart.itemCount} {cart.itemCount === 1 ? "item" : "items"})</span></h1>
      {error && <div className="error">{error}</div>}
      {cart.hasIssues && (
        <div className="notice">Some items changed since you added them. Update or remove the highlighted ones to continue.</div>
      )}
      <div className="cart">
        <div className="cart-lines">
          {cart.lines.map((l) => (
            <div className="cart-line" key={l.offerId}>
              <Link href={`/product/${l.product.slug}`} className="cart-img">
                <ProductImage images={l.product.image ? [l.product.image] : []} category={l.product.category} colour={l.product.colour} label={l.product.title} />
              </Link>
              <div className="grow">
                <div className="card-brand">{l.product.brand}</div>
                <Link href={`/product/${l.product.slug}`} className="card-name">{l.product.title}</Link>
                <div className="muted small">Size {l.product.size} · {l.product.colour}</div>
                <div className="muted small">
                  Sold by {l.seller.isLooma ? "Athleap" : l.seller.name} · {l.express ? "Leap, get it tomorrow" : "Delivery in 2–4 days"}
                </div>
                {l.issue === "UNAVAILABLE" && <div className="warn small">No longer available. Remove it to continue.</div>}
                {l.issue === "LOW_STOCK" && <div className="warn small">Only {l.available} left. Lower the quantity to continue.</div>}
                <div className="cart-actions">
                  <div className="qty sm">
                    <button onClick={() => run(() => setQty(l.offerId, l.quantity - 1))} aria-label="Decrease" disabled={l.quantity <= 1}>−</button>
                    <span>{l.quantity}</span>
                    <button onClick={() => run(() => setQty(l.offerId, l.quantity + 1))} aria-label="Increase">+</button>
                  </div>
                  <button className="link-btn" onClick={() => moveToWishlist(l)}>Move to wishlist</button>
                  <button className="link-btn" onClick={() => run(() => removeFromCart(l.offerId))}>Remove</button>
                </div>
              </div>
              <strong>{aed(l.lineTotalFils)}</strong>
            </div>
          ))}
        </div>
        <aside className="summary">
          <h3>Order summary</h3>
          <div className="row-between"><span>Subtotal</span><span>{aed(t.subtotalFils)}</span></div>
          <div className="row-between"><span>Delivery</span><span>{t.deliveryFeeFils === 0 ? "Free" : aed(t.deliveryFeeFils)}</span></div>
          {t.deliveryFeeFils > 0 && <div className="muted small">Add {aed(15_000 - t.subtotalFils)} more for free delivery</div>}
          <hr />
          <div className="row-between total"><span>Total</span><span>{aed(t.totalFils)}</span></div>
          <div className="muted small">Includes VAT of {aed(t.vatFils)}</div>
          {cart.hasIssues ? (
            <button className="btn btn-primary block" disabled>Checkout</button>
          ) : (
            <Link href="/checkout" className="btn btn-primary block">Checkout</Link>
          )}
        </aside>
      </div>
    </div>
  );
}
