"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { use, useState } from "react";
import type { AccountSummary, AdminOrder, CourierRate, ParcelUpdate, Shipment, ShipmentStatus } from "@looma/api-client";
import CancelReasonDialog from "@/components/CancelReasonDialog";
import { useConfirm } from "@/components/ConfirmDialog";
import { api } from "@/lib/api";
import { aed } from "@/lib/format";
import { errorText } from "@/lib/store";
import { StatusTag, dateTime, humanise, useLoad } from "../../ui";
import { openShipmentLabel } from "@/lib/invoices";
import { PanelSkeleton } from "@/components/Skeleton";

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
  if (!data) return <PanelSkeleton />;
  return <OrderView order={data} onChange={reload} />;
}

function OrderView({ order, onChange }: { order: AdminOrder; onChange: () => void }) {
  const ask = useConfirm();
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState("");

  const [cancelOpen, setCancelOpen] = useState(false);
  const canCancel =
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
          <button className="btn btn-ghost" disabled={busy} onClick={() => setCancelOpen(true)}>Cancel order</button>
        )}
      </div>
      {msg && <div className="error">{msg}</div>}

      {order.cod?.status === "PENDING" && order.status === "PLACED" && (
        <div className="panel warm-panel" style={{ marginTop: 12 }}>
          <h3>Confirm this cash on delivery order</h3>
          <p className="small" style={{ margin: 0 }}>
            The customer was sent a code by text message and has not entered it yet. Nothing can be prepared until the order is confirmed.
            Texts sent: {order.cod.codesSent}. Wrong codes typed: {order.cod.wrongCodes}. Calls with no answer: {order.cod.callAttempts}.
          </p>
          <p className="small" style={{ margin: 0 }}>Call <strong>{order.address.phone}</strong> ({order.address.fullName}), check the address and that they still want the order, then confirm.</p>
          <div className="row-between wrap" style={{ gap: 8, justifyContent: "flex-start" }}>
            <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Note (optional)" aria-label="Call note" style={{ padding: "10px 12px", border: "1.5px solid var(--line)" }} />
            <button className="btn btn-primary" disabled={busy} onClick={() => run(() => api().admin.codConfirmation(order.number, "confirm", reason || undefined))}>Confirmed by phone</button>
            <button className="btn btn-ghost" disabled={busy} onClick={() => run(() => api().admin.codConfirmation(order.number, "no_answer", reason || undefined))}>No answer</button>
            <button className="btn btn-ghost" disabled={busy || order.cod.codesSent >= 3} onClick={() => run(() => api().admin.codConfirmation(order.number, "resend"))}>Send a new code</button>
          </div>
        </div>
      )}
      {order.cod?.status === "CONFIRMED" && <p className="muted small">Cash on delivery confirmed {order.cod.confirmedVia === "STAFF_CALL" ? "by phone" : "by the customer with the text message code"}{order.cod.confirmedAt ? ` · ${dateTime(order.cod.confirmedAt)}` : ""}.</p>}
      {order.cancellation?.status === "REQUESTED" && (
        <div className="panel" style={{ marginTop: 12, borderColor: "var(--sale)" }}>
          <h3>Customer asked to cancel</h3>
          <CancellationDetails order={order} />
          <p className="muted small">The order is paused: no parcel can move until you decide. Approving cancels it, restocks the items{order.payments.some((p) => p.method !== "CASH_ON_DELIVERY" && p.status === "PAID") ? " and refunds the payment in full" : ""}.</p>
          <div className="row-between wrap" style={{ gap: 8, justifyContent: "flex-start" }}>
            <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Note to keep (optional)" aria-label="Decision note" style={{ padding: "10px 12px", border: "1.5px solid var(--line)" }} />
            <button
              className="btn btn-danger"
              disabled={busy}
              onClick={async () => { if (await ask({ title: `Approve the cancellation of ${order.number}?`, message: "The order is cancelled and the customer is told.", confirmLabel: "Approve and cancel", danger: true })) run(() => api().admin.decideCancellation(order.number, "approve", reason || undefined)); }}
            >
              Approve cancellation
            </button>
            <button className="btn btn-ghost" disabled={busy} onClick={() => run(() => api().admin.decideCancellation(order.number, "reject", reason || undefined))}>Decline, keep the order</button>
          </div>
        </div>
      )}
      {order.cancellation && order.cancellation.status !== "REQUESTED" && (
        <div className="panel" style={{ marginTop: 12 }}>
          <h3>{order.cancellation.status === "APPROVED" ? "Cancelled" : "Cancellation request declined"}</h3>
          <CancellationDetails order={order} />
        </div>
      )}

      {order.risk.status === "REVIEW" && order.status === "PLACED" && (
        <div className="panel" style={{ marginTop: 12, borderColor: "var(--sale)" }}>
          <h3>Held for a fraud check</h3>
          <ul className="plain-list">{order.risk.reasons.map((r) => <li key={r.code}>{r.label}</li>)}</ul>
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
              onClick={async () => { if (await ask({ title: `Reject order ${order.number}?`, message: "It will be cancelled and the items put back in stock.", confirmLabel: "Reject and cancel", danger: true })) run(() => api().admin.decideRisk(order.number, "reject", reason || undefined)); }}
            >
              Reject and cancel
            </button>
            <button
              className="btn btn-ghost"
              disabled={busy}
              onClick={async () => { if (await ask({ title: "Block this phone number?", message: `${order.customer.phone} will not be able to place orders.`, confirmLabel: "Block", danger: true })) run(() => api().admin.block({ kind: "PHONE", phone: order.customer.phone, reason: `Order ${order.number}` })); }}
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
            {order.paymentMethod === "CASH_ON_DELIVERY" ? "Cash on delivery" : (order.paymentMethod === "UPI" ? "UPI" : humanise(order.paymentMethod))}
            {order.payments.map((p, i) => <span key={i}> · <StatusTag status={order.status === "CANCELLED" && p.status === "FAILED" ? "NOT_COLLECTED" : p.status} /></span>)}
          </p>
          <table className="table"><tbody>
            <tr><td>Subtotal</td><td>{aed(order.subtotalFils)}</td></tr>
            {order.discountFils > 0 && <tr><td>Discount{order.couponCode ? ` (coupon ${order.couponCode})` : ""}</td><td>−{aed(order.discountFils)}</td></tr>}
            <tr><td>Delivery</td><td>{order.deliveryFeeFils ? aed(order.deliveryFeeFils) : "Free"}</td></tr>
            {order.codFeeFils > 0 && <tr><td>Cash on delivery fee</td><td>{aed(order.codFeeFils)}</td></tr>}
            <tr><td><strong>Total</strong></td><td><strong>{aed(order.totalFils)}</strong></td></tr>
            <tr><td className="muted small">Includes VAT</td><td className="muted small">{aed(order.vatFils)}</td></tr>
          </tbody></table>
        </div>
      </div>

      <h3>Parcels</h3>
      {order.parcels.map((p) => (
        <Parcel key={p.id} parcel={p} orderOpen={["PLACED", "CONFIRMED", "PARTIALLY_SHIPPED", "SHIPPED"].includes(order.status) && order.cancellation?.status !== "REQUESTED" && order.cod?.status !== "PENDING" && !(order.risk.status === "REVIEW")} busy={busy}
          onMove={(update) => run(() => api().admin.updateParcel(order.number, p.id, update))}
          onBook={(service) => run(() => api().admin.bookCourier(order.number, p.id, service))}
          onSimulate={(status) => run(() => api().admin.simulateShipment(p.shipment!.id, status))}
          onError={setMsg} />
      ))}

      <h3 style={{ marginTop: 20 }}>History</h3>
      <ul className="ticks">
        {order.history.map((h, i) => (
          <li key={i}><strong>{humanise(h.status)}</strong> · {dateTime(h.at)}{h.note ? <span className="muted"> — {h.note}</span> : null}</li>
        ))}
      </ul>
      <CancelReasonDialog
        open={cancelOpen}
        audience="staff"
        title={`Cancel order ${order.number}?`}
        intro="The items go back in stock, an online payment is refunded in full, and the customer is told the reason you give."
        confirmLabel="Cancel order"
        onSubmit={async (r) => { await api().admin.cancelOrder(order.number, r); setCancelOpen(false); onChange(); }}
        onClose={() => setCancelOpen(false)}
      />
    </>
  );
}

