"use client";

import Link from "next/link";
import { useState } from "react";
import { DISPUTE_CATEGORIES } from "@looma/shared";
import type { DisputeStatus } from "@looma/api-client";
import { api } from "@/lib/api";
import { Pager, StatusTag, Tabs, dateTime, useLoad } from "../ui";
import { SkeletonRows } from "@/components/Skeleton";

const LIMIT = 25;
type Filter = DisputeStatus | "ACTIVE" | "ALL";
const TABS: { id: Filter; label: string }[] = [
  { id: "ACTIVE", label: "To handle" },
  { id: "OPEN", label: "New" },
  { id: "UNDER_REVIEW", label: "Being looked at" },
  { id: "RESOLVED", label: "Resolved" },
  { id: "REJECTED", label: "Closed, no action" },
  { id: "ALL", label: "All" },
];

export default function AdminDisputes() {
  const [status, setStatus] = useState<Filter>("ACTIVE");
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const { data, error } = useLoad(() => api().admin.disputes({ status: status === "ALL" ? undefined : status, q: q || undefined, page, limit: LIMIT }), [status, q, page]);

  return (
    <>
      <h2>Customer problems</h2>
      <Tabs value={status} options={TABS} onChange={(s) => { setPage(1); setStatus(s); }} />
      <form className="reply-row" style={{ margin: "12px 0" }} onSubmit={(e) => { e.preventDefault(); setPage(1); setQ(text.trim()); }}>
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Report number, order number, customer name or phone" aria-label="Search" />
        <button className="btn btn-ghost">Search</button>
      </form>
      {error && <div className="error">{error}</div>}
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>Reported</th><th>Report</th><th>Order</th><th>Customer</th><th>Problem</th><th>Messages</th><th>Status</th></tr></thead>
          <tbody>
            {!data && !error && <SkeletonRows cols={7} />}
            {data?.items.length === 0 && <tr><td colSpan={7} className="muted">Nothing here.</td></tr>}
            {data?.items.map((d) => (
              <tr key={d.number}>
                <td className="small">{dateTime(d.createdAt)}</td>
                <td><Link href={`/admin/disputes/${d.number}`}><strong>{d.number}</strong></Link></td>
                <td><Link href={`/admin/orders/${d.orderNumber}`}>{d.orderNumber}</Link></td>
                <td>{d.customer.name ?? "No name"}<div className="muted small">{d.customer.phone}</div></td>
                <td className="small">{DISPUTE_CATEGORIES[d.category as keyof typeof DISPUTE_CATEGORIES] ?? d.category}</td>
                <td className="small">{d.messages}</td>
                <td><StatusTag status={d.status} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {data && <Pager page={data.page} total={data.total} limit={LIMIT} onPage={setPage} />}
    </>
  );
}
