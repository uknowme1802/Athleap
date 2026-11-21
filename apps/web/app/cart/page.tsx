"use client";

import Link from "next/link";
import { getBrand, getProductById, getSeller } from "@/lib/data";
import { aed } from "@/lib/format";
import { offerFor, totals, useStore } from "@/lib/store";
import ProductArt from "@/components/ProductArt";

export default function CartPage() {
  const { ready, cart, setQty, removeFromCart, toggleWishlist } = useStore();
  if (!ready) return <div className="container section">Loading…</div>;

  const lines = cart
    .map((i) => ({ i, p: getProductById(i.productId), o: offerFor(i) }))
    .filter((x) => x.p && x.o) as { i: (typeof cart)[number]; p: NonNullable<ReturnType<typeof getProductById>>; o: NonNullable<ReturnType<typeof offerFor>> }[];
  const t = totals(lines.map((l) => ({ price: l.o.price, qty: l.i.qty })));

  if (lines.length === 0)
    return (
      <div className="container section empty">
        <h1>Your cart is empty</h1>
        <p className="muted">Find something you like and it will show up here.</p>
        <Link href="/shop" className="btn btn-primary">Start shopping</Link>
      </div>
    );

  return (
    <div className="container section">
      <h1>Cart <span className="muted">({lines.reduce((s, l) => s + l.i.qty, 0)} items)</span></h1>
      <div className="cart">
        <div className="cart-lines">
          {lines.map(({ i, p, o }) => {
            const s = getSeller(i.sellerId)!;
            return (
              <div className="cart-line" key={`${i.productId}-${i.sellerId}-${i.size}`}>
                <Link href={`/product/${p.slug}`} className="cart-img"><ProductArt category={p.category} colors={p.colors} /></Link>
                <div className="grow">
                  <div className="card-brand">{getBrand(p.brandId)!.name}</div>
                  <Link href={`/product/${p.slug}`} className="card-name">{p.name}</Link>
                  <div className="muted small">Size {i.size} · {p.colorName}</div>
                  <div className="muted small">Sold by {s.firstParty ? "Looma" : s.name} · {o.express ? "Express, get it tomorrow" : "Delivery in 2–4 days"}</div>
                  <div className="cart-actions">
                    <div className="qty sm">
                      <button onClick={() => setQty(i, i.qty - 1)} aria-label="Decrease">−</button>
                      <span>{i.qty}</span>
                      <button onClick={() => setQty(i, i.qty + 1)} aria-label="Increase">+</button>
                    </div>
                    <button className="link-btn" onClick={() => { toggleWishlist(p.id); removeFromCart(i); }}>Move to wishlist</button>
                    <button className="link-btn" onClick={() => removeFromCart(i)}>Remove</button>
                  </div>
                </div>
                <strong>{aed(o.price * i.qty)}</strong>
              </div>
            );
          })}
        </div>
        <Summary t={t}>
          <Link href="/checkout" className="btn btn-primary block">Checkout</Link>
        </Summary>
      </div>
    </div>
  );
}

function Summary({ t, children }: { t: ReturnType<typeof totals>; children?: React.ReactNode }) {
  return (
    <aside className="summary">
      <h3>Order summary</h3>
      <div className="row-between"><span>Subtotal</span><span>{aed(t.subtotal)}</span></div>
      <div className="row-between"><span>Delivery</span><span>{t.shipping === 0 ? "Free" : aed(t.shipping)}</span></div>
      {t.shipping > 0 && <div className="muted small">Add {aed(150 - t.subtotal)} more for free delivery</div>}
      <hr />
      <div className="row-between total"><span>Total</span><span>{aed(t.total)}</span></div>
      <div className="muted small">Includes VAT of {aed(t.vat)}</div>
      {children}
    </aside>
  );
}
