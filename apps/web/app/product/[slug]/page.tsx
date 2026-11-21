import { notFound } from "next/navigation";
import { getBrand, getProduct, products } from "@/lib/data";
import ProductView from "@/components/ProductView";

export function generateStaticParams() {
  return products.map((p) => ({ slug: p.slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const p = getProduct(slug);
  return { title: p ? `${p.name} | Looma` : "Product | Looma" };
}

export default async function ProductPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const p = getProduct(slug);
  if (!p || !getBrand(p.brandId)) notFound();
  return <ProductView slug={slug} />;
}
