"use client";

import { useCallback, useEffect, useState } from "react";
import type { Order, ReturnReason, ReturnRequest, ReturnStatus } from "@looma/api-client";
import { api } from "@/lib/api";
import { aed } from "@/lib/format";
import { errorText } from "@/lib/store";

export const RETURN_REASON_TEXT: Record<ReturnReason, string> = {
  SIZE_FIT: "Size or fit is wrong",
  DEFECTIVE: "Damaged or faulty",
  WRONG_ITEM: "Received the wrong item",
  NOT_AS_DESCRIBED: "Not as described",
  CHANGED_MIND: "Changed my mind",
  OTHER: "Something else",
};

const STATUS_TEXT: Record<ReturnStatus, string> = {
  REQUESTED: "Waiting for approval",
  APPROVED: "Approved: we will arrange pickup",
  PICKED_UP: "Picked up",
  RECEIVED: "Received: refund being sent",
  REFUNDED: "Refunded",
  REJECTED: "Not accepted",
};

const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

/** Returns for one order: ask to send delivered items back, and follow requests already made. */
export default function ReturnPanel({ order, onChanged }: { order: Order; onChanged: () => void }) {
  const [returns, setReturns] = useState<ReturnRequest[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setReturns((await api().returns.list({ orderNumber: order.number, limit: 50 })).items);
    } catch (e) {
      setError(errorText(e));
    }
  }, [order.number]);
  useEffect(() => void load(), [load]);

  const returnable = order.parcels.filter((p) => p.returnableUntil && p.items.some((i) => i.returnableQuantity > 0));
  if (!returnable.length && !returns?.length) return null;

  return (
    <div className="panel" style={{ marginTop: 16 }}>
      <h3>Returns</h3>
      {error && <div className="error">{error}</div>}
      {returnable.map((p) => (
        <ReturnForm
          key={p.seller.slug}
          order={order}
          parcel={p}
          onDone={() => {
            void load();
            onChanged();
          }}
        />
      ))}
      {returns?.map((r) => (
        <div key={r.id} style={{ borderTop: "1px solid var(--line)", paddingTop: 10, marginTop: 10 }}>
          <div className="row-between small">
            <strong>{r.items.map((i) => `${i.quantity} × ${i.title}`).join(", ")}</strong>
            <span className="tag">{STATUS_TEXT[r.status]}</span>
          </div>
          <div className="muted small">Asked on {day(r.createdAt)} · {RETURN_REASON_TEXT[r.reason]}</div>
          {r.status === "REJECTED" && r.decisionNote && <div className="small">Reason: {r.decisionNote}</div>}
          {r.status === "REFUNDED" && (
            <div className="small">
              {aed(r.refundFils)} refunded for the items. Delivery and cash on delivery fees are not refunded.
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

function ReturnForm({ order, parcel, onDone }: { order: Order; parcel: Order["parcels"][number]; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [qty, setQty] = useState<Record<string, number>>({});
  const [reason, setReason] = useState<ReturnReason>("SIZE_FIT");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const chosen = parcel.items.filter((i) => (qty[i.offerId] ?? 0) > 0);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api().returns.request({
        orderNumber: order.number,
        reason,
        note: note.trim() || undefined,
        items: chosen.map((i) => ({ offerId: i.offerId, quantity: qty[i.offerId]! })),
      });
      setOpen(false);
      setQty({});
      setNote("");
      onDone();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ marginBottom: 8 }}>
      <div className="row-between wrap small">
        <span>
          Items from <strong>{parcel.seller.isLooma ? "Athleap" : parcel.seller.name}</strong> can be returned until {day(parcel.returnableUntil!)}.
        </span>
        {!open && <button className="btn btn-ghost" onClick={() => setOpen(true)}>Return items</button>}
      </div>
      {open && (
        <form onSubmit={submit} className="form-grid" style={{ marginTop: 10 }}>
          {parcel.items
            .filter((i) => i.returnableQuantity > 0)
            .map((i) => (
              <label key={i.offerId} style={{ gridColumn: "1 / -1" }}>
                {i.title}
                <select value={qty[i.offerId] ?? 0} onChange={(e) => setQty({ ...qty, [i.offerId]: Number(e.target.value) })}>
                  {Array.from({ length: i.returnableQuantity + 1 }, (_, n) => (
                    <option key={n} value={n}>{n === 0 ? "Keep" : `Return ${n}`}</option>
                  ))}
                </select>
              </label>
            ))}
          <label>
            Why are you returning?
            <select value={reason} onChange={(e) => setReason(e.target.value as ReturnReason)}>
              {Object.entries(RETURN_REASON_TEXT).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
          </label>
          <label>
            Anything we should know? (optional)
            <input value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
          </label>
          {error && <div className="error" style={{ gridColumn: "1 / -1" }}>{error}</div>}
          <div className="row-between" style={{ gridColumn: "1 / -1" }}>
            <button type="button" className="link-btn" onClick={() => setOpen(false)}>Cancel</button>
            <button className="btn btn-primary" disabled={busy || chosen.length === 0}>Send return request</button>
          </div>
        </form>
      )}
    </div>
  );
}
