"use client";

import { useEffect, useState } from "react";
import type { Brand, ProductSummary } from "@looma/api-client";
import ImageUploader from "@/components/ImageUploader";
import ProductImage from "@/components/ProductImage";
import { api } from "@/lib/api";
import { errorText } from "@/lib/store";
import { Tabs, useLoad } from "../ui";
import { PanelSkeleton } from "@/components/Skeleton";

type Tab = "products" | "brands";

export default function AdminMediaPage() {
  const [tab, setTab] = useState<Tab>("products");
  return (
    <>
      <h2>Pictures</h2>
      <p className="muted small">Upload product pictures and brand logos. Pictures are resized to three sizes and cleaned of hidden camera data. The first product picture is the main one.</p>
      <Tabs value={tab} options={[{ id: "products", label: "Products" }, { id: "brands", label: "Brand logos" }]} onChange={setTab} />
      {tab === "products" ? <Products /> : <Brands />}
    </>
  );
}

function Products() {
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  const { data, error, reload } = useLoad(() => api().catalog.products({ q: q || undefined, limit: 24 }), [q]);
  const [picked, setPicked] = useState<ProductSummary | null>(null);

  return (
    <>
      <form className="reply-row" style={{ margin: "12px 0" }} onSubmit={(e) => { e.preventDefault(); setQ(text.trim()); }}>
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Search products" aria-label="Search products" />
        <button className="btn btn-ghost">Search</button>
      </form>
      {error && <div className="error">{error}</div>}
      <div className="media-layout">
        <div className="media-list">
          {!data && !error && <PanelSkeleton />}
          {data?.items.length === 0 && <p className="muted">No products found.</p>}
          {data?.items.map((p) => (
            <button key={p.slug} className={"media-row" + (picked?.slug === p.slug ? " on" : "")} onClick={() => setPicked(p)}>
              <span className="media-thumb"><ProductImage images={p.images} category={p.category.slug} colour={p.colour} label={p.title} /></span>
              <span className="grow">
                <strong className="small">{p.title}</strong>
                <span className="muted small">{p.brand.name} · {p.images.length} {p.images.length === 1 ? "picture" : "pictures"}</span>
              </span>
            </button>
          ))}
        </div>
        <div className="media-edit">
          {picked ? <ProductEditor key={picked.slug} product={picked} onSaved={(urls) => { setPicked({ ...picked, images: urls }); reload(); }} /> : <p className="muted">Pick a product to manage its pictures.</p>}
        </div>
      </div>
    </>
  );
}

function ProductEditor({ product, onSaved }: { product: ProductSummary; onSaved: (urls: string[]) => void }) {
  const [urls, setUrls] = useState<string[]>(product.images);
  const [saved, setSaved] = useState(product.images);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const dirty = urls.join("|") !== saved.join("|");
  // "Saved." only describes what was saved: any later change clears it.
  useEffect(() => setMsg(null), [urls]);

  async function save() {
    setBusy(true);
    setMsg(null);
    try {
      await api().admin.setProductImages(product.slug, urls);
      setSaved(urls);
      setMsg("Saved. The shop shows the new pictures within a minute.");
      onSaved(urls);
    } catch (e) {
      setMsg(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="panel">
      <h3>{product.title}</h3>
      <ImageUploader value={urls} onChange={setUrls} max={10} label="Product pictures" disabled={busy} />
      {msg && <div className={msg.startsWith("Saved") ? "notice" : "error"}>{msg}</div>}
      <div className="admin-form-actions">
        <button className="btn btn-primary" disabled={busy || !dirty} onClick={save}>Save pictures</button>
        {dirty && <button className="btn btn-ghost" disabled={busy} onClick={() => setUrls(saved)}>Undo changes</button>}
      </div>
    </div>
  );
}

function Brands() {
  const { data, error, reload } = useLoad(() => api().catalog.brands(), []);
  const [picked, setPicked] = useState<string | null>(null);
  const brand = data?.find((b) => b.slug === picked) ?? null;

  return (
    <div className="media-layout" style={{ marginTop: 12 }}>
      <div className="media-list">
        {error && <div className="error">{error}</div>}
        {!data && !error && <PanelSkeleton />}
        {data?.map((b) => (
          <button key={b.slug} className={"media-row" + (picked === b.slug ? " on" : "")} onClick={() => setPicked(b.slug)}>
            <span className="media-thumb">{b.logoUrl ? /* eslint-disable-next-line @next/next/no-img-element */ <img src={b.logoUrl} alt="" /> : <span className="muted small">None</span>}</span>
            <span className="grow"><strong className="small">{b.name}</strong><span className="muted small">{b.logoUrl ? "Has a logo" : "No logo yet"}</span></span>
          </button>
        ))}
      </div>
      <div className="media-edit">{brand ? <BrandEditor key={brand.slug} brand={brand} onSaved={reload} /> : <p className="muted">Pick a brand to set its logo.</p>}</div>
    </div>
  );
}

function BrandEditor({ brand, onSaved }: { brand: Brand; onSaved: () => void }) {
  const [urls, setUrls] = useState<string[]>(brand.logoUrl ? [brand.logoUrl] : []);
  const [saved, setSaved] = useState<string[]>(brand.logoUrl ? [brand.logoUrl] : []);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const dirty = urls.join("|") !== saved.join("|");
  useEffect(() => setMsg(null), [urls]);

  async function save() {
    setBusy(true);
    setMsg(null);
    try {
      await api().admin.setBrandLogo(brand.slug, urls[0] ?? null);
      setSaved(urls);
      onSaved();
      setMsg("Saved.");
    } catch (e) {
      setMsg(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="panel">
      <h3>{brand.name}</h3>
      <ImageUploader value={urls} onChange={setUrls} max={1} label="Brand logo" disabled={busy} />
      {msg && <div className={msg === "Saved." ? "notice" : "error"}>{msg}</div>}
      <div className="admin-form-actions">
        <button className="btn btn-primary" disabled={busy || !dirty} onClick={save}>Save logo</button>
        {dirty && <button className="btn btn-ghost" disabled={busy} onClick={() => setUrls(saved)}>Undo changes</button>}
      </div>
    </div>
  );
}
