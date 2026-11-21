"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { aed } from "@/lib/format";
import { useStore } from "@/lib/store";

function OrderView() {
  const id = useSearchParams().get("id");
  const { ready, orders } = useStore();
  if (!ready) return <div className="container section">Loading…</div>;
  const o = orders.find((x) => x.id === id);
  if (!o)
    return (
      <div className="container section empty">
        <h1>Order not found</h1>
        <Link href="/" className="btn btn-primary">Back home</Link>
      </div>
    );
  return (
    <div className="container section narrow">
      <div className="success">
        <div className="check-circle">✓</div>
        <h1>Thanks, your order is placed</h1>
        <p className="muted">Order {o.id} · {o.payment === "cod" ? "Pay with cash on delivery" : "Paid by card (demo)"}</p>
      </div>
      <div className="panel">
        <h3>Delivering to</h3>
        <p>{o.address.name}, {o.address.street}, {o.address.area}, {o.address.emirate} · {o.address.phone}</p>
        <hr />
        {o.items.map((i) => (
          <div key={`${i.productId}-${i.sellerId}-${i.size}`} className="row-between small">
            <span>{i.qty} × {i.name} ({i.size})</span><span>{aed(i.price * i.qty)}</span>
          </div>
        ))}
        <hr />
        <div className="row-between total"><span>Total</span><span>{aed(o.total)}</span></div>
      </div>
      <Link href="/shop" className="btn btn-primary">Continue shopping</Link>
    </div>
  );
}

export default function OrderPage() {
  return <Suspense fallback={null}><OrderView /></Suspense>;
}
