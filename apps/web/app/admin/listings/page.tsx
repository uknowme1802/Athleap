"use client";

import Link from "next/link";
import { useState } from "react";
import type { AdminOffer, OfferStatus } from "@looma/api-client";
import { api } from "@/lib/api";
import { aed } from "@/lib/format";
import { errorText } from "@/lib/store";
import { Pager, StatusTag, Tabs, useLoad } from "../ui";
import { SkeletonRows } from "@/components/Skeleton";

const LIMIT = 25;
const TABS: { id: OfferStatus; label: string }[] = [
  { id: "PENDING_REVIEW", label: "In review" },
  { id: "ACTIVE", label: "Live" },
  { id: "PAUSED", label: "Paused" },
  { id: "REJECTED", label: "Rejected" },
];

export default function AdminListings() {
  const [status, setStatus] = useState<OfferStatus>("PENDING_REVIEW");
  const [page, setPage] = useState(1);
  const { data, error, reload } = useLoad(() => api().admin.offers({ status, page, limit: LIMIT }), [status, page]);

  return (
    <>
      <Tabs value={status} options={TABS} onChange={(s) => { setPage(1); setStatus(s); }} />
      <p className="muted small">Oldest first. Listings from sellers without an approved brand request wait here until you decide.</p>
      {error && <div className="error">{error}</div>}
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr><th>Product</th><th>SKU</th><th>Seller</th><th>Price</th><th>Stock</th><th>Status</th><th /></tr>
          </thead>
          <tbody>
            {!data && !error && <SkeletonRows cols={7} />}
            {data?.items.length === 0 && <tr><td colSpan={7} className="muted">Nothing here.</td></tr>}
            {data?.items.map((o) => <Row key={o.id} offer={o} onDone={reload} />)}
          </tbody>
        </table>
      </div>
      {data && <Pager page={page} total={data.total} limit={LIMIT} onPage={setPage} />}
    </>
  );
}

function Row({ offer: o, onDone }: { offer: AdminOffer; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function review(decision: "APPROVE" | "REJECT") {
    setBusy(true);
    setErr(null);
    try {
      await api().admin.reviewOffer(o.id, decision);
      onDone();
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <tr>
      <td><Link href={`/product/${o.product.slug}`}>{o.product.title}</Link><div className="muted small">{o.brand.name} · {o.colour} · {o.size}</div></td>
      <td className="small">{o.sku}</td>
      <td>{o.seller.businessName}{o.seller.status !== "APPROVED" && <div className="warn small">Seller is {o.seller.status.toLowerCase()}</div>}</td>
      <td>{aed(o.priceFils)}{o.wasPriceFils ? <div className="muted small">was {aed(o.wasPriceFils)}</div> : null}</td>
      <td>{o.stock}</td>
      <td><StatusTag status={o.status} />{err && <div className="warn small" style={{ whiteSpace: "normal" }}>{err}</div>}</td>
      <td>
        {o.status === "PENDING_REVIEW" && (
          <>
            <button className="link-btn" disabled={busy} onClick={() => review("APPROVE")}>Approve</button>{" "}
            <button className="link-btn" disabled={busy} onClick={() => review("REJECT")}>Reject</button>
          </>
        )}
      </td>
    </tr>
  );
}
