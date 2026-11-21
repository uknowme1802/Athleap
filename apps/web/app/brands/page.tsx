import Link from "next/link";
import { brands, products } from "@/lib/data";

export const metadata = { title: "Brands | Looma" };

export default function BrandsPage() {
  return (
    <div className="container section">
      <h1>Brands</h1>
      <p className="muted">Placeholder brands for the demo. Real brands appear once authorised sellers list their stock.</p>
      <div className="brand-grid">
        {brands.map((b) => (
          <Link key={b.id} href={`/shop?brand=${b.id}`} className="brand-card" style={{ borderTopColor: b.color }}>
            <span className="brand-dot lg" style={{ background: b.color }}>{b.name[0]}</span>
            <strong>{b.name}</strong>
            <span className="muted small">{b.tagline}</span>
            <span className="small">{products.filter((p) => p.brandId === b.id).length} products →</span>
          </Link>
        ))}
      </div>
    </div>
  );
}
