"use client";

import Link from "next/link";
import { use, useState } from "react";
import { DISPUTE_CATEGORIES, DISPUTE_MESSAGE_MIN, DISPUTE_OUTCOMES, DISPUTE_TEXT_MIN, type DisputeOutcome } from "@looma/shared";
import type { AdminDispute } from "@looma/api-client";
import { useConfirm } from "@/components/ConfirmDialog";
import { api } from "@/lib/api";
import { aed, aedText } from "@/lib/format";
import { errorText } from "@/lib/store";
import { StatusTag, dateTime, humanise, useLoad } from "../../ui";
import { PanelSkeleton } from "@/components/Skeleton";

export default function AdminDisputePage({ params }: { params: Promise<{ number: string }> }) {
  const { number } = use(params);
  const { data, error, reload } = useLoad(() => api().admin.dispute(number), [number]);
  if (error) return <div className="error">{error}</div>;
  if (!data) return <PanelSkeleton />;
  return <DisputeView d={data} onChange={reload} />;
}

function DisputeView({ d, onChange }: { d: AdminDispute; onChange: () => void }) {
  const ask = useConfirm();
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reply, setReply] = useState("");
  const [internal, setInternal] = useState(false);
  const [outcome, setOutcome] = useState<DisputeOutcome>(d.refundableFils > 0 ? "REFUND" : "REPLACEMENT");
  const [refundAed, setRefundAed] = useState("");
  const [note, setNote] = useState("");
  const open = d.status === "OPEN" || d.status === "UNDER_REVIEW";
  const canRefund = d.refundableFils > 0;
  // A closed report takes no more replies to the customer, only notes for staff.
  const noteOnly = internal || !open;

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

  async function resolve(e: React.FormEvent) {
    e.preventDefault();
    const refunding = outcome === "REFUND" || outcome === "PARTIAL_REFUND";
    const amount = outcome === "PARTIAL_REFUND" ? Number(refundAed) : undefined;
    const money = outcome === "REFUND" ? aedText(d.refundableFils) : outcome === "PARTIAL_REFUND" ? aedText(Math.round((amount ?? 0) * 100)) : null;
    if (
      !(await ask({
        title: `Resolve ${d.number}?`,
        message: refunding ? `${money} goes back to the customer. This cannot be undone.` : "The customer is told the outcome and the report is closed.",
        confirmLabel: refunding ? "Resolve and refund" : "Resolve",
        danger: refunding || outcome === "NO_ACTION",
      }))
    ) return;
    void run(() => api().admin.resolveDispute(d.number, { outcome, note: note.trim(), ...(amount ? { refundAed: amount } : {}) }));
  }

  return (
    <>
      <div className="row-between wrap">
        <div>
          <Link href="/admin/disputes" className="muted small">← All problems</Link>
          <h2 style={{ margin: "4px 0" }}>{d.number} <StatusTag status={d.status} /></h2>
          <p className="muted small">
            {DISPUTE_CATEGORIES[d.category as keyof typeof DISPUTE_CATEGORIES] ?? d.category} · reported {dateTime(d.createdAt)} · order <Link href={`/admin/orders/${d.orderNumber}`}>{d.orderNumber}</Link>
          </p>
        </div>
        {d.status === "OPEN" && <button className="btn btn-primary" disabled={busy} onClick={() => run(() => api().admin.startDisputeReview(d.number))}>Pick this up</button>}
      </div>
      {msg && <div className="error">{msg}</div>}

      <div className="form-grid" style={{ margin: "16px 0", alignItems: "start" }}>
        <div className="panel">
          <h3>Customer</h3>
          <p style={{ margin: 0 }}>{d.customer.name ?? "No name"}<br /><span className="muted">{d.customer.phone}{d.customer.email ? ` · ${d.customer.email}` : ""}</span><br /><span className="muted small">ID {d.customer.id}</span></p>
          <h3>Order</h3>
          <p style={{ margin: 0 }}>{d.order.number} · {humanise(d.order.status)}<br />{d.order.paymentMethod === "CASH_ON_DELIVERY" ? "Cash on delivery" : humanise(d.order.paymentMethod)} · total {aed(d.order.totalFils)}<br /><span className="muted small">Left to refund: {aed(d.refundableFils)}</span></p>
          {d.assignedTo && <p className="muted small" style={{ margin: 0 }}>Handled by {d.assignedTo.name ?? d.assignedTo.phone}</p>}
        </div>
        <div className="panel">
          <h3>What the customer said</h3>
          <p style={{ margin: 0, whiteSpace: "pre-wrap" }}>{d.description}</p>
          {!open && (
            <div className="notice">
              <strong>{d.outcome ? DISPUTE_OUTCOMES[d.outcome as DisputeOutcome] ?? d.outcome : "Closed"}</strong>
              {d.refundFils > 0 && <> · refunded {aed(d.refundFils)}</>}
              {d.resolutionNote && <><br />{d.resolutionNote}</>}
              {d.resolvedBy && <><br /><span className="muted small">By {d.resolvedBy.name ?? d.resolvedBy.phone}{d.resolvedAt ? ` · ${dateTime(d.resolvedAt)}` : ""}</span></>}
            </div>
          )}
        </div>
      </div>

      <div className="panel">
        <h3>Conversation</h3>
        {d.messages.length === 0 && <p className="muted small" style={{ margin: 0 }}>No messages yet.</p>}
        {d.messages.map((m) => (
          <div key={m.id} className={"bubble " + (m.internal ? "internal" : m.from === "STAFF" ? "staff" : "mine")}>
            <div className="muted small">{m.internal ? `Internal note · ${m.author}` : m.from === "STAFF" ? "Athleap" : "Customer"} · {dateTime(m.at)}</div>
            {m.body}
          </div>
        ))}
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              await api().admin.replyDispute(d.number, reply.trim(), noteOnly);
              setReply("");
            });
          }}
        >
          <textarea value={reply} onChange={(e) => setReply(e.target.value)} rows={3} maxLength={1000} placeholder={noteOnly ? "Note for staff only. The customer will not see this." : "Reply to the customer"} aria-label="Message" style={{ padding: "10px 12px", border: "1.5px solid var(--line)", font: "inherit" }} />
          <div className="row-between wrap" style={{ gap: 8 }}>
            {open ? (
              <label className="check"><input type="checkbox" checked={internal} onChange={(e) => setInternal(e.target.checked)} /> Internal note (staff only)</label>
            ) : (
              <span className="muted small">This report is closed, so the customer cannot be sent more replies. You can still keep a note for staff.</span>
            )}
            <button className="btn btn-ghost" disabled={busy || reply.trim().length < DISPUTE_MESSAGE_MIN}>{noteOnly ? "Save note" : "Send reply"}</button>
          </div>
        </form>
      </div>

      {open && (
        <form className="panel" style={{ marginTop: 16 }} onSubmit={resolve}>
          <h3>Resolve</h3>
          <div className="form-grid">
            <label>Outcome
              <select value={outcome} onChange={(e) => setOutcome(e.target.value as DisputeOutcome)}>
                {(Object.keys(DISPUTE_OUTCOMES) as DisputeOutcome[]).map((o) => (
                  <option key={o} value={o} disabled={(o === "REFUND" || o === "PARTIAL_REFUND") && !canRefund}>{DISPUTE_OUTCOMES[o]}</option>
                ))}
              </select>
            </label>
            {outcome === "PARTIAL_REFUND" && (
              <label>Refund amount (AED, up to {aedText(d.refundableFils)})
                <input type="number" min="0.01" step="0.01" max={d.refundableFils / 100} value={refundAed} onChange={(e) => setRefundAed(e.target.value)} required />
              </label>
            )}
            <label className="span2">What the customer is told (required)
              <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} required placeholder="Explain the decision in a sentence or two" />
            </label>
          </div>
          {!canRefund && <p className="muted small" style={{ margin: 0 }}>Nothing has been paid on this order yet (or it is already fully refunded), so a refund is not available.</p>}
          <div><button className="btn btn-primary" disabled={busy || note.trim().length < DISPUTE_TEXT_MIN || (outcome === "PARTIAL_REFUND" && !Number(refundAed))}>Resolve report</button>{note.trim().length < DISPUTE_TEXT_MIN && <span className="muted small" style={{ marginLeft: 10 }}>Write what the customer is told to continue.</span>}</div>
        </form>
      )}
    </>
  );
}
