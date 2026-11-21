"use client";

import { useMemo, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  bestOffer,
  brands,
  categories,
  genders,
  getBrand,
  getCategory,
  products,
  sellers,
  type Product,
} from "@/lib/data";
import ProductCard from "./ProductCard";

const shoeSizes = ["28", "29", "30", "31", "32", "33", "34", "35", "36", "37", "38", "39", "40", "41", "42", "43", "44", "45", "46"];
const apparelSizes = ["XS", "S", "M", "L", "XL", "XXL", "4-5Y", "6-7Y", "8-9Y", "10-11Y", "12-13Y"];

const sorts = [
  { id: "relevance", name: "Recommended" },
  { id: "popular", name: "Most popular" },
  { id: "new", name: "New arrivals" },
  { id: "price-asc", name: "Price: low to high" },
  { id: "price-desc", name: "Price: high to low" },
  { id: "rating", name: "Top rated" },
];

const list = (v: string | null) => (v ? v.split(",").filter(Boolean) : []);

export default function ShopView() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);

  const f = {
    q: params.get("q") ?? "",
    brand: list(params.get("brand")),
    category: list(params.get("category")),
    gender: list(params.get("gender")),
    size: list(params.get("size")),
    seller: list(params.get("seller")),
    min: params.get("min") ?? "",
    max: params.get("max") ?? "",
    sale: params.get("sale") === "1",
    express: params.get("express") === "1",
    sort: params.get("sort") ?? "relevance",
  };

  const update = (key: string, value: string | null) => {
    const next = new URLSearchParams(params.toString());
    if (value === null || value === "") next.delete(key);
    else next.set(key, value);
    router.replace(`${pathname}?${next.toString()}`, { scroll: false });
  };
  const toggle = (key: string, value: string) => {
    const cur = list(params.get(key));
    const nxt = cur.includes(value) ? cur.filter((x) => x !== value) : [...cur, value];
    update(key, nxt.join(","));
  };

  const results = useMemo(() => {
    const q = f.q.toLowerCase();
    const min = Number(f.min) || 0;
    const max = Number(f.max) || Infinity;
    let r = products.filter((p: Product) => {
      const o = bestOffer(p);
      if (q) {
        const hay = `${p.name} ${getBrand(p.brandId)?.name} ${getCategory(p.category)?.name} ${p.colorName} ${p.gender}`.toLowerCase();
        if (!q.split(/\s+/).every((w) => hay.includes(w))) return false;
      }
      if (f.brand.length && !f.brand.includes(p.brandId)) return false;
      if (f.category.length && !f.category.includes(p.category)) return false;
      if (f.gender.length && !f.gender.includes(p.gender)) return false;
      if (f.seller.length && !p.offers.some((x) => f.seller.includes(x.sellerId))) return false;
      if (f.size.length && !f.size.some((s) => p.offers.some((x) => (x.stock[s] ?? 0) > 0))) return false;
      if (o.price < min || o.price > max) return false;
      if (f.sale && !p.offers.some((x) => x.wasPrice)) return false;
      if (f.express && !p.offers.some((x) => x.express)) return false;
      return true;
    });
    const price = (p: Product) => bestOffer(p).price;
    if (f.sort === "price-asc") r = [...r].sort((a, b) => price(a) - price(b));
    if (f.sort === "price-desc") r = [...r].sort((a, b) => price(b) - price(a));
    if (f.sort === "rating") r = [...r].sort((a, b) => b.rating - a.rating);
    if (f.sort === "popular") r = [...r].sort((a, b) => b.reviews - a.reviews);
    if (f.sort === "new") r = [...r].sort((a, b) => Number(b.isNew) - Number(a.isNew));
    return r;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);

  const title = (() => {
    if (f.q) return `Results for “${f.q}”`;
    const parts: string[] = [];
    if (f.gender.length === 1) parts.push(genders.find((g) => g.id === f.gender[0])!.name + "'s");
    if (f.brand.length === 1) parts.push(getBrand(f.brand[0])!.name);
    if (f.category.length === 1) parts.push(getCategory(f.category[0])!.name);
    if (f.sale) parts.push("Sale");
    return parts.length ? parts.join(" ") : "All products";
  })();

  const activeCount =
    f.brand.length + f.category.length + f.gender.length + f.size.length + f.seller.length +
    (f.min ? 1 : 0) + (f.max ? 1 : 0) + (f.sale ? 1 : 0) + (f.express ? 1 : 0);

  return (
    <div className="container shop">
      <div className="shop-head">
        <div>
          <h1>{title}</h1>
          <span className="muted">{results.length} items</span>
        </div>
        <div className="shop-tools">
          <button className="btn btn-ghost show-sm" onClick={() => setOpen(true)}>
            Filters{activeCount ? ` (${activeCount})` : ""}
          </button>
          <label className="sort">
            <span className="hide-sm">Sort by</span>
            <select value={f.sort} onChange={(e) => update("sort", e.target.value)}>
              {sorts.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </label>
        </div>
      </div>

      <div className="shop-body">
        <aside className={"filters" + (open ? " open" : "")}>
          <div className="filters-head show-sm">
            <strong>Filters</strong>
            <button className="link-btn" onClick={() => setOpen(false)}>Done</button>
          </div>
          {activeCount > 0 && (
            <button className="link-btn" onClick={() => router.replace(pathname + (f.q ? `?q=${encodeURIComponent(f.q)}` : ""))}>
              Clear all filters
            </button>
          )}
          <FilterGroup title="Gender">
            {genders.map((g) => (
              <Check key={g.id} label={g.name} checked={f.gender.includes(g.id)} onChange={() => toggle("gender", g.id)} />
            ))}
          </FilterGroup>
          <FilterGroup title="Category">
            {categories.map((c) => (
              <Check key={c.id} label={c.name} checked={f.category.includes(c.id)} onChange={() => toggle("category", c.id)} />
            ))}
          </FilterGroup>
          <FilterGroup title="Brand">
            {brands.map((b) => (
              <Check key={b.id} label={b.name} checked={f.brand.includes(b.id)} onChange={() => toggle("brand", b.id)} />
            ))}
          </FilterGroup>
          <FilterGroup title="Shoe size (EU)">
            <div className="size-grid">
              {shoeSizes.map((s) => (
                <button key={s} className={"size-chip" + (f.size.includes(s) ? " on" : "")} onClick={() => toggle("size", s)}>{s}</button>
              ))}
            </div>
          </FilterGroup>
          <FilterGroup title="Clothing size">
            <div className="size-grid">
              {apparelSizes.map((s) => (
                <button key={s} className={"size-chip" + (f.size.includes(s) ? " on" : "")} onClick={() => toggle("size", s)}>{s}</button>
              ))}
            </div>
          </FilterGroup>
          <FilterGroup title="Price (AED)">
            <div className="price-row">
              <input type="number" min={0} placeholder="Min" defaultValue={f.min} onBlur={(e) => update("min", e.target.value)} />
              <span>–</span>
              <input type="number" min={0} placeholder="Max" defaultValue={f.max} onBlur={(e) => update("max", e.target.value)} />
            </div>
          </FilterGroup>
          <FilterGroup title="Deals and delivery">
            <Check label="On sale" checked={f.sale} onChange={() => update("sale", f.sale ? null : "1")} />
            <Check label="Express delivery" checked={f.express} onChange={() => update("express", f.express ? null : "1")} />
          </FilterGroup>
          <FilterGroup title="Seller">
            {sellers.map((s) => (
              <Check key={s.id} label={s.firstParty ? "Sold by Looma" : s.name} checked={f.seller.includes(s.id)} onChange={() => toggle("seller", s.id)} />
            ))}
          </FilterGroup>
        </aside>

        <section className="grid">
          {results.map((p) => <ProductCard key={p.id} p={p} />)}
          {results.length === 0 && (
            <div className="empty">
              <h3>No products match these filters</h3>
              <p className="muted">Try removing a filter or searching for something else.</p>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

function FilterGroup({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <details className="fgroup" open>
      <summary>{title}</summary>
      <div className="fgroup-body">{children}</div>
    </details>
  );
}

function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: () => void }) {
  return (
    <label className="check">
      <input type="checkbox" checked={checked} onChange={onChange} />
      <span>{label}</span>
    </label>
  );
}
