"use client";

import Link from "next/link";
import { use, useCallback, useEffect, useState } from "react";
import { ApiError, type Order } from "@looma/api-client";
import { useConfirm } from "@/components/ConfirmDialog";
import { api } from "@/lib/api";
import { aed } from "@/lib/format";
import { errorText } from "@/lib/store";
import RequireSignIn from "@/components/RequireSignIn";
import InvoicePanel from "@/components/InvoicePanel";
import ReturnPanel from "@/components/ReturnPanel";
import TrackingPanel from "@/components/TrackingPanel";

const STATUS_TEXT: Record<string, string> = {
  PENDING_PAYMENT: "Waiting for payment",
  PLACED: "Order placed",
  CONFIRMED: "Confirmed",
  PARTIALLY_SHIPPED: "Partly shipped",
  SHIPPED: "On its way",
  DELIVERED: "Delivered",
  CANCELLED: "Cancelled",
  REFUNDED: "Refunded",
};

export default function OrderPage({ params }: { params: Promise<{ number: string }> }) {
  const { number } = use(params);
  return (
    <RequireSignIn message="Sign in to see your order.">
      <OrderView number={number} />
    </RequireSignIn>
  );
}

function OrderView({ number }: { number: string }) {
  const [order, setOrder] = useState<Order | null>(null);
  const [missing, setMissing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ask = useConfirm();
  const online = order?.paymentMethod === "CARD" || order?.paymentMethod === "UPI";
  const awaitingPayment = order?.status === "PENDING_PAYMENT";

  useEffect(() => {
    let live = true;
    api()
      .orders.get(number)
      .then((o) => live && setOrder(o))
      .catch((e) => {
        if (!live) return;
        if (e instanceof ApiError && e.status === 404) setMissing(true);
        else setError(errorText(e));
      });
    return () => {
      live = false;
    };
  }, [number]);

  const cancel = useCallback(async () => {
    if (!(await ask({ title: "Cancel this order?", message: online && !awaitingPayment ? "We will refund the full amount to the payment method you used. The items go back on the shelf." : "You will not be charged. The items go back on the shelf.", confirmLabel: "Yes, cancel order", cancelLabel: "Keep my order", danger: true }))) return;
    setBusy(true);
    try {
      setOrder(await api().orders.cancel(number));
      setError(null);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }, [number, ask, online, awaitingPayment]);

  if (missing)
    return (
      <div className="container section empty">
        <h1>Order not found</h1>
        <Link href="/orders" className="btn btn-primary">My orders</Link>
      </div>
    );
  if (!order) return <div className="container section">{error ? <div className="error">{error}</div> : "Loading…"}</div>;

  const placed = order.status !== "CANCELLED" && order.status !== "PENDING_PAYMENT";
  // The "thanks" welcome is for a fresh order; later visits just show where it is.
  const justPlaced = order.status === "PLACED";
  const canCancel = awaitingPayment || (order.status === "PLACED" && order.parcels.every((p) => p.status === "PENDING"));
  const a = order.address;
  return (
    <div className="container section narrow">
      <div className="success">
        {placed && <div className="check-circle">✓</div>}
        <h1>{justPlaced ? "Thanks, your order is placed" : (STATUS_TEXT[order.status] ?? order.status)}</h1>
        <p className="muted">
          Order {order.number} · {order.paymentMethod === "CASH_ON_DELIVERY" ? "Pay with cash on delivery" : `${awaitingPayment ? "Pay by" : "Paid by"} ${order.paymentMethod === "UPI" ? "UPI" : "card"}`} · {STATUS_TEXT[order.status] ?? order.status}
        </p>
      </div>
      {error && <div className="error">{error}</div>}
      {awaitingPayment && (
        <div className="notice" style={{ marginBottom: 16 }}>
          This order is waiting for payment. We hold the items for a short while.{" "}
          <Link href={`/pay/${order.number}`}><strong>Pay now</strong></Link>
        </div>
      )}
      {order.underReview && (
        <div className="notice" style={{ marginBottom: 16 }}>
          We are doing a quick check on this order before we prepare it. This usually takes a few hours, and we will message you when it moves on. You can cancel it any time before it ships.
        </div>
      )}
      <div className="panel">
        <h3>Delivering to</h3>
        <p>{a.fullName}, {a.flat ? `${a.flat}, ` : ""}{a.building}, {a.area}, {a.emirate} · {a.phone}</p>
        {order.parcels.map((p) => (
          <div key={p.seller.slug}>
            <hr />
            <div className="row-between small">
              <strong>Sold by {p.seller.isLooma ? "Athleap" : p.seller.name}</strong>
              <span className="tag">{p.status.charAt(0) + p.status.slice(1).toLowerCase()}</span>
            </div>
            {p.trackingNumber && <div className="muted small">{p.carrier} tracking {p.trackingNumber}</div>}
            {p.items.map((i) => (
              <div key={i.offerId} className="row-between small">
                <span>{i.quantity} × {i.title}</span><span>{aed(i.lineTotalFils)}</span>
              </div>
            ))}
          </div>
        ))}
        <hr />
        <div className="row-between small"><span>Subtotal</span><span>{aed(order.subtotalFils)}</span></div>
        {order.discountFils > 0 && <div className="row-between small"><span>Coupon{order.couponCode ? ` ${order.couponCode}` : ""}</span><span>−{aed(order.discountFils)}</span></div>}
        <div className="row-between small"><span>Delivery</span><span>{order.deliveryFeeFils ? aed(order.deliveryFeeFils) : "Free"}</span></div>
        {order.codFeeFils > 0 && <div className="row-between small"><span>Cash on delivery fee</span><span>{aed(order.codFeeFils)}</span></div>}
        <div className="row-between total"><span>Total</span><span>{aed(order.totalFils)}</span></div>
        <div className="muted small">Includes VAT of {aed(order.vatFils)}</div>
      </div>
      <TrackingPanel order={order} />
      <InvoicePanel order={order} />
      <ReturnPanel order={order} onChanged={() => void api().orders.get(number).then(setOrder).catch(() => undefined)} />
      <div className="row-between wrap" style={{ marginTop: 16 }}>
        <Link href="/shop" className="btn btn-primary">Continue shopping</Link>
        {canCancel && <button className="btn btn-ghost" onClick={cancel} disabled={busy}>Cancel order</button>}
      </div>
    </div>
  );
}
