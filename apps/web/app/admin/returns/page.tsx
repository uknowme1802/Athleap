"use client";

import Link from "next/link";
import { useState } from "react";
import type { ReturnStatus } from "@looma/api-client";
import { api } from "@/lib/api";
import { aed } from "@/lib/format";
import { RETURN_REASON_TEXT } from "@/components/ReturnPanel";
import { Pager, StatusTag, Tabs, dateTime, useLoad } from "../ui";
import { SkeletonRows } from "@/components/Skeleton";

const LIMIT = 25;
type Filter = ReturnStatus | "ALL";
const TABS: { id: Filter; label: string }[] = [
  { id: "REQUESTED", label: "To decide" },
  { id: "APPROVED", label: "Approved" },
  { id: "PICKED_UP", label: "Picked up" },
  { id: "RECEIVED", label: "To refund" },
  { id: "REFUNDED", label: "Refunded" },
  { id: "REJECTED", label: "Rejected" },
  { id: "ALL", label: "All" },
];

export default function AdminReturns() {
  const [status, setStatus] = useState<Filter>("REQUESTED");
  const [page, setPage] = useState(1);
  const { data, error } = useLoad(() => api().admin.returns({ status: status === "ALL" ? undefined : status, page, limit: LIMIT }), [status, page]);

  return (
    <>
      <Tabs value={status} options={TABS} onChange={(s) => { setPage(1); setStatus(s); }} />
      {error && <div className="error">{error}</div>}
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr><th>Asked</th><th>Order</th><th>Customer</th><th>Seller</th><th>Items</th><th>Reason</th><th>Refunded</th><th>Status</th></tr>
          </thead>
          <tbody>
            {!data && !error && <SkeletonRows cols={8} />}
            {data?.items.length === 0 && <tr><td colSpan={8} className="muted">No returns here.</td></tr>}
            {data?.items.map((r) => (
              <tr key={r.id}>
                <td className="small"><Link href={`/admin/returns/${r.id}`}>{dateTime(r.createdAt)}</Link></td>
                <td>{r.orderNumber}</td>
                <td>{r.customer.name}<div className="muted small">{r.customer.phone}</div></td>
                <td className="small">{r.seller}</td>
                <td className="small">{r.items.map((i) => `${i.quantity} × ${i.title}`).join(", ")}</td>
                <td className="small">{RETURN_REASON_TEXT[r.reason]}</td>
                <td>{r.refundFils ? aed(r.refundFils) : "—"}</td>
                <td><StatusTag status={r.status} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {data && <Pager page={page} total={data.total} limit={LIMIT} onPage={setPage} />}
    </>
  );
}
