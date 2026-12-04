"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { ApiError, type BulkResult, type CatalogVariant, type MyPayouts, type Page, type PayoutDetail, type SellerAccount, type SellerOffer } from "@looma/api-client";
import { api } from "@/lib/api";
import { aedExact, Dirham } from "@/lib/format";
import { errorText } from "@/lib/store";
import RequireSignIn from "@/components/RequireSignIn";
import { PageSkeleton, SkeletonRows } from "@/components/Skeleton";

const toFils = (aedAmount: string) => Math.round(Number(aedAmount) * 100);

const STATUS_LABEL: Record<string, string> = {
  PENDING_REVIEW: "In review",
  ACTIVE: "Live",
  PAUSED: "Paused",
  REJECTED: "Rejected",
};

export default function SellPage() {
  return (
    <RequireSignIn message="Sign in with your mobile number to open the seller centre.">
      <SellerCentre />
    </RequireSignIn>
  );
}

function SellerCentre() {
  const [seller, setSeller] = useState<SellerAccount | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setSeller(await api().seller.me());
    } catch (e) {
      if (e instanceof ApiError && e.status === 403) setSeller(null); // signed in, but no seller account yet
      else setError(errorText(e));
    }
  }, []);
  useEffect(() => void load(), [load]);

  if (error) return <div className="container section"><div className="error">{error}</div></div>;
  if (seller === undefined) return <PageSkeleton />;
  if (seller === null) return <Apply onDone={load} />;
  if (seller.status === "PENDING") {
    return (
      <div className="container section narrow">
        <span className="eyebrow">Seller Centre</span>
        <h1>{seller.businessName}</h1>
        <div className="notice">
          Thanks for applying. The Athleap team is reviewing your trade licence and bank details. You will be able to list products as soon as you are approved.
        </div>
      </div>
    );
  }
  if (seller.status !== "APPROVED") {
    return (
      <div className="container section narrow">
        <span className="eyebrow">Seller Centre</span>
        <h1>{seller.businessName}</h1>
        <div className="error">Your seller account is {seller.status.toLowerCase()}. Please contact Athleap support.</div>
      </div>
    );
  }
  return <Dashboard seller={seller} reload={load} />;
}

// ───────────────────────────── application ─────────────────────────────

function Apply({ onDone }: { onDone: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const get = (k: string) => String(fd.get(k) ?? "").trim() || undefined;
    setBusy(true);
    setError(null);
    setFields({});
    try {
      await api().seller.apply({
        businessName: get("businessName")!,
        tradeLicenceNo: get("tradeLicenceNo")!,
        vatNumber: get("vatNumber"),
        address: get("address"),
        bankName: get("bankName"),
        iban: get("iban"),
      });
      onDone();
    } catch (err) {
      if (err instanceof ApiError && err.errors.length) setFields(Object.fromEntries(err.errors.filter((x) => x.field).map((x) => [x.field!, x.message])));
      setError(errorText(err));
      setBusy(false);
    }
  };
  const fe = (k: string) => fields[k] && <span className="warn small">{fields[k]}</span>;

  return (
    <div className="container section narrow">
      <span className="eyebrow">Seller Centre</span>
      <h1>Sell on Athleap</h1>
      <p className="muted">Apply with your business details. Athleap reviews every seller before they can list.</p>
      <div className="panel">
        <h3>Seller requirements</h3>
        <ul className="ticks">
          <li>Valid UAE trade licence and VAT registration (TRN)</li>
          <li>Proof that branded stock is genuine: brand authorisation or supplier invoices</li>
          <li>Only footwear, clothing and jackets</li>
          <li>Ship within 24 hours, or use Athleap fulfilment</li>
        </ul>
      </div>
      <form className="panel form-grid" onSubmit={submit}>
        <label className="span2">Business name<input name="businessName" required minLength={2} />{fe("businessName")}</label>
        <label>Trade licence number<input name="tradeLicenceNo" required />{fe("tradeLicenceNo")}</label>
        <label>VAT number (TRN, 15 digits)<input name="vatNumber" inputMode="numeric" />{fe("vatNumber")}</label>
        <label className="span2">Business address (printed on invoices)<input name="address" minLength={5} placeholder="Shop 5, Dubai Marina, Dubai" />{fe("address")}</label>
        <label>Bank name<input name="bankName" />{fe("bankName")}</label>
        <label>IBAN<input name="iban" placeholder="AE07 0331 2345 6789 0123 456" />{fe("iban")}</label>
        {error && <div className="error span2">{error}</div>}
        <button className="btn btn-primary" disabled={busy}>Submit application</button>
      </form>
    </div>
  );
}

