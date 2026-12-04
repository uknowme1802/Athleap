"use client";

import Link from "next/link";
import { use, useCallback, useEffect, useState } from "react";
import { ApiError, type CancelReason, type Order } from "@looma/api-client";
import CancelReasonDialog from "@/components/CancelReasonDialog";
import { api } from "@/lib/api";
import { aed } from "@/lib/format";
import { errorText } from "@/lib/store";
import RequireSignIn from "@/components/RequireSignIn";
import CodConfirmPanel from "@/components/CodConfirmPanel";
import DisputePanel from "@/components/DisputePanel";
import InvoicePanel from "@/components/InvoicePanel";
import ReturnPanel from "@/components/ReturnPanel";
import TrackingPanel from "@/components/TrackingPanel";
import { ListSkeleton } from "@/components/Skeleton";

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
  const [cancelOpen, setCancelOpen] = useState(false);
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

  const submitCancel = useCallback(
    async (reason: CancelReason) => {
      setOrder(await api().orders.cancel(number, reason));
      setError(null);
      setCancelOpen(false);
    },
    [number],
  );

  if (missing)
    return (
      <div className="container section empty">
        <h1>Order not found</h1>
        <Link href="/orders" className="btn btn-primary">My orders</Link>
      </div>
    );
  if (!order) return error ? <div className="container section"><div className="error">{error}</div></div> : <ListSkeleton />;

  const placed = order.status !== "CANCELLED" && order.status !== "PENDING_PAYMENT";
  // The "thanks" welcome is for a fresh order; later visits just show where it is.
  const needsConfirm = order.codConfirmation === "PENDING" && order.status === "PLACED";
  const justPlaced = order.status === "PLACED" && !needsConfirm;
  const cancelRequested = order.cancellation?.status === "REQUESTED";
  const canCancel = awaitingPayment || (order.status === "PLACED" && !cancelRequested && order.parcels.every((p) => p.status === "PENDING"));
  const a = order.address;
  return (
    <div className="container section narrow">
      <div className="success">
        {placed && !needsConfirm && <div className="check-circle">✓</div>}
        <h1>{needsConfirm ? "One more step: confirm your order" : justPlaced ? "Thanks, your order is placed" : (STATUS_TEXT[order.status] ?? order.status)}</h1>
        <p className="muted">
          Order {order.number} · {order.paymentMethod === "CASH_ON_DELIVERY" ? "Pay with cash on delivery" : awaitingPayment ? `Pay by ${order.paymentMethod === "UPI" ? "UPI" : "card"}` : order.status === "CANCELLED" ? (order.paymentMethod === "UPI" ? "UPI" : "Card") : `Paid by ${order.paymentMethod === "UPI" ? "UPI" : "card"}`} · {STATUS_TEXT[order.status] ?? order.status}
        </p>
      </div>
      {error && <div className="error">{error}</div>}
      {awaitingPayment && (
        <div className="notice" style={{ marginBottom: 16 }}>
          This order is waiting for payment. We hold the items for a short while.{" "}
          <Link href={`/pay/${order.number}`}><strong>Pay now</strong></Link>
        </div>
      )}
      {order.underReview && !cancelRequested && !needsConfirm && (
        <div className="notice" style={{ marginBottom: 16 }}>
          We are doing a quick check on this order before we prepare it. This usually takes a few hours, and we will message you when it moves on. You can cancel it any time before it ships.
        </div>
      )}
      {!cancelRequested && <CodConfirmPanel order={order} onChanged={setOrder} />}
      {cancelRequested && order.cancellation && (
        <div className="notice" style={{ marginBottom: 16 }}>
          <strong>Cancellation requested.</strong> You asked to cancel this order ({order.cancellation.issue}). We have paused it while Athleap reviews your request, and we will message you with the answer.
          {online && " If it is approved, the full amount is refunded to the payment method you used."}
        </div>
      )}
      {order.cancellation?.status === "REJECTED" && (
        <div className="notice" style={{ marginBottom: 16 }}>
          <strong>Your cancellation request was declined.</strong> {order.cancellation.decisionNote ?? "The order is going ahead."}
        </div>
      )}
      {order.status === "CANCELLED" && order.cancellation && (
        <div className="notice" style={{ marginBottom: 16 }}>
          <strong>Reason:</strong> {order.cancellation.category ? `${order.cancellation.category}, ${order.cancellation.issue}. ` : ""}{order.cancellation.description}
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
      <DisputePanel order={order} />
      <ReturnPanel order={order} onChanged={() => void api().orders.get(number).then(setOrder).catch(() => undefined)} />
      <div className="row-between wrap" style={{ marginTop: 16 }}>
        <Link href="/shop" className="btn btn-primary">Continue shopping</Link>
        {canCancel && <button className="btn btn-ghost" onClick={() => setCancelOpen(true)}>{awaitingPayment ? "Cancel order" : "Request cancellation"}</button>}
      </div>
      <CancelReasonDialog
        open={cancelOpen}
        audience="customer"
        title={awaitingPayment ? "Cancel this order?" : "Request to cancel this order"}
        intro={
          awaitingPayment
            ? "You will not be charged. The items go back on the shelf."
            : "Tell us why. Athleap reviews every cancellation: we pause your order while we look, and you will get a message with our answer."
        }
        confirmLabel={awaitingPayment ? "Cancel order" : "Send request"}
        onSubmit={submitCancel}
        onClose={() => setCancelOpen(false)}
      />
    </div>
  );
}
