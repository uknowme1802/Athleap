"use client";

import { useState } from "react";
import type { BlockListInput } from "@looma/api-client";
import { FRAUD_LIMITS } from "@looma/shared";
import { useConfirm } from "@/components/ConfirmDialog";
import { api } from "@/lib/api";
import { dirhams } from "@/lib/format";
import { errorText } from "@/lib/store";
import { Tabs, dateTime, useLoad } from "../ui";
import { SkeletonRows } from "@/components/Skeleton";

const L = FRAUD_LIMITS;

export default function AdminFraudPage() {
  const ask = useConfirm();
  const { data, error, reload } = useLoad(() => api().admin.blocklist(), []);
  const [kind, setKind] = useState<"PHONE" | "ADDRESS">("PHONE");
  const [form, setForm] = useState({ phone: "", emirate: "Dubai", area: "", building: "", flat: "", reason: "" });
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setMsg(null);
    try {
      await action();
      reload();
    } catch (e) {
      setMsg(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  function add(e: React.FormEvent) {
    e.preventDefault();
    const reason = form.reason.trim() || undefined;
    const input: BlockListInput =
      kind === "PHONE"
        ? { kind, phone: form.phone, reason }
        : { kind, emirate: form.emirate, area: form.area, building: form.building, flat: form.flat, reason };
    void run(async () => {
      await api().admin.block(input);
      setForm({ ...form, phone: "", area: "", building: "", flat: "", reason: "" });
    });
  }

  return (
    <>
      <h2>Fraud rules</h2>
      <div className="panel">
        <h3>What the checkout checks</h3>
        <ul className="ticks">
          <li><strong>Refused:</strong> a phone number or delivery flat on the block list; {L.ordersPerDayBlock} or more orders in 24 hours; {L.openCodBlock} or more undelivered cash on delivery orders.</li>
          <li><strong>Held for review (placed, but nothing is prepared and sellers are not told):</strong> {L.ordersPerDayReview} or more orders in 24 hours; {L.openCodReview} or more undelivered cash on delivery orders; {L.cancelledCodReview} or more cancelled cash on delivery orders in 30 days; an account under {L.newAccountHours} hours old with a cash on delivery order over {dirhams(L.newAccountCodFils / 100)}; {L.sharedAddressReview} or more other accounts ordering to the same flat in a week.</li>
        </ul>
        <p className="muted small">Held orders appear under Orders (“Held for fraud check”) and on the overview. Approve to let them go ahead, or reject to cancel and restock.</p>
      </div>

      <h3 style={{ marginTop: 20 }}>Block list</h3>
      <Tabs value={kind} options={[{ id: "PHONE", label: "Phone number" }, { id: "ADDRESS", label: "Delivery address" }]} onChange={setKind} />
      <form className="panel" onSubmit={add}>
        <div className="form-grid">
          {kind === "PHONE" ? (
            <label className="span2">Phone number<input value={form.phone} onChange={set("phone")} placeholder="0501234567" required /></label>
          ) : (
            <>
              <label>Emirate<input value={form.emirate} onChange={set("emirate")} required /></label>
              <label>Area<input value={form.area} onChange={set("area")} required /></label>
              <label>Building<input value={form.building} onChange={set("building")} required /></label>
              <label>Flat or villa number<input value={form.flat} onChange={set("flat")} required /></label>
            </>
          )}
          <label className="span2">Reason (optional)<input value={form.reason} onChange={set("reason")} maxLength={200} /></label>
        </div>
        {msg && <div className="error">{msg}</div>}
        <div><button className="btn btn-primary" disabled={busy}>Add to block list</button></div>
      </form>

      {error && <div className="error">{error}</div>}
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>Type</th><th>Blocked</th><th>Reason</th><th>Added</th><th /></tr></thead>
          <tbody>
            {!data && !error && <SkeletonRows cols={5} />}
            {data?.length === 0 && <tr><td colSpan={5} className="muted">Nothing is blocked.</td></tr>}
            {data?.map((b) => (
              <tr key={b.id}>
                <td>{b.kind === "PHONE" ? "Phone" : "Address"}</td>
                <td>{b.kind === "ADDRESS" ? b.value.split("|").join(", ") : b.value}</td>
                <td className="small">{b.reason ?? <span className="muted">—</span>}</td>
                <td className="small">{dateTime(b.createdAt)}</td>
                <td>
                  <button className="link-btn" disabled={busy} onClick={async () => { if (await ask({ title: "Remove from the block list?", message: "This customer or address will be able to order again.", confirmLabel: "Remove", danger: true })) void run(() => api().admin.unblock(b.id)); }}>
                    Remove
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
