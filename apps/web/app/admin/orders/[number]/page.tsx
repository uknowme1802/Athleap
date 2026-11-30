"use client";

import Link from "next/link";
import { use, useState } from "react";
import type { AdminOrder, ParcelUpdate } from "@looma/api-client";
import { api } from "@/lib/api";
import { aed } from "@/lib/format";
import { errorText } from "@/lib/store";
import { StatusTag, dateTime, humanise, useLoad } from "../../ui";

/** What the next button on a parcel says, and the status it moves the parcel to. */
const NEXT_STEP: Record<string, { to: ParcelUpdate["status"]; label: string } | undefined> = {
  PENDING: { to: "ACCEPTED", label: "Accept" },
  ACCEPTED: { to: "PACKED", label: "Mark packed" },
  PACKED: { to: "SHIPPED", label: "Mark shipped" },
  SHIPPED: { to: "DELIVERED", label: "Mark delivered" },
};

export default function AdminOrderPage({ params }: { params: Promise<{ number: string }> }) {
  const { number } = use(params);
  const { data, error, reload } = useLoad(() => api().admin.order(number), [number]);
  if (error) return <div className="error">{error}</div>;
  if (!data) return <p className="muted">Loading…</p>;
  return <OrderView order={data} onChange={reload} />;
}

function OrderView({ order, onChange }: { order: AdminOrder; onChange: () => void }) {
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState("");

  const canCancel =
    order.paymentMethod === "CASH_ON_DELIVERY" &&
    ["PLACED", "CONFIRMED"].includes(order.status) &&
    order.parcels.every((p) => p.status !== "SHIPPED" && p.status !== "DELIVERED");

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

  return (
    <>
      <div className="row-between wrap">
        <div>
          <Link href="/admin/orders" className="muted small">← All orders</Link>
          <h2 style={{ margin: "4px 0" }}>Order {order.number} <StatusTag status={order.status} /></h2>
          <p className="muted small">Placed {dateTime(order.placedAt ?? order.createdAt)} · <Link href={`/admin/invoices?q=${order.number}`}>Invoices</Link></p>
        </div>
        {canCancel && (
          <div className="row-between" style={{ gap: 8 }}>
            <input
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Reason (optional)"
              aria-label="Cancellation reason"
              style={{ padding: "10px 12px", borderRadius: 10, border: "1.5px solid var(--line)" }}
            />
            <button
              className="btn btn-ghost"
              disabled={busy}
              onClick={() => confirm(`Cancel order ${order.number} and put the items back in stock?`) && run(() => api().admin.cancelOrder(order.number, reason || undefined))}
            >
              Cancel order
            </button>
          </div>
        )}
      </div>
      {msg && <div className="error">{msg}</div>}

      {order.risk.status === "REVIEW" && (
        <div className="panel" style={{ marginTop: 12, borderColor: "var(--sale)" }}>
          <h3>Held for a fraud check</h3>
          <ul className="ticks">{order.risk.reasons.map((r) => <li key={r.code}>{r.label}</li>)}</ul>
          <p className="muted small">Nothing can be prepared and the sellers have not been told. Check the customer, then decide.</p>
          <div className="row-between wrap" style={{ gap: 8, justifyContent: "flex-start" }}>
            <input
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Note (optional)"
              aria-label="Decision note"
              style={{ padding: "10px 12px", border: "1.5px solid var(--line)" }}
            />
            <button className="btn btn-primary" disabled={busy} onClick={() => run(() => api().admin.decideRisk(order.number, "approve", reason || undefined))}>Approve order</button>
            <button
              className="btn btn-ghost"
              disabled={busy}
              onClick={() => confirm(`Reject order ${order.number}? It will be cancelled and the items put back in stock.`) && run(() => api().admin.decideRisk(order.number, "reject", reason || undefined))}
            >
              Reject and cancel
            </button>
            <button
              className="btn btn-ghost"
              disabled={busy}
              onClick={() => confirm(`Add ${order.customer.phone} to the block list?`) && run(() => api().admin.block({ kind: "PHONE", phone: order.customer.phone, reason: `Order ${order.number}` }))}
            >
              Block this phone
            </button>
          </div>
        </div>
      )}
      {order.risk.status === "APPROVED" && <p className="muted small">Fraud check passed.</p>}
      {order.risk.status === "REJECTED" && <p className="muted small">Rejected in the fraud check.</p>}

      <div className="form-grid" style={{ margin: "16px 0", alignItems: "start" }}>
        <div className="panel">
          <h3>Customer</h3>
          <p>{order.customer.name ?? order.address.fullName}<br /><span className="muted">{order.customer.phone}{order.customer.email ? ` · ${order.customer.email}` : ""}</span></p>
          <h3>Delivery address</h3>
          <p>
            {order.address.fullName} · {order.address.phone}<br />
            {[order.address.flat, order.address.building, order.address.area, order.address.emirate].filter(Boolean).join(", ")}
          </p>
        </div>
        <div className="panel">
          <h3>Payment</h3>
          <p>
            {order.paymentMethod === "CASH_ON_DELIVERY" ? "Cash on delivery" : humanise(order.paymentMethod)}
            {order.payments.map((p, i) => <span key={i}> · <StatusTag status={p.status} /></span>)}
          </p>
          <table className="table"><tbody>
            <tr><td>Subtotal</td><td>{aed(order.subtotalFils)}</td></tr>
            {order.discountFils > 0 && <tr><td>Discount</td><td>−{aed(order.discountFils)}</td></tr>}
            <tr><td>Delivery</td><td>{order.deliveryFeeFils ? aed(order.deliveryFeeFils) : "Free"}</td></tr>
            {order.codFeeFils > 0 && <tr><td>Cash on delivery fee</td><td>{aed(order.codFeeFils)}</td></tr>}
            <tr><td><strong>Total</strong></td><td><strong>{aed(order.totalFils)}</strong></td></tr>
            <tr><td className="muted small">Includes VAT</td><td className="muted small">{aed(order.vatFils)}</td></tr>
          </tbody></table>
        </div>
      </div>

      <h3>Parcels</h3>
      {order.parcels.map((p) => (
        <Parcel key={p.id} parcel={p} orderOpen={["PLACED", "CONFIRMED", "PARTIALLY_SHIPPED", "SHIPPED"].includes(order.status)} busy={busy}
          onMove={(update) => run(() => api().admin.updateParcel(order.number, p.id, update))} />
      ))}

      <h3 style={{ marginTop: 20 }}>History</h3>
      <ul className="ticks">
        {order.history.map((h, i) => (
          <li key={i}><strong>{humanise(h.status)}</strong> · {dateTime(h.at)}{h.note ? <span className="muted"> — {h.note}</span> : null}</li>
        ))}
      </ul>
    </>
  );
}

