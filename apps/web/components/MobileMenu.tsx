"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Category } from "@looma/api-client";
import { useAuth } from "@/lib/auth";

const GENDERS = [
  { id: "women", label: "Women" },
  { id: "men", label: "Men" },
  { id: "kids", label: "Kids" },
] as const;

/**
 * The menu for small screens: a button in the header that opens a drawer with the same links as the
 * desktop menu (women, men and kids each open to their categories), plus the links from the top bar.
 */
export default function MobileMenu({ categories }: { categories: Category[] }) {
  const [open, setOpen] = useState(false);
  const [section, setSection] = useState<string | null>(null);
  const path = usePathname();
  const { user, signedIn } = useAuth();
  const closeRef = useRef<HTMLButtonElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  // Going to another page closes the menu.
  useEffect(() => setOpen(false), [path]);

  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus();
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    // The drawer is only for small screens: widening the window past that closes it.
    const media = window.matchMedia("(min-width: 901px)");
    const onWide = () => media.matches && setOpen(false);
    document.addEventListener("keydown", onKey);
    media.addEventListener("change", onWide);
    return () => {
      document.removeEventListener("keydown", onKey);
      media.removeEventListener("change", onWide);
      document.body.style.overflow = previous;
      buttonRef.current?.focus();
    };
  }, [open]);

  const close = () => setOpen(false);

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className="menu-btn"
        aria-label="Open menu"
        aria-expanded={open}
        aria-controls="mobile-menu"
        onClick={() => setOpen(true)}
      >
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="square" aria-hidden="true">
          <path d="M3 6h18M3 12h18M3 18h18" />
        </svg>
      </button>
      {open &&
        createPortal(
          <div className="drawer-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
            <aside id="mobile-menu" className="drawer" role="dialog" aria-modal="true" aria-label="Menu">
              <div className="drawer-head">
                <span className="logo">athleap</span>
                <button ref={closeRef} type="button" className="menu-btn" aria-label="Close menu" onClick={close}>
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="square" aria-hidden="true">
                    <path d="M5 5l14 14M19 5L5 19" />
                  </svg>
                </button>
              </div>
              {/* Choosing any link closes the menu. Going to another category keeps the same page path, so waiting for the path to change is not enough. */}
              <nav className="drawer-body" aria-label="Main" onClick={(e) => (e.target as HTMLElement).closest("a") && close()}>
                {GENDERS.map((g) => (
                  <div key={g.id} className="drawer-group">
                    <button
                      type="button"
                      className="drawer-row"
                      aria-expanded={section === g.id}
                      onClick={() => setSection(section === g.id ? null : g.id)}
                    >
                      <span>{g.label}</span>
                      <svg className={"chev" + (section === g.id ? " up" : "")} width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" aria-hidden="true">
                        <path d="M5 9l7 7 7-7" />
                      </svg>
                    </button>
                    {section === g.id && (
                      <div className="drawer-sub">
                        <Link href={`/shop?gender=${g.id}`}>All {g.label.toLowerCase()}</Link>
                        <Link href={`/shop?gender=${g.id}&sort=new`}>New arrivals</Link>
                        <Link href={`/shop?gender=${g.id}&sale=1`}>Sale</Link>
                        <Link href={`/shop?gender=${g.id}&express=1`}>Leap delivery</Link>
                        <span className="drawer-label">Shop by category</span>
                        {categories.map((c) => (
                          <Link key={c.slug} href={`/shop?gender=${g.id}&category=${c.slug}`}>{c.name}</Link>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
                <Link href="/shop?sort=new" className="drawer-row">New arrivals</Link>
                <Link href="/brands" className="drawer-row">Brands</Link>
                <Link href="/shop?sale=1" className="drawer-row sale-link">Sale</Link>

                <div className="drawer-more">
                  <Link href="/orders">Track order</Link>
                  <Link href="/wishlist">Wishlist</Link>
                  <Link href="/sell">Sell on Athleap</Link>
                  {signedIn ? (
                    <>
                      <Link href="/account">{user?.name ? `${user.name.split(" ")[0]}'s account` : "My account"}</Link>
                      {user?.role === "ADMIN" && <Link href="/admin">Admin panel</Link>}
                    </>
                  ) : (
                    <Link href="/signin">Sign in</Link>
                  )}
                </div>
              </nav>
            </aside>
          </div>,
          document.body,
        )}
    </>
  );
}
