import Link from "next/link";
import { serverApi } from "@/lib/api";
import { brandColor } from "@/lib/art";
import { load } from "@/lib/server";

export const metadata = { title: "Brands | Athleap" };
export const dynamic = "force-dynamic";

export default async function BrandsPage() {
  const { data: brands, failed } = await load(serverApi.catalog.brands(), []);
  return (
    <div className="container section">
      <h1>Brands</h1>
      {failed && <div className="error">We could not load brands just now. Please refresh in a moment.</div>}
      <div className="brand-grid">
        {brands.map((b) => (
          <Link key={b.slug} href={`/shop?brand=${b.slug}`} className="brand-card" style={{ borderTopColor: brandColor(b.slug) }}>
            {b.logoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={b.logoUrl} alt="" className="brand-logo lg" />
            ) : (
              <span className="brand-dot lg" style={{ background: brandColor(b.slug) }}>{b.name[0]}</span>
            )}
            <strong>{b.name}</strong>
            {b.tagline && <span className="muted small">{b.tagline}</span>}
            <span className="small">{b.productCount} products →</span>
          </Link>
        ))}
      </div>
    </div>
  );
}
