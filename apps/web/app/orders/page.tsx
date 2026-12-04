"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { OrderSummary, Page } from "@looma/api-client";
import { api } from "@/lib/api";
import { aed } from "@/lib/format";
import { errorText } from "@/lib/store";
import RequireSignIn from "@/components/RequireSignIn";
import { ListSkeleton } from "@/components/Skeleton";

export default function OrdersPage() {
  return (
    <RequireSignIn message="Sign in to see your orders.">
      <Orders />
    </RequireSignIn>
  );
}

function Orders() {
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Page<OrderSummary> | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    api()
      .orders.list(page, 10)
      .then((d) => live && setData(d))
      .catch((e) => live && setError(errorText(e)));
    return () => {
      live = false;
    };
  }, [page]);

  if (error) return <div className="container section"><div className="error">{error}</div></div>;
  if (!data) return <ListSkeleton summary={false} />;
  const pages = Math.max(1, Math.ceil(data.total / data.limit));

  return (
    <div className="container section">
      <h1>My orders</h1>
      {data.items.length === 0 ? (
        <div className="empty">
          <p className="muted">You have not placed an order yet.</p>
          <Link href="/shop" className="btn btn-primary">Start shopping</Link>
        </div>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Order</th><th>Date</th><th>Items</th><th>Status</th><th>Total</th></tr></thead>
            <tbody>
              {data.items.map((o) => (
                <tr key={o.number}>
                  <td><Link href={`/order/${o.number}`}><strong>{o.number}</strong></Link></td>
                  <td>{new Date(o.createdAt).toLocaleDateString("en-AE")}</td>
                  <td className="clip">{o.titles.join(", ")}{o.itemCount > o.titles.length ? "…" : ""}</td>
                  <td><span className="tag">{o.status.replace("_", " ").toLowerCase()}</span></td>
                  <td>{aed(o.totalFils)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {pages > 1 && (
        <div className="row-between" style={{ marginTop: 16 }}>
          <button className="btn btn-ghost" disabled={page <= 1} onClick={() => setPage(page - 1)}>← Previous</button>
          <span className="muted">Page {page} of {pages}</span>
          <button className="btn btn-ghost" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next →</button>
        </div>
      )}
    </div>
  );
}