// ───────────────────────────── dashboard ─────────────────────────────

type Tab = "overview" | "listings" | "add" | "bulk" | "payouts";

function Dashboard({ seller, reload }: { seller: SellerAccount; reload: () => void }) {
  const [tab, setTab] = useState<Tab>("overview");
  const counts = seller.offerCounts ?? {};
  const total = Object.values(counts).reduce((a, b) => a + (b ?? 0), 0);

  return (
    <div className="container section">
      <span className="eyebrow">Seller Centre</span>
      <h1>{seller.isLooma ? "Athleap (your own stock)" : seller.businessName}</h1>
      <div className="tabs">
        {(
          [
            ["overview", "Overview"],
            ["listings", `Listings (${total})`],
            ["add", "Add a listing"],
            ["bulk", "Bulk upload"],
            ...(!seller.isLooma && seller.role === "OWNER" ? [["payouts", "Payouts"] as [Tab, string]] : []),
          ] as [Tab, string][]
        ).map(([id, label]) => (
          <button key={id} className={"tab" + (tab === id ? " on" : "")} onClick={() => setTab(id)}>{label}</button>
        ))}
      </div>

      {tab === "overview" && <Overview seller={seller} reload={reload} />}
      {tab === "listings" && <Listings />}
      {tab === "add" && <AddListing onAdded={() => { reload(); setTab("listings"); }} />}
      {tab === "bulk" && <BulkUpload onDone={reload} />}
      {tab === "payouts" && <Payouts />}
    </div>
  );
}

function Overview({ seller, reload }: { seller: SellerAccount; reload: () => void }) {
  const c = seller.offerCounts ?? {};
  const [brand, setBrand] = useState("");
  const [evidence, setEvidence] = useState("");
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);

  const ask = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api().seller.requestBrand(brand.trim().toLowerCase(), evidence.trim() || undefined);
      setMsg({ text: "Request sent. Athleap will check your proof before you can list this brand.", ok: true });
      setBrand("");
      setEvidence("");
      reload();
    } catch (err) {
      setMsg({ text: errorText(err), ok: false });
    }
  };

  return (
    <>
      <div className="stats">
        <Stat label="Live listings" value={String(c.ACTIVE ?? 0)} />
        <Stat label="Waiting for review" value={String(c.PENDING_REVIEW ?? 0)} hint="Checked for authenticity" />
        <Stat label="Paused" value={String(c.PAUSED ?? 0)} />
        <Stat label="Rejected" value={String(c.REJECTED ?? 0)} hint="Edit one to resubmit it" />
        <Stat label="Commission" value={seller.commissionBps ? `${seller.commissionBps / 100}%` : "None (own stock)"} />
      </div>
      <div className="panel">
        <h3>Your business</h3>
        <p className="small muted">
          Trade licence {seller.tradeLicenceNo ?? "–"} · TRN {seller.vatNumber ?? "–"} · {seller.bankName ?? "No bank"} {seller.iban ?? ""}
        </p>
        <p className="small">Your store page: <Link href={`/sellers/${seller.slug}`}>/sellers/{seller.slug}</Link></p>
      </div>
      {!seller.isLooma && (
        <div className="panel">
          <h3>Brands you can sell</h3>
          {(seller.brandAuthorisations ?? []).length === 0 ? (
            <p className="muted small">You are not approved for any brand yet. Ask below, with proof such as a brand authorisation letter.</p>
          ) : (
            <ul className="ticks">
              {seller.brandAuthorisations!.map((a) => (
                <li key={a.id}>{a.brand.name} · {a.status === "APPROVED" ? "approved" : "waiting for review"}</li>
              ))}
            </ul>
          )}
          <form className="form-grid" onSubmit={ask}>
            <label>Brand (e.g. velox)<input value={brand} onChange={(e) => setBrand(e.target.value)} required /></label>
            <label>Link to proof (optional)<input value={evidence} onChange={(e) => setEvidence(e.target.value)} type="url" placeholder="https://…" /></label>
            <button className="btn btn-ghost">Request approval</button>
          </form>
          {msg && <div className={msg.ok ? "notice" : "error"} style={{ marginTop: 10 }}>{msg.text}</div>}
        </div>
      )}
    </>
  );
}

