"use client";
import LeapIcon from "@/components/LeapIcon";

import Link from "next/link";
import { useMemo, useState } from "react";
import type { ProductDetail, ProductSummary, PublicOffer } from "@looma/api-client";
import { artFor, colorsFor } from "@/lib/art";
import { aed, dirhams, discountPct } from "@/lib/format";
import { compareSizes } from "@/lib/sizes";
import { errorText, useStore } from "@/lib/store";
import ProductArt from "./ProductArt";
import ProductCard from "./ProductCard";
import ProductImage from "./ProductImage";

export default function ProductView({ product: p, related }: { product: ProductDetail; related: ProductSummary[] }) {
  const { addToCart, wishlist, toggleWishlist } = useStore();

  const colours = useMemo(() => [...new Set(p.variants.map((v) => v.colour))], [p.variants]);
  const firstInStock = p.variants.find((v) => v.inStock) ?? p.variants[0];
  const [colour, setColour] = useState(firstInStock?.colour ?? colours[0]);
  const [size, setSize] = useState<string | null>(null);
  const [offerId, setOfferId] = useState<string | null>(null);
  const [qty, setQty] = useState(1);
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState(0);

  const variantsOfColour = useMemo(
    () => p.variants.filter((v) => v.colour === colour).sort((a, b) => compareSizes(a.size, b.size)),
    [p.variants, colour],
  );
  const variant = size ? variantsOfColour.find((v) => v.size === size) : undefined;
  const offer: PublicOffer | null = variant
    ? (variant.offers.find((o) => o.offerId === offerId) ?? variant.buyBox)
    : p.buyBox;

  const saved = wishlist.includes(p.slug);
  const off = offer ? discountPct(offer.priceFils, offer.wasPriceFils) : 0;
  const left = offer?.available ?? 0;
  const art = artFor(p.category.slug);
  const base = colorsFor(colour);
  const artViews: [string, string][] = [base, [base[1], base[0]], ["#1d1d24", base[0]]];
  const hasPhotos = p.images.length > 0;
  const sizeLabel = p.category.slug === "shoes" ? "(EU)" : "";

  const chooseSize = (s: string) => {
    setSize(s);
    setOfferId(null);
    setQty(1);
    setMsg(null);
  };

  const add = async () => {
    if (!variant) return setMsg({ text: "Please choose a size first.", ok: false });
    if (!offer || offer.available <= 0) return setMsg({ text: "That size is sold out right now.", ok: false });
    setBusy(true);
    try {
      await addToCart(offer.offerId, qty);
      setMsg({ text: `Added to cart: size ${variant.size} × ${qty}.`, ok: true });
    } catch (e) {
      setMsg({ text: errorText(e), ok: false });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="container section">
      <nav className="crumbs muted">
        <Link href="/">Home</Link> / <Link href={`/shop?gender=${p.gender.toLowerCase()}`}>{p.gender[0] + p.gender.slice(1).toLowerCase()}</Link> /{" "}
        <Link href={`/shop?category=${p.category.slug}`}>{p.category.name}</Link> / <span>{p.brand.name}</span>
      </nav>
      <div className="pdp">
        <div className="pdp-gallery">
          <div className="pdp-main">
            {hasPhotos ? (
              <ProductImage images={[p.images[Math.min(view, p.images.length - 1)]]} category={p.category.slug} label={p.title} />
            ) : (
              <ProductArt category={art} colors={artViews[view % artViews.length]} label={p.title} />
            )}
          </div>
          <div className="pdp-thumbs">
            {(hasPhotos ? p.images : artViews).map((v, i) => (
              <button key={i} className={"thumb" + (i === view ? " on" : "")} onClick={() => setView(i)} aria-label={`View ${i + 1}`}>
                {hasPhotos ? (
                  <ProductImage images={[v as string]} category={p.category.slug} label={`${p.title} view ${i + 1}`} />
                ) : (
                  <ProductArt category={art} colors={v as [string, string]} />
                )}
              </button>
            ))}
          </div>
        </div>

        <div className="pdp-info">
          <Link href={`/shop?brand=${p.brand.slug}`} className="pdp-brand">{p.brand.name}</Link>
          <h1>{p.title}</h1>

          <div className="pdp-price">
            {offer ? (
              <>
                <strong>{aed(offer.priceFils)}</strong>
                {offer.wasPriceFils && (
                  <>
                    <s>{aed(offer.wasPriceFils)}</s>
                    <span className="tag tag-sale">-{off}%</span>
                  </>
                )}
                <div className="muted small">Inclusive of VAT</div>
              </>
            ) : (
              <strong className="muted">Currently unavailable</strong>
            )}
          </div>

          <div className="muted">
            Colour: <strong className="ink">{colour}</strong>
          </div>
          {colours.length > 1 && (
            <div className="size-grid">
              {colours.map((c) => (
                <button
                  key={c}
                  className={"size-chip" + (c === colour ? " on" : "")}
                  onClick={() => {
                    setColour(c);
                    setSize(null);
                    setOfferId(null);
                    setMsg(null);
                  }}
                >
                  {c}
                </button>
              ))}
            </div>
          )}

          <div className="pdp-sizes">
            <div className="row-between">
              <strong>Size {sizeLabel}</strong>
              <details className="size-guide">
                <summary>Size guide</summary>
                <p className="muted small">
                  {p.category.slug === "shoes"
                    ? "EU 40 ≈ UK 6.5 ≈ US 7.5 (men). If you are between sizes, choose the larger one."
                    : "S: chest 88–96 cm · M: 96–104 cm · L: 104–112 cm · XL: 112–124 cm."}
                </p>
              </details>
            </div>
            <div className="size-grid lg">
              {variantsOfColour.map((v) => (
                <button
                  key={v.variantId}
                  disabled={!v.inStock}
                  className={"size-chip" + (size === v.size ? " on" : "") + (!v.inStock ? " out" : "")}
                  onClick={() => chooseSize(v.size)}
                >
                  {v.size}
                </button>
              ))}
            </div>
            {size && left > 0 && left <= 3 && <div className="warn small">Only {left} left from this seller</div>}
          </div>

          <div className="pdp-buy">
            <div className="qty">
              <button onClick={() => setQty((q) => Math.max(1, q - 1))} aria-label="Decrease">−</button>
              <span>{qty}</span>
              <button onClick={() => setQty((q) => Math.min(10, Math.max(1, left || 10), q + 1))} aria-label="Increase">+</button>
            </div>
            <button className="btn btn-primary grow" onClick={add} disabled={busy}>Add to cart</button>
            <button
              className={"btn btn-ghost wish-btn" + (saved ? " on" : "")}
              onClick={() => void toggleWishlist(p.slug).catch((e) => setMsg({ text: errorText(e), ok: false }))}
              aria-label="Wishlist"
            >
              {saved ? "♥" : "♡"}
            </button>
          </div>
          {msg && (
            <div className={msg.ok ? "notice small" : "error small"}>
              {msg.text} {msg.ok && <Link href="/cart">View cart →</Link>}
            </div>
          )}

          {offer && (
            <div className="seller-box">
              <div>
                <span className="muted small">Sold by</span>{" "}
                <Link href={`/sellers/${offer.seller.slug}`}><strong>{offer.seller.isLooma ? "Athleap" : offer.seller.name}</strong></Link>
                {offer.seller.isLooma && <span className="tag tag-new">Official</span>}
                {offer.seller.rating != null && <div className="muted small">★ {offer.seller.rating} seller rating</div>}
              </div>
              <div className="small">
                {offer.express ? <span className="express"><LeapIcon />Leap</span> : null} {offer.express ? "Get it tomorrow" : "Delivery in 2–4 days"}
              </div>
            </div>
          )}

          {variant && variant.offers.length > 1 && (
            <div className="offers">
              <strong>{variant.offers.length} offers from different sellers</strong>
              {variant.offers.map((o) => (
                <label key={o.offerId} className={"offer" + (o.offerId === offer?.offerId ? " on" : "")}>
                  <input
                    type="radio"
                    name="offer"
                    checked={o.offerId === offer?.offerId}
                    onChange={() => {
                      setOfferId(o.offerId);
                      setMsg(null);
                    }}
                  />
                  <span className="grow">
                    <strong>{o.seller.isLooma ? "Athleap" : o.seller.name}</strong>
                    <span className="muted small">
                      {o.seller.rating != null ? ` ★ ${o.seller.rating} · ` : " "}
                      {o.express ? "Leap" : "Standard"}
                    </span>
                  </span>
                  <strong>{aed(o.priceFils)}</strong>
                </label>
              ))}
            </div>
          )}

          <ul className="perks small">
            <li>Free delivery on orders over {dirhams(150)}</li>
            <li>14-day free returns</li>
            <li>Cash on delivery available</li>
          </ul>

          {p.description && (
            <div className="pdp-desc">
              <h3>Overview</h3>
              <p>{p.description}</p>
            </div>
          )}
        </div>
      </div>

      {related.length > 0 && (
        <section className="section">
          <div className="section-head"><h2>You may also like</h2></div>
          <div className="rail">{related.map((x) => <ProductCard key={x.slug} p={x} />)}</div>
        </section>
      )}
    </div>
  );
}