function Account({ label, a }: { label: string; a: AccountSummary | null }) {
  if (!a) return null;
  return (
    <div>
      <strong>{label}</strong>
      <div className="small">
        {a.name ?? "No name"} <span className="tag">{a.role === "ADMIN" ? "Admin" : "Customer"}</span>
        <br />
        <span className="muted">ID {a.id}</span>
        <br />
        <span className="muted">{a.phone}{a.email ? ` · ${a.email}` : ""}</span>
      </div>
    </div>
  );
}

/** What was given as the reason, and the accounts involved: who asked, who decided, and whose order it is. */
function CancellationDetails({ order }: { order: AdminOrder }) {
  const c = order.cancellation!;
  const staffCancelled = c.source === "ADMIN";
  return (
    <>
      <p className="small" style={{ margin: 0 }}>
        <strong>{c.category}: {c.issue}</strong><br />
        {c.description}
        {c.decisionNote && <><br /><span className="muted">Staff note: {c.decisionNote}</span></>}
        <br /><span className="muted">{staffCancelled ? "Cancelled by Athleap staff" : "Requested by the customer"} · {dateTime(c.requestedAt)}{c.decidedAt ? ` · decided ${dateTime(c.decidedAt)}` : ""}</span>
      </p>
      <div className="form-grid" style={{ alignItems: "start" }}>
        {staffCancelled ? <Account label="Cancelled by (admin)" a={c.requestedBy} /> : <Account label="Requested by (customer)" a={c.requestedBy} />}
        {c.decidedBy && !staffCancelled && <Account label={c.status === "APPROVED" ? "Approved by (admin)" : "Declined by (admin)"} a={c.decidedBy} />}
        <Account label="Order belongs to (customer)" a={{ ...order.customer, role: "CUSTOMER" }} />
      </div>
    </>
  );
}

