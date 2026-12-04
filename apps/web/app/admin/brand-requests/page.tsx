"use client";

import { useState } from "react";
import type { AdminBrandRequest } from "@looma/api-client";
import { api } from "@/lib/api";
import { errorText } from "@/lib/store";
import { Pager, useLoad } from "../ui";
import { SkeletonRows } from "@/components/Skeleton";

const LIMIT = 25;

export default function AdminBrandRequests() {
  const [page, setPage] = useState(1);
  const { data, error, reload } = useLoad(() => api().admin.brandRequests({ pending: true, page, limit: LIMIT }), [page]);

  return (
    <>
      <p className="muted small">Sellers must be approved for a brand before their listings for it go live without review. Check the proof they sent.</p>
      {error && <div className="error">{error}</div>}
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>Brand</th><th>Seller</th><th>Proof</th><th /></tr></thead>
          <tbody>
            {!data && !error && <SkeletonRows cols={4} />}
            {data?.items.length === 0 && <tr><td colSpan={4} className="muted">No requests waiting.</td></tr>}
            {data?.items.map((r) => <Row key={r.id} request={r} onDone={reload} />)}
          </tbody>
        </table>
      </div>
      {data && <Pager page={page} total={data.total} limit={LIMIT} onPage={setPage} />}
    </>
  );
}

function Row({ request: r, onDone }: { request: AdminBrandRequest; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function review(decision: "APPROVE" | "REJECT") {
    setBusy(true);
    setErr(null);
    try {
      await api().admin.reviewBrandRequest(r.id, decision);
      onDone();
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  const proof = r.evidenceUrl && /^https?:\/\//i.test(r.evidenceUrl) ? r.evidenceUrl : null;
  return (
    <tr>
      <td><strong>{r.brand.name}</strong></td>
      <td>{r.seller.businessName}</td>
      <td className="small">
        {proof ? <a href={proof} target="_blank" rel="noopener noreferrer">View proof</a> : (r.evidenceUrl ?? <span className="muted">None given</span>)}
        {err && <div className="warn small">{err}</div>}
      </td>
      <td>
        <button className="link-btn" disabled={busy} onClick={() => review("APPROVE")}>Approve</button>{" "}
        <button className="link-btn" disabled={busy} onClick={() => review("REJECT")}>Reject</button>
      </td>
    </tr>
  );
}
