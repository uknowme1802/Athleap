"use client";

import { useState } from "react";
import type { AdminSeller, SellerStatus } from "@looma/api-client";
import { useConfirm } from "@/components/ConfirmDialog";
import { api } from "@/lib/api";
import { errorText } from "@/lib/store";
import { Pager, StatusTag, Tabs, dateTime, useLoad } from "../ui";
import { SkeletonRows } from "@/components/Skeleton";

const LIMIT = 25;
const TABS: { id: SellerStatus; label: string }[] = [
  { id: "PENDING", label: "Waiting" },
  { id: "APPROVED", label: "Approved" },
  { id: "SUSPENDED", label: "Suspended" },
  { id: "REJECTED", label: "Rejected" },
];

export default function AdminSellers() {
  const [status, setStatus] = useState<SellerStatus>("PENDING");
  const [page, setPage] = useState(1);
  const { data, error, reload } = useLoad(() => api().admin.sellers({ status, page, limit: LIMIT }), [status, page]);

  return (
    <>
      <Tabs value={status} options={TABS} onChange={(s) => { setPage(1); setStatus(s); }} />
      {error && <div className="error">{error}</div>}
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr><th>Seller</th><th>Trade licence</th><th>VAT no.</th><th>Listings</th><th>Applied</th><th>Commission</th><th>Status</th><th /></tr>
          </thead>
          <tbody>
            {!data && !error && <SkeletonRows cols={8} />}
            {data?.items.length === 0 && <tr><td colSpan={8} className="muted">No sellers here.</td></tr>}
            {data?.items.map((s) => <Row key={s.id} seller={s} onDone={reload} />)}
          </tbody>
        </table>
      </div>
      {data && <Pager page={page} total={data.total} limit={LIMIT} onPage={setPage} />}
    </>
  );
}

function Row({ seller: s, onDone }: { seller: AdminSeller; onDone: () => void }) {
  const ask = useConfirm();
  const [pct, setPct] = useState(String(s.commissionBps / 100));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function set(to: "APPROVED" | "REJECTED" | "SUSPENDED") {
    setBusy(true);
    setErr(null);
    try {
      const bps = Math.round(Number(pct) * 100);
      await api().admin.setSellerStatus(s.id, to, to === "APPROVED" && Number.isFinite(bps) ? bps : undefined);
      onDone();
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  const canApprove = s.status === "PENDING" || s.status === "REJECTED" || s.status === "SUSPENDED";
  return (
    <tr>
      <td><strong>{s.businessName}</strong><div className="muted small">{s.slug}</div></td>
      <td className="small">{s.tradeLicenceNo ?? "—"}</td>
      <td className="small">{s.vatNumber ?? "—"}</td>
      <td>{s.offerCount}</td>
      <td className="small">{dateTime(s.createdAt)}</td>
      <td>
        {canApprove ? (
          <><input type="number" min={0} max={50} step={0.5} value={pct} onChange={(e) => setPct(e.target.value)} aria-label="Commission percent"
            style={{ width: 70, padding: "6px 8px", borderRadius: 8, border: "1.5px solid var(--line)" }} /> %</>
        ) : `${s.commissionBps / 100}%`}
      </td>
      <td><StatusTag status={s.status} />{err && <div className="warn small" style={{ whiteSpace: "normal", maxWidth: 260 }}>{err}</div>}</td>
      <td>
        {canApprove && <button className="link-btn" disabled={busy} onClick={() => set("APPROVED")}>{s.status === "SUSPENDED" ? "Reactivate" : "Approve"}</button>}{" "}
        {s.status === "PENDING" && <button className="link-btn" disabled={busy} onClick={() => set("REJECTED")}>Reject</button>}
        {s.status === "APPROVED" && <button className="link-btn" disabled={busy} onClick={async () => { if (await ask({ title: `Suspend ${s.businessName}?`, message: "Their listings stop selling until you reactivate them.", confirmLabel: "Suspend", danger: true })) set("SUSPENDED"); }}>Suspend</button>}
      </td>
    </tr>
  );
}
