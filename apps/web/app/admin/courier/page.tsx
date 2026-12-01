"use client";

import Link from "next/link";
import { useState } from "react";
import type { CodCourier, ShipmentStatus } from "@looma/api-client";
import { api } from "@/lib/api";
import { aed } from "@/lib/format";
import { openShipmentLabel } from "@/lib/invoices";
import { errorText } from "@/lib/store";
import { Pager, StatusTag, Tabs, dateTime, humanise, useLoad } from "../ui";

type Tab = "shipments" | "cash" | "history";
const LIMIT = 25;
const STATUSES: ShipmentStatus[] = ["BOOKED", "PICKED_UP", "IN_TRANSIT", "OUT_FOR_DELIVERY", "FAILED_ATTEMPT", "DELIVERED", "RETURNING", "RETURNED"];

export default function AdminCourierPage() {
  const [tab, setTab] = useState<Tab>("shipments");
  return (
    <>
      <h2>Courier</h2>
      <Tabs
        value={tab}
        onChange={setTab}
        options={[
          { id: "shipments", label: "Shipments" },
          { id: "cash", label: "Cash to collect" },
          { id: "history", label: "Cash received" },
        ]}
      />
      {tab === "shipments" && <Shipments />}
      {tab === "cash" && <Cash />}
      {tab === "history" && <History />}
    </>
  );
}