function Parcel({
  parcel: p,
  orderOpen,
  busy,
  onMove,
}: {
  parcel: AdminOrder["parcels"][number];
  orderOpen: boolean;
  busy: boolean;
  onMove: (u: ParcelUpdate) => void;
}) {
  const [carrier, setCarrier] = useState("");
  const [tracking, setTracking] = useState("");
  const next = orderOpen ? NEXT_STEP[p.status] : undefined;
  const shipping = next?.to === "SHIPPED";

  return (
    <div className="panel">
      <div className="row-between wrap">
        <strong>{p.seller.name}{p.seller.isLooma ? " (Athleap)" : ""}</strong>
        <StatusTag status={p.status} />
      </div>
      <div className="table-wrap" style={{ boxShadow: "none" }}>
        <table className="table">
          <tbody>
            {p.items.map((i) => (
              <tr key={i.offerId}><td>{i.title}</td><td>× {i.quantity}</td><td>{aed(i.lineTotalFils)}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
      {(p.carrier || p.trackingNumber) && (
        <p className="small">Shipped with {p.carrier}{p.trackingNumber ? ` · tracking ${p.trackingNumber}` : ""}{p.shippedAt ? ` · ${dateTime(p.shippedAt)}` : ""}</p>
      )}
      {p.deliveredAt && <p className="small">Delivered {dateTime(p.deliveredAt)}</p>}
      {next && (
        <div className="row-between wrap" style={{ gap: 8 }}>
          {shipping ? (
            <div className="row-between" style={{ gap: 8 }}>
              <input value={carrier} onChange={(e) => setCarrier(e.target.value)} placeholder="Carrier, e.g. Aramex" aria-label="Carrier"
                style={{ padding: "10px 12px", borderRadius: 10, border: "1.5px solid var(--line)" }} />
              <input value={tracking} onChange={(e) => setTracking(e.target.value)} placeholder="Tracking number" aria-label="Tracking number"
                style={{ padding: "10px 12px", borderRadius: 10, border: "1.5px solid var(--line)" }} />
            </div>
          ) : <span />}
          <button
            className="btn btn-primary"
            disabled={busy || (shipping && !carrier.trim())}
            onClick={() => onMove({ status: next.to, ...(shipping ? { carrier: carrier.trim(), trackingNumber: tracking.trim() || undefined } : {}) })}
          >
            {next.label}
          </button>
        </div>
      )}
    </div>
  );
}
