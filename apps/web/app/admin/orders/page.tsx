"use client";

import Link from "next/link";
import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import type { OrderStatus } from "@looma/api-client";
import { api } from "@/lib/api";
import { aed } from "@/lib/format";
import { Pager, StatusTag, dateTime, humanise, useLoad } from "../ui";
import { PanelSkeleton, SkeletonRows } from "@/components/Skeleton";

const STATUSES: OrderStatus[] = ["PLACED", "CONFIRMED", "PARTIALLY_SHIPPED", "SHIPPED", "DELIVERED", "CANCELLED", "PENDING_PAYMENT"];
const LIMIT = 25;

export default function AdminOrdersPage() {
  return (
    <Suspense fallback={<PanelSkeleton />}>
      <Orders />
    </Suspense>
  );
}

function Orders() {
  const initial = useSearchParams().get("status");
  const [status, setStatus] = useState<OrderStatus | "">(STATUSES.includes(initial as OrderStatus) ? (initial as OrderStatus) : "");
  const [held, setHeld] = useState(useSearchParams().get("risk") === "REVIEW");
  const [codPending, setCodPending] = useState(useSearchParams().get("cod") === "PENDING");
  const [cancelAsked, setCancelAsked] = useState(useSearchParams().get("cancel") === "REQUESTED");
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const { data, error } = useLoad(
    () => api().admin.orders({ status: status || undefined, risk: held ? "REVIEW" : undefined, cancel: cancelAsked ? "REQUESTED" : undefined, cod: codPending ? "PENDING" : undefined, q: q || undefined, page, limit: LIMIT }),
    [status, held, cancelAsked, codPending, q, page],
  );

  return (
    <>
      <form
        className="row-between wrap"
        style={{ marginBottom: 12 }}
        onSubmit={(e) => {
          e.preventDefault();
          setPage(1);
          setQ(text.trim());
        }}
      >
        <div className="form-grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", flex: 1, alignItems: "end" }}>
          <label>
            Status
            <select value={status} onChange={(e) => { setPage(1); setStatus(e.target.value as OrderStatus | ""); }}>
              <option value="">All orders</option>
              {STATUSES.map((s) => <option key={s} value={s}>{humanise(s)}</option>)}
            </select>
          </label>
          <label className="check" style={{ alignSelf: "end", paddingBottom: 12 }}>
            <input type="checkbox" checked={held} onChange={(e) => { setPage(1); setHeld(e.target.checked); }} />
            Held for fraud check
          </label>
          <label className="check" style={{ alignSelf: "end", paddingBottom: 12 }}>
            <input type="checkbox" checked={cancelAsked} onChange={(e) => { setPage(1); setCancelAsked(e.target.checked); }} />
            Cancellation requested
          </label>
          <label className="check" style={{ alignSelf: "end", paddingBottom: 12 }}>
            <input type="checkbox" checked={codPending} onChange={(e) => { setPage(1); setCodPending(e.target.checked); }} />
            COD to confirm
          </label>
          <label>
            Order number, customer name or phone
            <input value={text} onChange={(e) => setText(e.target.value)} placeholder="LM-… or 0501234567" />
          </label>
        </div>
        <button className="btn btn-ghost">Search</button>
      </form>

      {error && <div className="error">{error}</div>}
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr><th>Order</th><th>Placed</th><th>Customer</th><th>Sellers</th><th>Payment</th><th>Total</th><th>Status</th></tr>
          </thead>
          <tbody>
            {!data && !error && <SkeletonRows cols={7} />}
            {data?.items.length === 0 && <tr><td colSpan={7} className="muted">No orders match.</td></tr>}
            {data?.items.map((o) => (
              <tr key={o.number}>
                <td><Link href={`/admin/orders/${o.number}`}><strong>{o.number}</strong></Link></td>
                <td className="small">{dateTime(o.createdAt)}</td>
                <td>{o.customer.name}<div className="muted small">{o.customer.phone} · {o.customer.emirate}</div></td>
                <td className="small">{o.sellers.join(", ")}</td>
                <td className="small">{o.paymentMethod === "CASH_ON_DELIVERY" ? "Cash on delivery" : (o.paymentMethod === "UPI" ? "UPI" : humanise(o.paymentMethod))}</td>
                <td>{aed(o.totalFils)}</td>
                <td><StatusTag status={o.status} />{o.riskStatus === "REVIEW" && o.status === "PLACED" && <> <span className="tag tag-sale">Held</span></>}{o.cancelRequested && <> <span className="tag tag-sale">Cancel requested</span></>}{o.codPending && <> <span className="tag">Confirm COD</span></>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {data && <Pager page={page} total={data.total} limit={LIMIT} onPage={setPage} />}
    </>
  );
}
