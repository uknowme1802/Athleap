"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { brands, categories, genders, getBrand, sellerProducts, sellers, type CategoryId } from "@/lib/data";
import { aed } from "@/lib/format";

interface Draft {
  id: string;
  name: string;
  brandId: string;
  category: CategoryId;
  gender: string;
  price: number;
  stock: number;
  status: "In review";
}

const KEY = "looma.seller.drafts.v1";

export default function SellPage() {
  const [sellerId, setSellerId] = useState("marina-sports");
  const [tab, setTab] = useState<"overview" | "listings" | "add">("overview");
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const seller = sellers.find((s) => s.id === sellerId)!;
  const listings = useMemo(() => sellerProducts(sellerId), [sellerId]);

  useEffect(() => {
    try { setDrafts(JSON.parse(localStorage.getItem(KEY) ?? "[]")); } catch {}
  }, []);
  const saveDrafts = (d: Draft[]) => {
    setDrafts(d);
    try { localStorage.setItem(KEY, JSON.stringify(d)); } catch {}
  };

  const rows = listings.map((p) => {
    const o = p.offers.find((x) => x.sellerId === sellerId)!;
    const units = Object.values(o.stock).reduce((a, b) => a + b, 0);
    const winning = p.offers[0].sellerId === sellerId;
    return { p, o, units, winning };
  });
  const totalUnits = rows.reduce((s, r) => s + r.units, 0);
  const lowStock = rows.filter((r) => r.units < 15).length;
  const buyBox = rows.filter((r) => r.winning).length;
  // Illustrative numbers for the demo dashboard.
  const sales = rows.reduce((s, r) => s + r.o.price * ((Number(r.p.id) % 5) + 1), 0);
  const commissionRate = seller.firstParty ? 0 : 0.15;

  return (
    <div className="container section">
      <div className="row-between wrap">
        <div>
          <span className="eyebrow">Seller Centre</span>
          <h1>{seller.firstParty ? "Looma (your own stock)" : seller.name}</h1>
        </div>
        <label className="sort">
          <span>Viewing as</span>
          <select value={sellerId} onChange={(e) => setSellerId(e.target.value)}>
            {sellers.map((s) => <option key={s.id} value={s.id}>{s.firstParty ? "Looma (first-party)" : s.name}</option>)}
          </select>
        </label>
      </div>

      <div className="tabs">
        {(["overview", "listings", "add"] as const).map((t) => (
          <button key={t} className={"tab" + (tab === t ? " on" : "")} onClick={() => setTab(t)}>
            {t === "overview" ? "Overview" : t === "listings" ? `Listings (${rows.length + drafts.length})` : "Add a listing"}
          </button>
        ))}
      </div>

      {tab === "overview" && (
        <>
          <div className="stats">
            <Stat label="Sales, last 30 days" value={aed(sales)} />
            <Stat label="Live listings" value={String(rows.length)} />
            <Stat label="Units in stock" value={String(totalUnits)} />
            <Stat label="Winning the buy box" value={`${buyBox} of ${rows.length}`} hint="Lowest price gets the default spot" />
            <Stat label="Low stock" value={String(lowStock)} hint="Under 15 units" />
            <Stat label="Commission" value={commissionRate ? `${commissionRate * 100}%` : "None (own stock)"} />
          </div>
          <div className="panel">
            <h3>Next payout</h3>
            <p>
              {aed(Math.round(sales * 0.25 * (1 - commissionRate)))} on Monday, after {commissionRate * 100}% commission.{" "}
              <span className="muted">Payouts are weekly to the seller's UAE bank account.</span>
            </p>
          </div>
          {!seller.firstParty && (
            <div className="panel">
              <h3>Seller requirements</h3>
              <ul className="ticks">
                <li>Valid UAE trade licence and VAT registration (TRN)</li>
                <li>Proof that branded stock is genuine: brand authorisation or supplier invoices</li>
                <li>Only footwear, clothing and jackets. Other categories are not accepted.</li>
                <li>Ship within 24 hours, or use Looma fulfilment</li>
              </ul>
            </div>
          )}
        </>
      )}

      {tab === "listings" && (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr><th>Product</th><th>Brand</th><th>Your price</th><th>Lowest price</th><th>Stock</th><th>Status</th></tr>
            </thead>
            <tbody>
              {drafts.map((d) => (
                <tr key={d.id}>
                  <td>{d.name}</td><td>{getBrand(d.brandId)?.name}</td><td>{aed(d.price)}</td><td>–</td><td>{d.stock}</td>
                  <td><span className="tag tag-best">{d.status}</span></td>
                </tr>
              ))}
              {rows.map(({ p, o, units, winning }) => (
                <tr key={p.id}>
                  <td><Link href={`/product/${p.slug}`}>{p.name}</Link></td>
                  <td>{getBrand(p.brandId)!.name}</td>
                  <td>{aed(o.price)}</td>
                  <td>{aed(p.offers[0].price)}</td>
                  <td className={units < 15 ? "warn" : ""}>{units}</td>
                  <td>{winning ? <span className="tag tag-new">Buy box</span> : <span className="tag">Live</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === "add" && (
        <form
          className="panel form-grid"
          onSubmit={(e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            const d: Draft = {
              id: String(Date.now()),
              name: String(fd.get("name")),
              brandId: String(fd.get("brand")),
              category: String(fd.get("category")) as CategoryId,
              gender: String(fd.get("gender")),
              price: Number(fd.get("price")),
              stock: Number(fd.get("stock")),
              status: "In review",
            };
            saveDrafts([d, ...drafts]);
            e.currentTarget.reset();
            setTab("listings");
          }}
        >
          <label className="span2">Product name<input name="name" required placeholder="e.g. Velox Aero Run 3 Men's Shoes" /></label>
          <label>Brand<select name="brand">{brands.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
          <label>Category<select name="category">{categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
          <label>Gender<select name="gender">{genders.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></label>
          <label>Price (AED, incl. VAT)<input name="price" type="number" min={1} required /></label>
          <label>Total stock<input name="stock" type="number" min={0} required /></label>
          <label>Photos<input type="file" accept="image/*" multiple /></label>
          <p className="muted small span2">New listings are checked by the Looma team for authenticity before they go live.</p>
          <button className="btn btn-primary">Submit for review</button>
        </form>
      )}
    </div>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="stat">
      <span className="muted small">{label}</span>
      <strong>{value}</strong>
      {hint && <span className="muted small">{hint}</span>}
    </div>
  );
}
