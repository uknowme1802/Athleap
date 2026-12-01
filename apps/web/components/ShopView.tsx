"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { Brand, Category, SearchResult } from "@looma/api-client";
import { APPAREL_SIZES, GENDERS, SHOE_SIZES, SORTS } from "@/lib/constants";
import ProductCard from "./ProductCard";

const list = (v: string | null) => (v ? v.split(",").filter(Boolean) : []);

export default function ShopView({
  result,
  brands,
  categories,
  failed,
}: {
  result: SearchResult;
  brands: Brand[];
  categories: Category[];
  failed: boolean;
}) {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  // On a phone the filter panel works on a copy of the filters. Nothing changes on the page until Apply is tapped.
  const [draft, setDraft] = useState<string | null>(null);
  const [formKey, setFormKey] = useState(0);
  const sp = draft !== null ? new URLSearchParams(draft) : params;

  const read = (p: URLSearchParams) => ({
    q: p.get("q") ?? "",
    brand: list(p.get("brand")),
    category: list(p.get("category")),
    gender: list(p.get("gender")),
    size: list(p.get("size")),
    min: p.get("min") ?? "",
    max: p.get("max") ?? "",
    sale: p.get("sale") === "1",
    express: p.get("express") === "1",
    sort: p.get("sort") ?? "relevance",
  });
  const countOf = (x: ReturnType<typeof read>) =>
    x.brand.length + x.category.length + x.gender.length + x.size.length + (x.min ? 1 : 0) + (x.max ? 1 : 0) + (x.sale ? 1 : 0) + (x.express ? 1 : 0);
  /** What is chosen in the panel (the draft while it is open). */
  const f = read(sp);
  /** What the page is actually showing. */
  const applied = read(params);

  /** Changing a filter goes back to page 1 and asks the server for fresh results. */
  const update = (key: string, value: string | null) => {
    const next = new URLSearchParams(sp.toString());
    if (value === null || value === "") next.delete(key);
    else next.set(key, value);
    if (key !== "page") next.delete("page");
    if (draft !== null) setDraft(next.toString());
    else router.replace(`${pathname}?${next.toString()}`, { scroll: false });
  };
  const openPanel = () => {
    setDraft(params.toString());
    setFormKey((k) => k + 1);
    setOpen(true);
  };
  const closePanel = () => {
    setDraft(null);
    setOpen(false);
  };
  const applyPanel = () => {
    const query = new URLSearchParams(draft ?? params.toString());
    query.delete("page");
    router.replace(`${pathname}?${query.toString()}`, { scroll: false });
    closePanel();
  };
  const clearAll = () => {
    const q = f.q ? `?q=${encodeURIComponent(f.q)}` : "";
    if (draft !== null) {
      setDraft(q.slice(1));
      setFormKey((k) => k + 1);
    } else router.replace(pathname + q);
  };
  const toggle = (key: string, value: string) => {
    const cur = list(sp.get(key));
    update(key, (cur.includes(value) ? cur.filter((x) => x !== value) : [...cur, value]).join(","));
  };
  const goToPage = (n: number) => {
    const next = new URLSearchParams(params.toString());
    if (n <= 1) next.delete("page");
    else next.set("page", String(n));
    return `${pathname}?${next.toString()}`;
  };

  // While the filter panel covers the screen on a phone, the page behind it does not scroll.
  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, [open]);

  const brandName = (slug: string) => brands.find((b) => b.slug === slug)?.name ?? slug;
  const categoryName = (slug: string) => categories.find((c) => c.slug === slug)?.name ?? slug;

  const title = (() => {
    const f = applied;
    if (f.q) return `Results for “${f.q}”`;
    const parts: string[] = [];
    if (f.gender.length === 1) parts.push((GENDERS.find((g) => g.id === f.gender[0])?.name ?? f.gender[0]) + "'s");
    if (f.brand.length === 1) parts.push(brandName(f.brand[0]));
    if (f.category.length === 1) parts.push(categoryName(f.category[0]));
    if (f.sale) parts.push("Sale");
    return parts.length ? parts.join(" ") : "All products";
  })();

  const activeCount = countOf(applied);
  const panelCount = countOf(f);
  const pages = Math.max(1, Math.ceil(result.total / result.limit));
  const count = (facet: string, key: string) => result.facets[facet]?.[key];

  return (
    <div className="container shop">
      <div className="shop-head">
        <div>
          <h1>{title}</h1>
          <span className="muted">{result.total} items</span>
        </div>
        <div className="shop-tools">
          <button className="btn btn-ghost show-sm" onClick={openPanel}>
            Filters{activeCount ? ` (${activeCount})` : ""}
          </button>
          <label className="sort">
            <span className="hide-sm">Sort by</span>
            <select value={f.sort} onChange={(e) => update("sort", e.target.value === "relevance" ? null : e.target.value)}>
              {SORTS.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </label>
        </div>
      </div>

      <div className="shop-body">
        <aside className={"filters" + (open ? " open" : "")}>
          <div className="filters-head show-sm">
            <strong>Filters</strong>
            <button className="link-btn" onClick={closePanel}>Close</button>
          </div>
          {panelCount > 0 && (
            <button className="link-btn" onClick={clearAll}>
              Clear all filters
            </button>
          )}
          <FilterGroup title="Gender">
            {GENDERS.map((g) => (
              <Check key={g.id} label={g.name} count={count("gender", g.id.toUpperCase())} checked={f.gender.includes(g.id)} onChange={() => toggle("gender", g.id)} />
            ))}
          </FilterGroup>
          <FilterGroup title="Category">
            {categories.map((c) => (
              <Check key={c.slug} label={c.name} count={count("categorySlug", c.slug)} checked={f.category.includes(c.slug)} onChange={() => toggle("category", c.slug)} />
            ))}
          </FilterGroup>
          <FilterGroup title="Brand">
            {brands.map((b) => (
              <Check key={b.slug} label={b.name} count={count("brandSlug", b.slug)} checked={f.brand.includes(b.slug)} onChange={() => toggle("brand", b.slug)} />
            ))}
          </FilterGroup>
          <FilterGroup title="Shoe size (EU)">
            <div className="size-grid">
              {SHOE_SIZES.map((s) => (
                <button key={s} className={"size-chip" + (f.size.includes(s) ? " on" : "")} onClick={() => toggle("size", s)}>{s}</button>
              ))}
            </div>
          </FilterGroup>
          <FilterGroup title="Clothing size">
            <div className="size-grid">
              {APPAREL_SIZES.map((s) => (
                <button key={s} className={"size-chip" + (f.size.includes(s) ? " on" : "")} onClick={() => toggle("size", s)}>{s}</button>
              ))}
            </div>
          </FilterGroup>
          <FilterGroup title="Price">
            <div className="price-row">
              <input key={"min" + formKey} type="number" min={0} placeholder="Min" defaultValue={f.min} onChange={draft !== null ? (e) => update("min", e.target.value) : undefined} onBlur={draft === null ? (e) => update("min", e.target.value) : undefined} />
              <span>–</span>
              <input key={"max" + formKey} type="number" min={0} placeholder="Max" defaultValue={f.max} onChange={draft !== null ? (e) => update("max", e.target.value) : undefined} onBlur={draft === null ? (e) => update("max", e.target.value) : undefined} />
            </div>
          </FilterGroup>
          <FilterGroup title="Deals and delivery">
            <Check label="On sale" checked={f.sale} onChange={() => update("sale", f.sale ? null : "1")} />
            <Check label="Leap delivery" checked={f.express} onChange={() => update("express", f.express ? null : "1")} />
          </FilterGroup>
          <div className="filters-apply show-sm">
            <button className="btn btn-ghost" onClick={closePanel}>Cancel</button>
            <button className="btn btn-primary" onClick={applyPanel}>Apply filters{panelCount ? ` (${panelCount})` : ""}</button>
          </div>
        </aside>

        <section>
          {failed && (
            <div className="error">We could not load products just now. Please refresh in a moment.</div>
          )}
          <div className="grid">
            {result.items.map((p) => <ProductCard key={p.slug} p={p} />)}
            {result.items.length === 0 && !failed && (
              <div className="empty">
                <h3>No products match these filters</h3>
                <p className="muted">Try removing a filter or searching for something else.</p>
              </div>
            )}
          </div>
          {pages > 1 && (
            <nav className="row-between" style={{ marginTop: 24 }} aria-label="Pages">
              {result.page > 1 ? <Link className="btn btn-ghost" href={goToPage(result.page - 1)}>← Previous</Link> : <span />}
              <span className="muted">Page {result.page} of {pages}</span>
              {result.page < pages ? <Link className="btn btn-ghost" href={goToPage(result.page + 1)}>Next →</Link> : <span />}
            </nav>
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

function Check({ label, count, checked, onChange }: { label: string; count?: number; checked: boolean; onChange: () => void }) {
  return (
    <label className="check">
      <input type="checkbox" checked={checked} onChange={onChange} />
      <span>{label}{count !== undefined && <span className="muted"> ({count})</span>}</span>
    </label>
  );
}