function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <div className="stat">
      <span className="muted small">{label}</span>
      <strong>{value}</strong>
      {hint && <span className="muted small">{hint}</span>}
    </div>
  );
}

// ───────────────────────────── payouts ─────────────────────────────

const PAYOUT_STATUS: Record<string, string> = { APPROVED: "Approved: payment coming", PAID: "Paid" };
const shortDate = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

function Payouts() {
  const [data, setData] = useState<MyPayouts | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<PayoutDetail | null>(null);

  useEffect(() => {
    api().seller.payouts({ limit: 50 }).then(setData).catch((e) => setError(errorText(e)));
  }, []);

  async function show(id: string) {
    if (open?.id === id) return setOpen(null);
    try {
      setOpen(await api().seller.payout(id));
    } catch (e) {
      setError(errorText(e));
    }
  }

  const u = data?.upcoming;
  return (
    <>
      {error && <div className="error">{error}</div>}
      {u && (
        <div className="stats">
          <Stat label="Not yet on a statement" value={aedExact(u.netFils)} hint={`${u.parcelCount} delivered parcels, after commission and refunds`} />
          <Stat label="Sales" value={aedExact(u.grossFils)} />
          <Stat label="Athleap commission" value={aedExact(u.commissionFils)} />
          <Stat label="Refunds for returns" value={aedExact(u.refundsFils - u.commissionBackFils)} hint="Net of commission given back" />
        </div>
      )}
      <p className="muted small">Athleap makes a statement from your delivered orders and pays it by bank transfer. When a customer returns an item, the refund comes off your next statement and we give back the commission on it.</p>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr><th>Up to</th><th>Sales</th><th>Commission</th><th>Refunds</th><th>Paid to you</th><th>Status</th><th /></tr>
          </thead>
          <tbody>
            {!data && !error && <SkeletonRows cols={7} />}
            {data?.items.filter((p) => p.status !== "DRAFT").length === 0 && <tr><td colSpan={7} className="muted">No statements yet.</td></tr>}
            {data?.items.map((p) => (
              <tr key={p.id}>
                <td>{shortDate(p.periodEnd)}</td>
                <td>{aedExact(p.grossFils)}</td>
                <td>{aedExact(p.commissionFils)}</td>
                <td>{p.refundsFils ? aedExact(p.refundsFils - p.commissionBackFils) : "—"}</td>
                <td><strong>{aedExact(p.netFils)}</strong></td>
                <td className="small">{PAYOUT_STATUS[p.status] ?? p.status}{p.reference ? ` · ${p.reference}` : ""}</td>
                <td><button className="link-btn" onClick={() => show(p.id)}>{open?.id === p.id ? "Hide" : "Details"}</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {open && (
        <div className="panel">
          <h3>Statement up to {shortDate(open.periodEnd)}</h3>
          <div className="table-wrap" style={{ boxShadow: "none" }}>
            <table className="table">
              <thead><tr><th>Order</th><th>Delivered</th><th>Sales</th><th>Commission</th></tr></thead>
              <tbody>
                {open.sales.map((s) => (
                  <tr key={s.orderNumber}><td>{s.orderNumber}</td><td className="small">{s.deliveredAt ? shortDate(s.deliveredAt) : "—"}</td><td>{aedExact(s.subtotalFils)}</td><td>{aedExact(s.commissionFils)}</td></tr>
                ))}
                {open.refunds.map((r) => (
                  <tr key={r.returnId}><td>{r.orderNumber} (returned)</td><td className="small">—</td><td>− {aedExact(r.refundedFils)}</td><td>+ {aedExact(r.commissionBackFils)}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  );
}

// ───────────────────────────── listings ─────────────────────────────

function Listings() {
  const [data, setData] = useState<Page<SellerOffer> | null>(null);
  const [page, setPage] = useState(1);
  const [q, setQ] = useState("");
  const [error, setError] = useState<string | null>(null);

  const fetchPage = useCallback(async () => {
    try {
      setData(await api().seller.offers({ q: q.trim() || undefined, page, limit: 25 }));
      setError(null);
    } catch (e) {
      setError(errorText(e));
    }
  }, [q, page]);
  useEffect(() => void fetchPage(), [fetchPage]);

  const replace = (o: SellerOffer) => setData((d) => d && { ...d, items: d.items.map((x) => (x.id === o.id ? o : x)) });
  const pages = data ? Math.max(1, Math.ceil(data.total / data.limit)) : 1;

  return (
    <>
      <div className="row-between wrap" style={{ marginBottom: 12 }}>
        <input value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} placeholder="Search by SKU or product" aria-label="Search listings" style={{ padding: 10, borderRadius: 10, border: "1.5px solid var(--line)", minWidth: 260 }} />
        <span className="muted small">{data?.total ?? 0} listings</span>
      </div>
      {error && <div className="error">{error}</div>}
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>Product</th><th>SKU</th><th>Size</th><th>Price (<Dirham />)</th><th>Stock</th><th>Status</th><th /></tr></thead>
          <tbody>
            {data?.items.map((o) => <ListingRow key={o.id} offer={o} onChange={replace} />)}
            {data && data.items.length === 0 && <tr><td colSpan={7} className="muted">No listings yet. Add one or upload a CSV.</td></tr>}
          </tbody>
        </table>
      </div>
      {pages > 1 && (
        <div className="row-between" style={{ marginTop: 16 }}>
          <button className="btn btn-ghost" disabled={page <= 1} onClick={() => setPage(page - 1)}>← Previous</button>
          <span className="muted">Page {page} of {pages}</span>
          <button className="btn btn-ghost" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next →</button>
        </div>
      )}
    </>
  );
}

function ListingRow({ offer, onChange }: { offer: SellerOffer; onChange: (o: SellerOffer) => void }) {
  const [price, setPrice] = useState(String(offer.priceFils / 100));
  const [stock, setStock] = useState(String(offer.stock));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const dirty = toFils(price) !== offer.priceFils || Number(stock) !== offer.stock;

  const save = async (patch: Parameters<ReturnType<typeof api>["seller"]["updateOffer"]>[1]) => {
    setBusy(true);
    setErr(null);
    try {
      const updated = await api().seller.updateOffer(offer.id, patch);
      onChange(updated);
      setPrice(String(updated.priceFils / 100));
      setStock(String(updated.stock));
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const input = { padding: 6, borderRadius: 8, border: "1.5px solid var(--line)", width: 90 } as const;

  return (
    <tr>
      <td><Link href={`/product/${offer.product.slug}`}>{offer.product.title}</Link><div className="muted small">{offer.product.brand} · {offer.colour}</div></td>
      <td className="small">{offer.sku}</td>
      <td>{offer.size}</td>
      <td><input style={input} type="number" min={1} step="0.01" value={price} onChange={(e) => setPrice(e.target.value)} aria-label="Price in AED" /></td>
      <td><input style={input} type="number" min={0} value={stock} onChange={(e) => setStock(e.target.value)} aria-label="Stock" />{offer.reserved > 0 && <div className="muted small">{offer.reserved} held</div>}</td>
      <td>
        <span className={"tag" + (offer.status === "ACTIVE" ? " tag-new" : "")}>{STATUS_LABEL[offer.status]}</span>
        {err && <div className="warn small">{err}</div>}
      </td>
      <td style={{ whiteSpace: "nowrap" }}>
        <button className="link-btn" disabled={!dirty || busy} onClick={() => save({ priceFils: toFils(price), stock: Number(stock) })}>Save</button>{" "}
        {offer.status === "ACTIVE" && <button className="link-btn" disabled={busy} onClick={() => save({ status: "PAUSED" })}>Pause</button>}
        {offer.status === "PAUSED" && <button className="link-btn" disabled={busy} onClick={() => save({ status: "ACTIVE" })}>Resume</button>}
      </td>
    </tr>
  );
}

// ───────────────────────────── add a listing ─────────────────────────────

function AddListing({ onAdded }: { onAdded: () => void }) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<CatalogVariant[] | null>(null);
  const [picked, setPicked] = useState<CatalogVariant | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const find = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setPicked(null);
    try {
      setResults((await api().seller.catalog(q.trim())).items);
    } catch (err) {
      setError(errorText(err));
    }
  };

  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!picked) return;
    const fd = new FormData(e.currentTarget);
    const was = String(fd.get("was") ?? "").trim();
    setBusy(true);
    setError(null);
    try {
      await api().seller.createOffer({
        sku: picked.sku,
        priceFils: toFils(String(fd.get("price"))),
        wasPriceFils: was ? toFils(was) : null,
        stock: Number(fd.get("stock")),
        express: fd.get("express") === "on",
      });
      onAdded();
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };

  return (
    <>
      <form className="panel" onSubmit={find}>
        <h3>1. Find the product</h3>
        <p className="muted small">Athleap keeps one master record per product. Search by SKU, barcode, product name or brand, then add your price and stock.</p>
        <div className="row-between">
          <input value={q} onChange={(e) => setQ(e.target.value)} minLength={2} required placeholder="e.g. Velox Aero Run, or a SKU" style={{ flex: 1, padding: 11, borderRadius: 10, border: "1.5px solid var(--line)" }} />
          <button className="btn btn-ghost">Search</button>
        </div>
      </form>
      {error && <div className="error">{error}</div>}
      {results && !picked && (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Product</th><th>Colour</th><th>Size</th><th>SKU</th><th /></tr></thead>
            <tbody>
              {results.map((v) => (
                <tr key={v.sku}>
                  <td>{v.product.title}<div className="muted small">{v.product.brand}</div></td>
                  <td>{v.colour}</td><td>{v.size}</td><td className="small">{v.sku}</td>
                  <td>{v.myOffer ? <span className="tag">Already listed</span> : <button className="link-btn" onClick={() => setPicked(v)}>Choose</button>}</td>
                </tr>
              ))}
              {results.length === 0 && <tr><td colSpan={5} className="muted">Nothing matched. Check the spelling or try the SKU.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
      {picked && (
        <form className="panel form-grid" onSubmit={submit}>
          <h3 className="span2">2. Your price and stock for {picked.product.title} ({picked.colour}, size {picked.size})</h3>
          <label>Price (<Dirham />, including VAT)<input name="price" type="number" min={1} step="0.01" required /></label>
          <label>Original price (<Dirham />, if on sale)<input name="was" type="number" min={1} step="0.01" /></label>
          <label>Units in stock<input name="stock" type="number" min={0} step={1} required /></label>
          <label className="check"><input name="express" type="checkbox" /> <span>I can deliver next day (Leap)</span></label>
          <p className="muted small span2">New listings are checked by the Athleap team for authenticity before they go live.</p>
          <div className="row-between span2">
            <button type="button" className="link-btn" onClick={() => setPicked(null)}>← Choose a different item</button>
            <button className="btn btn-primary" disabled={busy}>Submit for review</button>
          </div>
        </form>
      )}
    </>
  );
}

// ───────────────────────────── bulk upload ─────────────────────────────

const SAMPLE = "sku,price_aed,was_price_aed,stock,express\nVLX-AERO-BLK-42,349,449,12,yes\nVLX-AERO-BLK-43,349,,8,no\n";

function BulkUpload({ onDone }: { onDone: () => void }) {
  const [csv, setCsv] = useState("");
  const [result, setResult] = useState<BulkResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const readFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) return setError("That file is larger than 2 MB. Split it into smaller files.");
    setCsv(await file.text());
    setResult(null);
    setError(null);
  };

  const upload = async () => {
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      setResult(await api().seller.bulkUpload(csv));
      onDone();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="panel">
      <h3>Update prices and stock from a CSV file</h3>
      <p className="muted small">
        Columns: <code>sku</code>, <code>price_aed</code>, <code>stock</code>, and optionally <code>was_price_aed</code> and <code>express</code> (yes or no).
        Existing listings are updated and new ones are sent for review. Up to 1,000 rows at a time. Rows with problems are skipped and listed below.
      </p>
      <input type="file" accept=".csv,text/csv" onChange={(e) => void readFile(e.target.files?.[0])} />
      <textarea
        value={csv}
        onChange={(e) => { setCsv(e.target.value); setResult(null); }}
        placeholder={SAMPLE}
        rows={8}
        style={{ width: "100%", marginTop: 10, padding: 10, borderRadius: 10, border: "1.5px solid var(--line)", fontFamily: "monospace" }}
      />
      <button className="btn btn-primary" style={{ marginTop: 10 }} disabled={busy || !csv.trim()} onClick={upload}>Upload</button>
      {error && <div className="error">{error}</div>}
      {result && (
        <div style={{ marginTop: 12 }}>
          <div className={result.failed ? "notice" : "notice"}>
            {result.created} added, {result.updated} updated, {result.failed} skipped (of {result.total} rows).
          </div>
          {result.errors.length > 0 && (
            <div className="table-wrap" style={{ marginTop: 10 }}>
              <table className="table">
                <thead><tr><th>Line</th><th>SKU</th><th>Problem</th></tr></thead>
                <tbody>{result.errors.map((e) => <tr key={e.row}><td>{e.row}</td><td className="small">{e.sku}</td><td>{e.error}</td></tr>)}</tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
