"use client";

import Link from "next/link";
import { useState } from "react";
import type { PayoutStatus } from "@looma/api-client";
import { api } from "@/lib/api";
import { aedExact as aed } from "@/lib/format";
import { errorText } from "@/lib/store";
import { Pager, StatusTag, Tabs, dateTime, useLoad } from "../ui";
import { SkeletonRows } from "@/components/Skeleton";

const LIMIT = 25;
type Filter = PayoutStatus | "ALL";
const TABS: { id: Filter; label: string }[] = [
  { id: "DRAFT", label: "Drafts" },
  { id: "APPROVED", label: "To pay" },
  { id: "PAID", label: "Paid" },
  { id: "ALL", label: "All" },
];

const count = (n = 0) => `${n} statement${n === 1 ? "" : "s"}`;

/** Hands a text file to the browser as a download. */
function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

export default function AdminPayouts() {
  const [status, setStatus] = useState<Filter>("DRAFT");
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);
  const { data, error, reload } = useLoad(() => api().admin.payouts({ status: status === "ALL" ? undefined : status, page, limit: LIMIT }), [status, page]);

  async function generate() {
    setBusy(true);
    setMsg(null);
    try {
      const r = await api().admin.generatePayouts();
      setMsg({
        ok: true,
        text: r.created.length
          ? `Made ${r.created.length} draft statement${r.created.length === 1 ? "" : "s"}. Check them, then approve.`
          : "Nothing new to settle: every delivered order is already on a statement.",
      });
      setStatus("DRAFT");
      setPage(1);
      reload();
    } catch (e) {
      setMsg({ ok: false, text: errorText(e) });
    } finally {
      setBusy(false);
    }
  }

  async function bankFile() {
    setBusy(true);
    setMsg(null);
    try {
      const csv = await api().admin.payoutsCsv("APPROVED");
      if (csv.trim().split("\n").length < 2) setMsg({ ok: false, text: "There are no approved payouts waiting to be paid." });
      else download(`athleap-payouts-${new Date().toISOString().slice(0, 10)}.csv`, csv);
    } catch (e) {
      setMsg({ ok: false, text: errorText(e) });
    } finally {
      setBusy(false);
    }
  }

  const t = data?.totals;
  return (
    <>
      <div className="stats">
        <div className="stat"><span className="muted small">Drafts</span><strong>{aed(t?.DRAFT?.netFils ?? 0)}</strong><span className="muted small">{count(t?.DRAFT?.count)}</span></div>
        <div className="stat"><span className="muted small">Approved, to pay</span><strong>{aed(t?.APPROVED?.netFils ?? 0)}</strong><span className="muted small">{count(t?.APPROVED?.count)}</span></div>
        <div className="stat"><span className="muted small">Paid so far</span><strong>{aed(t?.PAID?.netFils ?? 0)}</strong><span className="muted small">{count(t?.PAID?.count)}</span></div>
      </div>
      <div className="row-between wrap" style={{ gap: 8, margin: "12px 0" }}>
        <p className="muted small" style={{ margin: 0, maxWidth: 560 }}>
          A statement adds up what a seller delivered, takes off our commission and any refunds for returned items, and gives back the commission on those refunds.
        </p>
        <div style={{ display: "flex", gap: 8 }}>
          <button className="btn btn-ghost" disabled={busy} onClick={bankFile}>Download bank file</button>
          <button className="btn btn-primary" disabled={busy} onClick={generate}>Make statements</button>
        </div>
      </div>
      {msg && <div className={msg.ok ? "notice" : "error"} style={{ marginBottom: 12 }}>{msg.text}</div>}

      <Tabs value={status} options={TABS} onChange={(s) => { setPage(1); setStatus(s); }} />
      {error && <div className="error">{error}</div>}
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr><th>Seller</th><th>Up to</th><th>Sales</th><th>Commission</th><th>Refunds</th><th>To pay</th><th>Status</th></tr>
          </thead>
          <tbody>
            {!data && !error && <SkeletonRows cols={7} />}
            {data?.items.length === 0 && <tr><td colSpan={7} className="muted">No statements here.</td></tr>}
            {data?.items.map((p) => (
              <tr key={p.id}>
                <td><Link href={`/admin/payouts/${p.id}`}>{p.seller.businessName}</Link><div className="muted small">{p.parcelCount} parcels · {p.returnCount} returns</div></td>
                <td className="small">{dateTime(p.periodEnd)}</td>
                <td>{aed(p.grossFils)}</td>
                <td>{aed(p.commissionFils)}</td>
                <td>{p.refundsFils ? aed(p.refundsFils) : "—"}</td>
                <td><strong>{aed(p.netFils)}</strong></td>
                <td><StatusTag status={p.status} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {data && <Pager page={page} total={data.total} limit={LIMIT} onPage={setPage} />}
    </>
  );
}
