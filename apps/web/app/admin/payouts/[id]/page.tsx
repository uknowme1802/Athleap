"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { use, useState } from "react";
import { useRouter } from "next/navigation";
import type { PayoutDetail } from "@looma/api-client";
import { useConfirm } from "@/components/ConfirmDialog";
import { api } from "@/lib/api";
import { aedExact as aed, aedExactText } from "@/lib/format";
import { errorText } from "@/lib/store";
import { StatusTag, dateTime, useLoad } from "../../ui";
import { PanelSkeleton } from "@/components/Skeleton";

const field = { padding: "10px 12px", borderRadius: 10, border: "1.5px solid var(--line)" } as const;

export default function AdminPayoutPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { data, error, reload } = useLoad(() => api().admin.payout(id), [id]);
  if (error) return <div className="error">{error}</div>;
  if (!data) return <PanelSkeleton />;
  return <PayoutView p={data} onChange={reload} />;
}

function PayoutView({ p, onChange }: { p: PayoutDetail; onChange: () => void }) {
  const ask = useConfirm();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [reference, setReference] = useState("");

  async function run(action: () => Promise<unknown>, after: () => void = onChange) {
    setBusy(true);
    setMsg(null);
    try {
      await action();
      after();
    } catch (e) {
      setMsg(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  const row = (label: string, value: ReactNode, strong = false) => (
    <tr>
      <td>{label}</td>
      <td style={{ textAlign: "right", fontWeight: strong ? 700 : 400 }}>{value}</td>
    </tr>
  );

  return (
    <>
      <Link href="/admin/payouts" className="muted small">← All payouts</Link>
      <h2 style={{ margin: "4px 0" }}>{p.seller.businessName} <StatusTag status={p.status} /></h2>
      <p className="muted small">
        Everything delivered up to {dateTime(p.periodEnd)} · made {dateTime(p.createdAt)}
        {p.approvedAt ? ` · approved ${dateTime(p.approvedAt)}` : ""}
        {p.paidAt ? ` · paid ${dateTime(p.paidAt)}` : ""}
      </p>
      {msg && <div className="error">{msg}</div>}

      <div className="form-grid" style={{ margin: "16px 0", alignItems: "start" }}>
        <div className="panel">
          <h3>Statement</h3>
          <table className="table">
            <tbody>
              {row(`Sales (${p.parcelCount} parcels)`, aed(p.grossFils))}
              {row("Athleap commission", <>− {aed(p.commissionFils)}</>)}
              {row(`Refunds for returns (${p.returnCount})`, <>− {aed(p.refundsFils)}</>)}
              {row("Commission given back on refunds", <>+ {aed(p.commissionBackFils)}</>)}
              {row("To pay the seller", aed(p.netFils), true)}
            </tbody>
          </table>
        </div>
        <div className="panel">
          <h3>Bank details</h3>
          <p>
            {p.seller.bankName ?? "No bank name"}
            <br />
            <span className="muted">{p.seller.iban ?? "No IBAN on file: this seller cannot be paid yet"}</span>
          </p>
          {p.reference && <p className="small">Transfer reference: <strong>{p.reference}</strong></p>}
        </div>
      </div>

      {p.status === "DRAFT" && (
        <div className="panel">
          <p className="small muted">
            This is a draft and the seller cannot see it yet. Approve it to add it to the bank file, or discard it and its parcels go back to being unsettled.
          </p>
          <div className="row-between" style={{ gap: 8 }}>
            <button
              className="btn btn-ghost"
              disabled={busy}
              onClick={async () => {
                if (await ask({ title: "Discard this draft?", message: "Its parcels and refunds will go on the next statement.", confirmLabel: "Discard draft", danger: true }))
                  run(() => api().admin.discardPayout(p.id), () => router.push("/admin/payouts"));
              }}
            >
              Discard draft
            </button>
            <button className="btn btn-primary" disabled={busy} onClick={() => run(() => api().admin.approvePayout(p.id))}>Approve</button>
          </div>
        </div>
      )}

      {p.status === "APPROVED" && (
        <div className="panel">
          <p className="small muted">
            Approved. Pay {aed(p.netFils)} by bank transfer (the bank file on the payouts page has this row), then record it here.
          </p>
          <input style={field} value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Transfer reference (optional)" aria-label="Transfer reference" />
          <div>
            <button
              className="btn btn-primary"
              disabled={busy}
              onClick={async () => {
                if (await ask({ title: "Record this payout as paid?", message: `${aedExactText(p.netFils)} to ${p.seller.businessName}. Only do this after the bank transfer has gone out.`, confirmLabel: "Mark as paid" }))
                  run(() => api().admin.payPayout(p.id, reference.trim() || undefined));
              }}
            >
              Mark as paid
            </button>
          </div>
        </div>
      )}

      <h3 style={{ marginTop: 20 }}>Delivered parcels</h3>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr><th>Order</th><th>Delivered</th><th>Sales</th><th>Commission</th></tr>
          </thead>
          <tbody>
            {p.sales.length === 0 && <tr><td colSpan={4} className="muted">None: this statement only holds refunds.</td></tr>}
            {p.sales.map((s) => (
              <tr key={s.orderNumber}>
                <td><Link href={`/admin/orders/${s.orderNumber}`}>{s.orderNumber}</Link></td>
                <td className="small">{s.deliveredAt ? dateTime(s.deliveredAt) : "—"}</td>
                <td>{aed(s.subtotalFils)}</td>
                <td>{aed(s.commissionFils)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {p.refunds.length > 0 && (
        <>
          <h3 style={{ marginTop: 20 }}>Refunds taken off</h3>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr><th>Order</th><th>Refunded to customer</th><th>Commission given back</th></tr>
              </thead>
              <tbody>
                {p.refunds.map((r) => (
                  <tr key={r.returnId}>
                    <td><Link href={`/admin/returns/${r.returnId}`}>{r.orderNumber}</Link></td>
                    <td>{aed(r.refundedFils)}</td>
                    <td>{aed(r.commissionBackFils)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}
