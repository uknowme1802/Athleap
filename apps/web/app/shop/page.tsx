import { Suspense } from "react";
import ShopView from "@/components/ShopView";

export const metadata = { title: "Shop | Looma" };

export default function ShopPage() {
  return (
    <Suspense fallback={<div className="container section">Loading…</div>}>
      <ShopView />
    </Suspense>
  );
}
