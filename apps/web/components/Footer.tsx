import Link from "next/link";
import { categories } from "@/lib/data";

export default function Footer() {
  return (
    <footer className="footer">
      <div className="container footer-grid">
        <div>
          <div className="logo logo-footer"><span className="logo-mark">L</span>looma</div>
          <p className="muted">Branded sportswear, sneakers and streetwear from trusted sellers across the UAE.</p>
        </div>
        <div>
          <h4>Shop</h4>
          {categories.slice(0, 5).map((c) => (
            <Link key={c.id} href={`/shop?category=${c.id}`}>{c.name}</Link>
          ))}
        </div>
        <div>
          <h4>Sell</h4>
          <Link href="/sell">Seller dashboard</Link>
          <Link href="/sell">Become a seller</Link>
          <Link href="/brands">Brands</Link>
        </div>
        <div>
          <h4>Help</h4>
          <span>Delivery across all 7 emirates</span>
          <span>14-day free returns</span>
          <span>Cash on delivery</span>
        </div>
      </div>
      <div className="container footer-bottom muted">
        © 2026 Looma (working name). Demo build with placeholder brands, products and images.
      </div>
    </footer>
  );
}
