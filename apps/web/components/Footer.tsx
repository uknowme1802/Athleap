import Link from "next/link";
import type { Category } from "@looma/api-client";

export default function Footer({ categories }: { categories: Category[] }) {
  return (
    <footer className="footer">
      <div className="container footer-grid">
        <div>
          <h4>Support</h4>
          <Link href="/orders">Track my order</Link>
          <span>Delivery across all 7 emirates</span>
          <span>14-day free returns</span>
          <span>Cash on delivery</span>
        </div>
        <div>
          <h4>Shop</h4>
          {categories.slice(0, 6).map((c) => (
            <Link key={c.slug} href={`/shop?category=${c.slug}`}>{c.name}</Link>
          ))}
          <Link href="/shop?sale=1">Sale</Link>
        </div>
        <div>
          <h4>Sell</h4>
          <Link href="/sell">Seller centre</Link>
          <Link href="/sell">Become a seller</Link>
          <Link href="/brands">Brands</Link>
        </div>
        <div>
          <h4>Athleap</h4>
          <p className="muted">Branded sportswear, sneakers and streetwear from trusted sellers across the UAE.</p>
          <Link href="/account">My account</Link>
          <Link href="/wishlist">Wishlist</Link>
        </div>
      </div>
      <div className="container">
        <div className="footer-bottom muted">© 2026 Athleap. All rights reserved.</div>
      </div>
    </footer>
  );
}
