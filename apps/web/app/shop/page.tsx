import { Suspense } from "react";
import ShopView from "@/components/ShopView";
import { serverApi } from "@/lib/api";
import { load } from "@/lib/server";
import { toProductQuery } from "@/lib/shop-query";
import type { SearchResult } from "@looma/api-client";
import { ShopSkeleton } from "@/components/Skeleton";

export const metadata = { title: "Shop | Athleap" };
// Results depend on live stock and prices, so this page is built per request.
export const dynamic = "force-dynamic";

const EMPTY: SearchResult = { engine: "database", total: 0, page: 1, limit: 24, items: [], facets: {} };

export default async function ShopPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = toProductQuery(await searchParams);
  const [result, brands, categories] = await Promise.all([
    load(serverApi.search.find(query), EMPTY),
    load(serverApi.catalog.brands(), []),
    load(serverApi.catalog.categories(), []),
  ]);
  return (
    <Suspense fallback={<ShopSkeleton />}>
      <ShopView result={result.data} brands={brands.data} categories={categories.data} failed={result.failed} />
    </Suspense>
  );
}
