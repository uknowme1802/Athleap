import { notFound } from "next/navigation";
import { ApiError } from "@looma/api-client";
import { serverApi } from "@/lib/api";
import ProductCard from "@/components/ProductCard";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const s = await serverApi.catalog.seller(slug).catch(() => null);
  return { title: s ? `${s.isLooma ? "Athleap" : s.name} | Athleap` : "Seller | Athleap" };
}

export default async function SellerPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  let seller;
  try {
    seller = await serverApi.catalog.seller(slug);
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) notFound();
    throw e;
  }
  const items = await serverApi.catalog.products({ seller: [slug], limit: 60 }).catch(() => null);
  return (
    <div className="container section">
      <div className="seller-hero">
        <span className="brand-dot lg">{seller.name[0]}</span>
        <div>
          <h1>{seller.isLooma ? "Athleap" : seller.name} {seller.isLooma && <span className="tag tag-new">Official store</span>}</h1>
          <p className="muted">
            {seller.rating != null && <>★ {seller.rating} seller rating · </>}
            {seller.productCount} products
          </p>
        </div>
      </div>
      {items === null && <div className="error">We could not load this seller&apos;s products just now.</div>}
      <div className="grid wide">{items?.items.map((p) => <ProductCard key={p.slug} p={p} />)}</div>
    </div>
  );
}
