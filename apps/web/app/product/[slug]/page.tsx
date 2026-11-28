import type { Metadata } from "next";
import ProductView from "@/components/ProductView";
import { serverApi } from "@/lib/api";
import { load } from "@/lib/server";
import { ApiError } from "@looma/api-client";
import { notFound } from "next/navigation";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  try {
    const p = await serverApi.catalog.product(slug);
    return { title: `${p.title} | Athleap`, description: p.description ?? undefined };
  } catch {
    return { title: "Product | Athleap" };
  }
}

export default async function ProductPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  let product;
  try {
    product = await serverApi.catalog.product(slug);
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) notFound();
    throw e;
  }
  const related = await load(
    serverApi.catalog.products({ category: [product.category.slug], gender: [product.gender.toLowerCase()], limit: 9 }),
    { total: 0, page: 1, limit: 9, items: [] },
  );
  return <ProductView product={product} related={related.data.items.filter((x) => x.slug !== slug).slice(0, 8)} />;
}
