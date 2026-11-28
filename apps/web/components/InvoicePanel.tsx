"use client";

import { useEffect, useState } from "react";
import type { Order, TaxInvoice } from "@looma/api-client";
import { api } from "@/lib/api";
import { aed } from "@/lib/format";
import { invoiceTitle, openInvoicePdf } from "@/lib/invoices";
import { errorText } from "@/lib/store";

const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

/** Tax invoices and credit notes for one order. They appear once items ship, and again after a refund. */
export default function InvoicePanel({ order }: { order: Order }) {
  const [items, setItems] = useState<TaxInvoice[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  // `order` is replaced whenever the order reloads (a parcel ships, a return is refunded), so invoices follow.
  useEffect(() => {
    api()
      .invoices.forOrder(order.number)
      .then((r) => setItems(r.items))
      .catch((e) => setError(errorText(e)));
  }, [order]);

  if (!items?.length && !error) return null;
  return (
    <div className="panel" style={{ marginTop: 16 }}>
      <h3>Invoices</h3>
      {error && <div className="error">{error}</div>}
      {items?.map((i) => (
        <div key={i.id} className="row-between wrap small" style={{ padding: "8px 0", borderTop: "1px solid var(--line)" }}>
          <span>
            <strong>{invoiceTitle(i)} {i.number}</strong>
            <span className="muted"> · {i.supplierName} · {day(i.issuedAt)} · {i.kind === "CREDIT_NOTE" ? "credit " : ""}{aed(i.grossFils)}</span>
          </span>
          <button className="btn btn-ghost" onClick={() => openInvoicePdf(i.id).catch((e) => setError(errorText(e)))}>View PDF</button>
        </div>
      ))}
    </div>
  );
}
