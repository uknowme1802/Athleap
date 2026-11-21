import { notFound } from "next/navigation";
import { getSeller, sellerProducts, sellers } from "@/lib/data";
import ProductCard from "@/components/ProductCard";

export function generateStaticParams() {
  return sellers.map((s) => ({ id: s.id }));
}

export default async function SellerPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const s = getSeller(id);
  if (!s) notFound();
  const items = sellerProducts(s.id);
  return (
    <div className="container section">
      <div className="seller-hero">
        <span className="brand-dot lg">{s.name[0]}</span>
        <div>
          <h1>{s.firstParty ? "Looma" : s.name} {s.firstParty && <span className="tag tag-new">Official store</span>}</h1>
          <p className="muted">★ {s.rating} from {s.ratingCount.toLocaleString()} ratings · {s.location} · {items.length} products</p>
        </div>
      </div>
      <div className="grid wide">{items.map((p) => <ProductCard key={p.id} p={p} />)}</div>
    </div>
  );
}