function Parcel({
  parcel: p,
  orderOpen,
  busy,
  onMove,
  onBook,
  onSimulate,
  onError,
}: {
  parcel: AdminOrder["parcels"][number];
  orderOpen: boolean;
  busy: boolean;
  onMove: (u: ParcelUpdate) => void;
  onBook: (service: "STANDARD" | "EXPRESS") => void;
  onSimulate: (status: Exclude<ShipmentStatus, "BOOKED" | "CANCELLED">) => void;
  onError: (message: string | null) => void;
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
              <tr key={i.offerId}><td className="wrap">{i.title}</td><td>× {i.quantity}</td><td>{aed(i.lineTotalFils)}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
      {(p.carrier || p.trackingNumber) && (
        <p className="small">Shipped with {p.carrier}{p.trackingNumber ? ` · tracking ${p.trackingNumber}` : ""}{p.shippedAt ? ` · ${dateTime(p.shippedAt)}` : ""}</p>
      )}
      {p.deliveredAt && <p className="small">Delivered {dateTime(p.deliveredAt)}</p>}
      {p.shipment && <ShipmentBox shipment={p.shipment} busy={busy} onSimulate={onSimulate} onError={onError} />}
      {orderOpen && p.status === "PACKED" && !p.shipment && <CourierBooking parcelId={p.id} busy={busy} onBook={onBook} />}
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

const FINAL: ShipmentStatus[] = ["DELIVERED", "RETURNED", "CANCELLED"];
/** What the demo courier can be told, given where the parcel is. */
const SIMULATE: Record<string, { to: Exclude<ShipmentStatus, "BOOKED" | "CANCELLED">; label: string }[]> = {
  BOOKED: [{ to: "PICKED_UP", label: "Picked up" }],
  PICKED_UP: [{ to: "IN_TRANSIT", label: "In transit" }],
  IN_TRANSIT: [{ to: "OUT_FOR_DELIVERY", label: "Out for delivery" }],
  OUT_FOR_DELIVERY: [{ to: "DELIVERED", label: "Delivered" }, { to: "FAILED_ATTEMPT", label: "Failed attempt" }],
  FAILED_ATTEMPT: [{ to: "OUT_FOR_DELIVERY", label: "Try again" }, { to: "RETURNING", label: "Send back" }],
  RETURNING: [{ to: "RETURNED", label: "Back at seller" }],
};

function ShipmentBox({ shipment: s, busy, onSimulate, onError }: { shipment: Shipment; busy: boolean; onSimulate: (s: Exclude<ShipmentStatus, "BOOKED" | "CANCELLED">) => void; onError: (m: string | null) => void }) {
  return (
    <div className="panel" style={{ background: "var(--panel)" }}>
      <div className="row-between wrap">
        <strong>{s.courierName} · {humanise(s.service)}</strong>
        <StatusTag status={s.status} />
      </div>
      <p className="small">
        Tracking <strong>{s.trackingNumber}</strong>
        {s.etaDays ? ` · about ${s.etaDays} day${s.etaDays === 1 ? "" : "s"}` : ""} · courier charge {aed(s.feeFils)}
        {s.codAmountFils > 0 ? <> · collects <strong>{aed(s.codAmountFils)}</strong> cash{s.cashHandedOver ? " (handed over)" : ""}</> : " · prepaid"}
        {s.attempts > 0 ? ` · ${s.attempts} failed attempt${s.attempts === 1 ? "" : "s"}` : ""}
      </p>
      <ul className="ticks">
        {s.events.map((e, i) => (
          <li key={i}><strong>{humanise(e.status)}</strong> · {dateTime(e.at)}{[e.location, e.note].filter(Boolean).length ? <span className="muted"> — {[e.location, e.note].filter(Boolean).join(", ")}</span> : null}</li>
        ))}
      </ul>
      <div className="row-between wrap" style={{ gap: 8, justifyContent: "flex-start" }}>
        <button className="btn btn-ghost" onClick={() => openShipmentLabel(s.id).catch((e) => onError(errorText(e)))}>Print label</button>
        {s.canSimulate && !FINAL.includes(s.status) && (
          <>
            <span className="muted small">Demo courier:</span>
            {(SIMULATE[s.status] ?? []).map((a) => (
              <button key={a.to} className="btn btn-ghost" disabled={busy} onClick={() => onSimulate(a.to)}>{a.label}</button>
            ))}
          </>
        )}
      </div>
    </div>
  );
}

function CourierBooking({ parcelId, busy, onBook }: { parcelId: string; busy: boolean; onBook: (s: "STANDARD" | "EXPRESS") => void }) {
  const number = useParams<{ number: string }>().number;
  const { data, error } = useLoad(() => api().admin.courierQuote(number, parcelId), [number, parcelId]);
  const [service, setService] = useState<CourierRate["service"]>("STANDARD");
  return (
    <div className="panel" style={{ background: "var(--panel)" }}>
      <strong>Book a courier{data ? ` · ${data.courier}` : ""}</strong>
      {error && <div className="error">{error}</div>}
      {data && (
        <>
          {data.rates.map((r) => (
            <label key={r.service} className="check">
              <input type="radio" name={`svc-${parcelId}`} checked={service === r.service} onChange={() => setService(r.service)} />
              {r.service === "EXPRESS" ? "Leap" : "Standard"} · {r.etaDays === 1 ? "next day" : `about ${r.etaDays} days`} · courier charge {aed(r.feeFils)}
            </label>
          ))}
          <div><button className="btn btn-primary" disabled={busy} onClick={() => onBook(service)}>Book and mark shipped</button></div>
          <p className="muted small">Booking marks the parcel as shipped and issues its tax invoice. Or ship it with another carrier below.</p>
        </>
      )}
    </div>
  );
}
