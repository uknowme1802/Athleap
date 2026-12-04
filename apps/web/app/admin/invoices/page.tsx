"use client";

import Link from "next/link";
import { useState } from "react";
import type { InvoiceKind } from "@looma/api-client";
import { api } from "@/lib/api";
import { aedExact as aed } from "@/lib/format";
import { invoiceTitle, openInvoicePdf } from "@/lib/invoices";
import { errorText } from "@/lib/store";
import { Pager, Tabs, dateTime, useLoad } from "../ui";
import { SkeletonRows } from "@/components/Skeleton";

const LIMIT = 25;
type Filter = InvoiceKind | "ALL";
const TABS: { id: Filter; label: string }[] = [
  { id: "ALL", label: "All" },
  { id: "INVOICE", label: "Invoices" },
  { id: "CREDIT_NOTE", label: "Credit notes" },
];

export default function AdminInvoices() {
  const [kind, setKind] = useState<Filter>("ALL");
  const [q, setQ] = useState(() => (typeof window === "undefined" ? "" : (new URLSearchParams(window.location.search).get("q") ?? "")));
  const [page, setPage] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const { data, error: loadError } = useLoad(() => api().admin.invoices({ q: q.trim() || undefined, kind: kind === "ALL" ? undefined : kind, page, limit: LIMIT }), [q, kind, page]);

  return (
    <>
      <div className="row-between wrap" style={{ marginBottom: 12, gap: 8 }}>
        <input
          value={q}
          onChange={(e) => { setQ(e.target.value); setPage(1); }}
          placeholder="Search by invoice number, order number or seller"
          aria-label="Search invoices"
          style={{ padding: 10, borderRadius: 10, border: "1.5px solid var(--line)", minWidth: 300 }}
        />
        <span className="muted small">{data?.total ?? 0} documents</span>
      </div>
      <Tabs value={kind} options={TABS} onChange={(k) => { setPage(1); setKind(k); }} />
      {(error || loadError) && <div className="error">{error ?? loadError}</div>}
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr><th>Number</th><th>Type</th><th>Issued</th><th>Order</th><th>Supplier</th><th>VAT</th><th>Total</th><th /></tr>
          </thead>
          <tbody>
            {!data && !loadError && <SkeletonRows cols={8} />}
            {data?.items.length === 0 && <tr><td colSpan={8} className="muted">No invoices here. They are made when a parcel ships.</td></tr>}
            {data?.items.map((i) => (
              <tr key={i.id}>
                <td><strong>{i.number}</strong>{i.parentNumber && <div className="muted small">for {i.parentNumber}</div>}</td>
                <td className="small">{invoiceTitle(i)}{i.scope === "SERVICES" ? " (fees)" : ""}</td>
                <td className="small">{dateTime(i.issuedAt)}</td>
                <td><Link href={`/admin/orders/${i.orderNumber}`}>{i.orderNumber}</Link></td>
                <td className="small">{i.supplierName}<div className="muted">{i.supplierTrn ? `TRN ${i.supplierTrn}` : "No TRN"}</div></td>
                <td>{i.taxable ? aed(i.vatFils) : "—"}</td>
                <td><strong>{i.kind === "CREDIT_NOTE" ? "− " : ""}{aed(i.grossFils)}</strong></td>
                <td><button className="link-btn" onClick={() => openInvoicePdf(i.id).catch((e) => setError(errorText(e)))}>PDF</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {data && <Pager page={page} total={data.total} limit={LIMIT} onPage={setPage} />}
    </>
  );
}