function Shipments() {
  const [status, setStatus] = useState<ShipmentStatus | "">("");
  const [attention, setAttention] = useState(false);
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [msg, setMsg] = useState<string | null>(null);
  const { data, error } = useLoad(
    () => api().admin.shipments({ status: status || undefined, attention: attention || undefined, q: q || undefined, page, limit: LIMIT }),
    [status, attention, q, page],
  );
  return (
    <>
      <form
        className="row-between wrap"
        style={{ marginBottom: 12 }}
        onSubmit={(e) => {
          e.preventDefault();
          setPage(1);
          setQ(text.trim());
        }}
      >
        <div className="form-grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", flex: 1, alignItems: "end" }}>
          <label>
            Status
            <select value={status} onChange={(e) => { setPage(1); setStatus(e.target.value as ShipmentStatus | ""); }}>
              <option value="">All shipments</option>
              {STATUSES.map((s) => <option key={s} value={s}>{humanise(s)}</option>)}
            </select>
          </label>
          <label className="check" style={{ alignSelf: "end", paddingBottom: 12 }}>
            <input type="checkbox" checked={attention} onChange={(e) => { setPage(1); setAttention(e.target.checked); }} />
            Needs attention
          </label>
          <label>
            Tracking or order number
            <input value={text} onChange={(e) => setText(e.target.value)} placeholder="SWF… or LM-…" />
          </label>
        </div>
        <button className="btn btn-ghost">Search</button>
      </form>
      {(error || msg) && <div className="error">{error ?? msg}</div>}
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>Tracking</th><th>Order</th><th>Seller</th><th>To</th><th>Cash to collect</th><th>Status</th><th /></tr></thead>
          <tbody>
            {!data && !error && <tr><td colSpan={7} className="muted">Loading…</td></tr>}
            {data?.items.length === 0 && <tr><td colSpan={7} className="muted">No shipments match.</td></tr>}
            {data?.items.map((s) => (
              <tr key={s.id}>
                <td><strong>{s.trackingNumber}</strong><div className="muted small">{s.courierName} · {humanise(s.service)}</div></td>
                <td><Link href={`/admin/orders/${s.orderNumber}`}>{s.orderNumber}</Link></td>
                <td className="small">{s.seller}</td>
                <td className="small">{s.customer.name}<div className="muted">{s.customer.emirate}</div></td>
                <td>{s.codAmountFils > 0 ? aed(s.codAmountFils) : <span className="muted">Prepaid</span>}</td>
                <td><StatusTag status={s.status} />{s.attempts > 0 && <div className="muted small">{s.attempts} failed</div>}</td>
                <td><button className="link-btn" onClick={() => openShipmentLabel(s.id).catch((e) => setMsg(errorText(e)))}>Label</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {data && <Pager page={page} total={data.total} limit={LIMIT} onPage={setPage} />}
    </>
  );
}

function Cash() {
  const { data, error, reload } = useLoad(() => api().admin.codOverview(), []);
  if (error) return <div className="error">{error}</div>;
  if (!data) return <p className="muted">Loading…</p>;
  if (data.couriers.length === 0) return <p className="muted">No cash on delivery parcels have been booked with a courier yet.</p>;
  return (
    <>
      <p className="muted small">Cash couriers collect from customers must be handed over to Athleap. Tick the parcels in a handover, enter what the courier actually paid, and any difference is recorded.</p>
      {data.couriers.map((c) => <CourierCash key={c.courier} courier={c} onDone={reload} />)}
    </>
  );
}

function CourierCash({ courier: c, onDone }: { courier: CodCourier; onDone: () => void }) {
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [received, setReceived] = useState("");
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const ids = c.awaiting.filter((a) => picked[a.id]).map((a) => a.id);
  const expected = c.awaiting.filter((a) => picked[a.id]).reduce((n, a) => n + a.collectedFils, 0);
  const receivedFils = Math.round(Number(received) * 100);
  const valid = ids.length > 0 && received.trim() !== "" && Number.isFinite(receivedFils) && receivedFils >= 0;
  const diff = valid ? receivedFils - expected : 0;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      await api().admin.recordCash({ shipmentIds: ids, receivedFils, reference: reference.trim() || undefined, note: note.trim() || undefined });
      setPicked({});
      setReceived("");
      setReference("");
      setNote("");
      onDone();
    } catch (err) {
      setMsg(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="panel">
      <div className="row-between wrap">
        <h3 style={{ margin: 0 }}>{c.courierName}</h3>
        <span className="small">
          Holding for us: <strong>{aed(c.awaitingFils)}</strong> · still out on the road: {aed(c.onRoadFils)} ({c.onRoadCount} parcel{c.onRoadCount === 1 ? "" : "s"})
        </span>
      </div>
      {c.awaiting.length === 0 ? (
        <p className="muted small">Nothing waiting to be handed over.</p>
      ) : (
        <form onSubmit={submit} style={{ display: "grid", gap: 10 }}>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th><input type="checkbox" aria-label="Select all" checked={ids.length === c.awaiting.length} onChange={(e) => setPicked(e.target.checked ? Object.fromEntries(c.awaiting.map((a) => [a.id, true])) : {})} /></th>
                  <th>Tracking</th><th>Order</th><th>Delivered</th><th>Collected</th>
                </tr>
              </thead>
              <tbody>
                {c.awaiting.map((a) => (
                  <tr key={a.id}>
                    <td><input type="checkbox" aria-label={`Select ${a.trackingNumber}`} checked={!!picked[a.id]} onChange={(e) => setPicked({ ...picked, [a.id]: e.target.checked })} /></td>
                    <td>{a.trackingNumber}</td>
                    <td><Link href={`/admin/orders/${a.orderNumber}`}>{a.orderNumber}</Link></td>
                    <td className="small">{a.deliveredAt ? dateTime(a.deliveredAt) : "—"}</td>
                    <td>{aed(a.collectedFils)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="form-grid">
            <label>Cash the courier handed over (AED)<input type="number" min={0} step="0.01" value={received} onChange={(e) => setReceived(e.target.value)} /></label>
            <label>Bank or receipt reference<input value={reference} onChange={(e) => setReference(e.target.value)} maxLength={100} /></label>
            {valid && diff !== 0 && (
              <label className="span2">
                Explain the difference ({diff < 0 ? "short by" : "over by"} {aed(Math.abs(diff))})
                <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} required />
              </label>
            )}
          </div>
          {ids.length > 0 && <p className="small">Expected from the {ids.length} selected parcel{ids.length === 1 ? "" : "s"}: <strong>{aed(expected)}</strong></p>}
          {msg && <div className="error">{msg}</div>}
          <div><button className="btn btn-primary" disabled={busy || !valid}>Record cash received</button></div>
        </form>
      )}
    </div>
  );
}

function History() {
  const [page, setPage] = useState(1);
  const { data, error } = useLoad(() => api().admin.cashHistory({ page, limit: LIMIT }), [page]);
  return (
    <>
      {error && <div className="error">{error}</div>}
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>Received</th><th>Courier</th><th>Parcels</th><th>Expected</th><th>Received</th><th>Difference</th><th>Reference</th></tr></thead>
          <tbody>
            {!data && !error && <tr><td colSpan={7} className="muted">Loading…</td></tr>}
            {data?.items.length === 0 && <tr><td colSpan={7} className="muted">No cash has been recorded yet.</td></tr>}
            {data?.items.map((r) => (
              <tr key={r.id}>
                <td className="small">{dateTime(r.createdAt)}</td>
                <td>{r.courierName}</td>
                <td>{r.parcels}</td>
                <td>{aed(r.expectedFils)}</td>
                <td>{aed(r.receivedFils)}</td>
                <td style={r.differenceFils < 0 ? { color: "var(--sale)", fontWeight: 700 } : undefined}>
                  {r.differenceFils === 0 ? "—" : <>{r.differenceFils > 0 ? "+" : "−"}{aed(Math.abs(r.differenceFils))}</>}
                  {r.note && <div className="muted small" style={{ fontWeight: 400 }}>{r.note}</div>}
                </td>
                <td className="small">{r.reference ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {data && <Pager page={page} total={data.total} limit={LIMIT} onPage={setPage} />}
    </>
  );
}
