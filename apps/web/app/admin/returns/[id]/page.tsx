"use client";

import Link from "next/link";
import { use, useState } from "react";
import type { AdminReturn } from "@looma/api-client";
import { useConfirm } from "@/components/ConfirmDialog";
import { api } from "@/lib/api";
import { aed, aedText } from "@/lib/format";
import { errorText } from "@/lib/store";
import { RETURN_REASON_TEXT } from "@/components/ReturnPanel";
import { StatusTag, dateTime, useLoad } from "../../ui";
import { PanelSkeleton } from "@/components/Skeleton";

const field = { padding: "10px 12px", borderRadius: 10, border: "1.5px solid var(--line)" } as const;

export default function AdminReturnPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { data, error, reload } = useLoad(() => api().admin.returnRequest(id), [id]);
  if (error) return <div className="error">{error}</div>;
  if (!data) return <PanelSkeleton />;
  return <ReturnView ret={data} onChange={reload} />;
}

function ReturnView({ ret, onChange }: { ret: AdminReturn; onChange: () => void }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setMsg(null);
    try {
      await action();
      onChange();
    } catch (e) {
      setMsg(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  const checking = ret.status === "APPROVED" || ret.status === "PICKED_UP";
  return (
    <>
      <Link href="/admin/returns" className="muted small">← All returns</Link>
      <h2 style={{ margin: "4px 0" }}>Return for order {ret.orderNumber} <StatusTag status={ret.status} /></h2>
      <p className="muted small">Asked {dateTime(ret.createdAt)}{ret.receivedAt ? ` · checked ${dateTime(ret.receivedAt)}` : ""}</p>
      {msg && <div className="error">{msg}</div>}

      <div className="form-grid" style={{ margin: "16px 0", alignItems: "start" }}>
        <div className="panel">
          <h3>Customer</h3>
          <p>{ret.customer.name ?? "Customer"}<br /><span className="muted">{ret.customer.phone}</span></p>
          <p className="small"><Link href={`/admin/orders/${ret.orderNumber}`}>Open order {ret.orderNumber}</Link> · sold by {ret.seller}</p>
        </div>
        <div className="panel">
          <h3>Why</h3>
          <p>{RETURN_REASON_TEXT[ret.reason]}</p>
          {ret.note && <p className="small">“{ret.note}”</p>}
          {ret.decisionNote && <p className="small muted">Our note: {ret.decisionNote}</p>}
          {ret.inspectionNote && <p className="small muted">Check note: {ret.inspectionNote}</p>}
        </div>
      </div>

      {ret.status === "REQUESTED" && <Decision busy={busy} onDecide={(d, note) => run(() => api().admin.decideReturn(ret.id, d, note))} />}

      {ret.status === "APPROVED" && (
        <div className="panel">
          <p className="small">Approved. Arrange collection with the courier, then mark it picked up. If the customer dropped it off, go straight to checking the items below.</p>
          <div><button className="btn btn-primary" disabled={busy} onClick={() => run(() => api().admin.pickedUpReturn(ret.id))}>Mark picked up</button></div>
        </div>
      )}

      {checking ? (
        <Inspection ret={ret} busy={busy} onSubmit={(i) => run(() => api().admin.receiveReturn(ret.id, i))} />
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Item</th><th>Price</th><th>Returned</th><th>Accepted</th><th>Back on sale</th></tr></thead>
            <tbody>
              {ret.items.map((i) => (
                <tr key={i.id}>
                  <td>{i.title}</td>
                  <td>{aed(i.unitPriceFils)}</td>
                  <td>{i.quantity}</td>
                  <td>{i.acceptedQuantity ?? "—"}</td>
                  <td>{i.acceptedQuantity ? (i.restock ? "Yes" : "No") : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {ret.status === "RECEIVED" && <Refund ret={ret} busy={busy} onRefund={(amountFils, note) => run(() => api().admin.refundReturn(ret.id, { amountFils, note }))} />}

      {ret.refunds.length > 0 && (
        <div className="panel" style={{ marginTop: 16 }}>
          <h3>Refunds</h3>
          {ret.refunds.map((f) => (
            <p key={f.id} className="small">{aed(f.amountFils)} · <StatusTag status={f.status} />{f.completedAt ? ` · ${dateTime(f.completedAt)}` : ""}{f.reason ? ` · ${f.reason}` : ""}</p>
          ))}
        </div>
      )}
    </>
  );
}

function Decision({ busy, onDecide }: { busy: boolean; onDecide: (d: "APPROVE" | "REJECT", note?: string) => void }) {
  const [note, setNote] = useState("");
  return (
    <div className="panel">
      <h3>Decide</h3>
      <p className="small muted">Returns are accepted within 14 days of delivery. If you reject, the customer sees your reason.</p>
      <input style={field} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note for the customer (required to reject)" aria-label="Note for the customer" />
      <div className="row-between" style={{ gap: 8 }}>
        <button className="btn btn-ghost" disabled={busy || !note.trim()} onClick={() => onDecide("REJECT", note.trim())}>Reject</button>
        <button className="btn btn-primary" disabled={busy} onClick={() => onDecide("APPROVE", note.trim() || undefined)}>Approve return</button>
      </div>
    </div>
  );
}

function Inspection({ ret, busy, onSubmit }: { ret: AdminReturn; busy: boolean; onSubmit: (i: { items: { returnItemId: string; acceptedQuantity: number; restock: boolean }[]; note?: string }) => void }) {
  const [accepted, setAccepted] = useState<Record<string, number>>(() => Object.fromEntries(ret.items.map((i) => [i.id, i.quantity])));
  const [restock, setRestock] = useState<Record<string, boolean>>(() => Object.fromEntries(ret.items.map((i) => [i.id, true])));
  const [note, setNote] = useState("");
  const total = ret.items.reduce((n, i) => n + (accepted[i.id] ?? 0) * i.unitPriceFils, 0);

  return (
    <div className="panel">
      <h3>Check the returned items</h3>
      <p className="small muted">Say how many items are accepted for a refund and whether they can go back on sale. If nothing is accepted, the return is rejected.</p>
      <div className="table-wrap" style={{ boxShadow: "none" }}>
        <table className="table">
          <thead><tr><th>Item</th><th>Price</th><th>Accept</th><th>Back on sale</th></tr></thead>
          <tbody>
            {ret.items.map((i) => (
              <tr key={i.id}>
                <td>{i.title}</td>
                <td>{aed(i.unitPriceFils)}</td>
                <td>
                  <select value={accepted[i.id]} onChange={(e) => setAccepted({ ...accepted, [i.id]: Number(e.target.value) })} aria-label={`Accepted: ${i.title}`}>
                    {Array.from({ length: i.quantity + 1 }, (_, n) => <option key={n} value={n}>{n} of {i.quantity}</option>)}
                  </select>
                </td>
                <td><input type="checkbox" checked={restock[i.id]} onChange={(e) => setRestock({ ...restock, [i.id]: e.target.checked })} aria-label={`Back on sale: ${i.title}`} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <input style={field} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Check note (optional), e.g. one item was worn" aria-label="Check note" />
      <div className="row-between wrap">
        <span>Refund due: <strong>{aed(total)}</strong></span>
        <button
          className="btn btn-primary"
          disabled={busy}
          onClick={() => onSubmit({ items: ret.items.map((i) => ({ returnItemId: i.id, acceptedQuantity: accepted[i.id] ?? 0, restock: !!restock[i.id] })), note: note.trim() || undefined })}
        >
          Record check
        </button>
      </div>
    </div>
  );
}

function Refund({ ret, busy, onRefund }: { ret: AdminReturn; busy: boolean; onRefund: (amountFils: number | undefined, note?: string) => void }) {
  const ask = useConfirm();
  const [note, setNote] = useState("");
  return (
    <div className="panel" style={{ marginTop: 16 }}>
      <h3>Refund {aed(ret.dueFils)}</h3>
      <p className="small muted">
        This covers the accepted items only; delivery and cash on delivery fees are not refunded. For cash on delivery orders, send the money to the customer by bank
        transfer first, then record it here.
      </p>
      <input style={field} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Reference (optional), e.g. bank transfer number" aria-label="Refund reference" />
      <div>
        <button
          className="btn btn-primary"
          disabled={busy}
          onClick={async () => { if (await ask({ title: "Record this refund?", message: `${aedText(ret.dueFils)} to ${ret.customer.phone}. Only do this after the money has been sent.`, confirmLabel: "Record refund" })) onRefund(undefined, note.trim() || undefined); }}
        >
          Record refund
        </button>
      </div>
    </div>
  );
}
