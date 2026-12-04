"use client";

import LogoMark from "./LogoMark";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import type { Category } from "@looma/api-client";
import { dirhams } from "@/lib/format";
import { useAuth } from "@/lib/auth";
import { useStore } from "@/lib/store";
import MobileMenu from "@/components/MobileMenu";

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
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" aria-label="Search" />
      <button type="submit" aria-label="Search">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></svg>
      </button>
    </form>
  );
}

export default function Header({ categories }: { categories: Category[] }) {
  const { cart, wishlist } = useStore();
  const { ready, user, signedIn, signOut } = useAuth();
  const router = useRouter();
  const count = cart.itemCount;
  return (
    <header className="header">
      <div className="topbar">
        <span>Free delivery on orders over {dirhams(150)}</span>
        <span className="hide-sm">Cash on delivery available</span>
        <span className="hide-sm">14-day returns</span>
      </div>
      <div className="utilbar hide-sm">
        <div className="container utilbar-inner">
          <Link href="/brands">Brands</Link>
          <Link href="/sell">Sell on Athleap</Link>
          <Link href="/orders">Track order</Link>
        </div>
      </div>
      <div className="header-main container">
        <MobileMenu categories={categories} />
        <Link href="/" className="logo" aria-label="Athleap home">
          <LogoMark size={34} />
          athleap
        </Link>
        <Suspense fallback={<div className="search" />}>
          <SearchBox />
        </Suspense>
        <nav className="header-icons">
          <Link href="/wishlist" className="icon-link" aria-label={wishlist.length > 0 ? `Wishlist, ${wishlist.length} saved` : "Wishlist"}>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M12 21s-7.5-4.6-9.5-9.3C1.1 8.3 3.4 4.5 7.1 4.5c2 0 3.5 1.1 4.9 2.8 1.4-1.7 2.9-2.8 4.9-2.8 3.7 0 6 3.8 4.6 7.2C19.5 16.4 12 21 12 21z" /></svg>
            <span className="hide-sm">Wishlist</span>
            {wishlist.length > 0 && <span className="badge">{wishlist.length}</span>}
          </Link>
          {ready && !signedIn && (
            <Link href="/signin" className="icon-link" aria-label="Sign in">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="8" r="4" /><path d="M4 21c0-4 4-6 8-6s8 2 8 6" /></svg>
              <span className="hide-sm">Sign in</span>
            </Link>
          )}
          {signedIn && (
            <details className="account-menu">
              <summary className="icon-link">
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="8" r="4" /><path d="M4 21c0-4 4-6 8-6s8 2 8 6" /></svg>
                <span className="hide-sm">{user?.name?.split(" ")[0] ?? "Account"}</span>
              </summary>
              <div className="account-pop">
                <Link href="/orders">My orders</Link>
                <Link href="/account">Account settings</Link>
                <Link href="/sell">Seller centre</Link>
                {user?.role === "ADMIN" && <Link href="/admin">Admin panel</Link>}
                <button
                  className="link-btn"
                  onClick={async () => {
                    await signOut();
                    router.push("/");
                  }}
                >
                  Sign out
                </button>
              </div>
            </details>
          )}
          <Link href="/cart" className="icon-link" aria-label={count > 0 ? `Cart, ${count} items` : "Cart"}>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M3 4h2l2.4 11.2a2 2 0 002 1.6h7.9a2 2 0 002-1.5L21 8H6.2" /><circle cx="10" cy="20" r="1.4" /><circle cx="18" cy="20" r="1.4" /></svg>
            <span className="hide-sm">Cart</span>
            {count > 0 && <span className="badge">{count}</span>}
          </Link>
        </nav>
      </div>
      <nav className="catnav" aria-label="Main">
        <ul className="container catnav-inner">
          {(["women", "men", "kids"] as const).map((g) => (
            <li key={g} className="mega-item">
              <Link href={`/shop?gender=${g}`}>{g}</Link>
              <div className="mega">
                <div className="container mega-inner">
                  <div>
                    <h5>Featured</h5>
                    <Link href={`/shop?gender=${g}&sort=new`}>New arrivals</Link>
                    <Link href={`/shop?gender=${g}&sale=1`}>Sale</Link>
                    <Link href={`/shop?gender=${g}&express=1`}>Leap delivery</Link>
                  </div>
                  <div className="mega-cats">
                    <h5>Shop by category</h5>
                    {categories.map((c) => (
                      <Link key={c.slug} href={`/shop?gender=${g}&category=${c.slug}`}>{c.name}</Link>
                    ))}
                  </div>
                </div>
              </div>
            </li>
          ))}
          <li><Link href="/shop?sort=new">New arrivals</Link></li>
          <li><Link href="/brands">Brands</Link></li>
          <li><Link href="/shop?sale=1" className="sale-link">Sale</Link></li>
        </ul>
      </nav>
    </header>
  );
}
