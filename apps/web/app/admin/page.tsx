"use client";

import Link from "next/link";
import { api } from "@/lib/api";
import { aed } from "@/lib/format";
import { humanise, useLoad } from "./ui";
import { PanelSkeleton } from "@/components/Skeleton";

export default function AdminHome() {
  const { data, error } = useLoad(() => api().admin.stats(), []);
  if (error) return <div className="error">{error}</div>;
  if (!data) return <PanelSkeleton />;

  const todo = [
    { label: "Sellers waiting for approval", n: data.pending.sellers, href: "/admin/sellers" },
    { label: "Listings waiting for review", n: data.pending.listings, href: "/admin/listings" },
    { label: "Brand requests waiting", n: data.pending.brandRequests, href: "/admin/brand-requests" },
    { label: "New orders to start", n: data.orders.PLACED ?? 0, href: "/admin/orders?status=PLACED" },
    { label: "Cash on delivery orders to confirm", n: data.pending.codToConfirm, href: "/admin/orders?cod=PENDING" },
    { label: "Open customer problems", n: data.pending.disputes, href: "/admin/disputes" },
    { label: "Cancellation requests to decide", n: data.pending.cancelRequests, href: "/admin/orders?cancel=REQUESTED" },
    { label: "Orders held for fraud check", n: data.pending.heldOrders, href: "/admin/orders?risk=REVIEW" },
    { label: "Parcels with a courier problem", n: data.pending.courierAttention, href: "/admin/courier" },
    { label: "Returns to decide or refund", n: data.pending.returns, href: "/admin/returns" },
  ];

  return (
    <>
      <h2>Needs attention</h2>
      <div className="stats">
        {todo.map((t) => (
          <Link key={t.label} href={t.href} className="stat">
            <span className="muted small">{t.label}</span>
            <strong>{t.n}</strong>
          </Link>
        ))}
      </div>

      <h2>Sales</h2>
      <div className="stats">
        <div className="stat"><span className="muted small">Orders today</span><strong>{data.ordersToday}</strong></div>
        <div className="stat"><span className="muted small">Orders placed, all time</span><strong>{data.salesOrders}</strong></div>
        <div className="stat"><span className="muted small">Sales, all time (incl. VAT)</span><strong>{aed(data.salesFils)}</strong></div>
      </div>

      <h2>Orders by status</h2>
      <div className="stats">
        {Object.entries(data.orders).map(([status, n]) => (
          <Link key={status} href={`/admin/orders?status=${status}`} className="stat">
            <span className="muted small">{humanise(status)}</span>
            <strong>{n}</strong>
          </Link>
        ))}
        {Object.keys(data.orders).length === 0 && <p className="muted">No orders yet.</p>}
      </div>
    </>
  );
}
