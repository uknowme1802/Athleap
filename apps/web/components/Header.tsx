"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { categories } from "@/lib/data";
import { useStore } from "@/lib/store";

function SearchBox() {
  const router = useRouter();
  const params = useSearchParams();
  const [q, setQ] = useState(params.get("q") ?? "");
  return (
    <form
      className="search"
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        router.push(q.trim() ? `/shop?q=${encodeURIComponent(q.trim())}` : "/shop");
      }}
    >
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search shoes, jackets, brands…" aria-label="Search" />
      <button type="submit" aria-label="Search">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>
      </button>
    </form>
  );
}

export default function Header() {
  const { cart, wishlist } = useStore();
  const count = cart.reduce((s, i) => s + i.qty, 0);
  return (
    <header className="header">
      <div className="topbar">
        <span>Free delivery across the UAE on orders over AED 150</span>
        <span className="hide-sm">Cash on delivery available · 14-day returns</span>
        <Link href="/sell">Sell on Looma</Link>
      </div>
      <div className="header-main container">
        <Link href="/" className="logo" aria-label="Looma home">
          <span className="logo-mark">L</span>looma
        </Link>
        <Suspense fallback={<div className="search" />}>
          <SearchBox />
        </Suspense>
        <nav className="header-icons">
          <Link href="/wishlist" className="icon-link">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 21s-7.5-4.6-9.5-9.3C1.1 8.3 3.4 4.5 7.1 4.5c2 0 3.5 1.1 4.9 2.8 1.4-1.7 2.9-2.8 4.9-2.8 3.7 0 6 3.8 4.6 7.2C19.5 16.4 12 21 12 21z" /></svg>
            <span className="hide-sm">Wishlist</span>
            {wishlist.length > 0 && <span className="badge">{wishlist.length}</span>}
          </Link>
          <Link href="/cart" className="icon-link">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M3 4h2l2.4 11.2a2 2 0 002 1.6h7.9a2 2 0 002-1.5L21 8H6.2" /><circle cx="10" cy="20" r="1.4" /><circle cx="18" cy="20" r="1.4" /></svg>
            <span className="hide-sm">Cart</span>
            {count > 0 && <span className="badge">{count}</span>}
          </Link>
        </nav>
      </div>
      <nav className="catnav">
        <div className="container catnav-inner">
          <Link href="/shop?gender=men">Men</Link>
          <Link href="/shop?gender=women">Women</Link>
          <Link href="/shop?gender=kids">Kids</Link>
          <span className="sep" />
          {categories.map((c) => (
            <Link key={c.id} href={`/shop?category=${c.id}`}>{c.name}</Link>
          ))}
          <span className="sep" />
          <Link href="/brands">Brands</Link>
          <Link href="/shop?sale=1" className="sale-link">Sale</Link>
        </div>
      </nav>
    </header>
  );
}
