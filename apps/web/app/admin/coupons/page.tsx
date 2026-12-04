"use client";

import { useState } from "react";
import type { Coupon, CouponInput } from "@looma/api-client";
import { useConfirm } from "@/components/ConfirmDialog";
import { api } from "@/lib/api";
import { aedText } from "@/lib/format";
import { errorText } from "@/lib/store";
import { dateTime, useLoad } from "../ui";
import { SkeletonRows } from "@/components/Skeleton";

const EMPTY = { code: "", description: "", type: "PERCENT" as "PERCENT" | "FIXED", value: "10", maxDiscount: "", minSubtotal: "", maxUses: "", perUserLimit: "", startsAt: "", endsAt: "" };

/** A date-time-local value (no zone) becomes an ISO string with the browser's zone, which the API requires. */
const iso = (v: string) => (v ? new Date(v).toISOString() : null);
const num = (v: string) => (v.trim() === "" ? null : Number(v));

function describe(c: Coupon) {
  const off = c.type === "PERCENT" ? `${c.value}% off` : `${aedText(c.value)} off`;
  const parts = [off];
  if (c.type === "PERCENT" && c.maxDiscountFils) parts.push(`up to ${aedText(c.maxDiscountFils)}`);
  if (c.minSubtotalFils) parts.push(`min ${aedText(c.minSubtotalFils)}`);
  return parts.join(" · ");
}

function state(c: Coupon): string {
  const now = Date.now();
  if (!c.isActive) return "Off";
  if (c.startsAt && new Date(c.startsAt).getTime() > now) return "Scheduled";
  if (c.endsAt && new Date(c.endsAt).getTime() <= now) return "Expired";
  if (c.maxUses !== null && c.usedCount >= c.maxUses) return "Used up";
  return "Live";
}

export default function AdminCouponsPage() {
  const ask = useConfirm();
  const { data, error, reload } = useLoad(() => api().admin.coupons(), []);
  const [form, setForm] = useState(EMPTY);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof EMPTY) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm({ ...form, [k]: e.target.value });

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

  function create(e: React.FormEvent) {
    e.preventDefault();
    const input: CouponInput = {
      code: form.code,
      description: form.description.trim() || null,
      type: form.type,
      value: Number(form.value),
      maxDiscountAed: form.type === "PERCENT" ? num(form.maxDiscount) : null,
      minSubtotalAed: num(form.minSubtotal),
      maxUses: num(form.maxUses),
      perUserLimit: num(form.perUserLimit),
      startsAt: iso(form.startsAt),
      endsAt: iso(form.endsAt),
    };
    void run(async () => {
      await api().admin.createCoupon(input);
      setForm(EMPTY);
    });
  }

  return (
    <>
      <h2>Coupons</h2>
      <form className="panel" onSubmit={create}>
        <h3 style={{ margin: 0 }}>New coupon</h3>
        <div className="form-grid">
          <label>Code<input value={form.code} onChange={set("code")} placeholder="WELCOME10" required minLength={3} maxLength={30} /></label>
          <label>Description (optional)<input value={form.description} onChange={set("description")} maxLength={200} /></label>
          <label>Type
            <select value={form.type} onChange={set("type")}>
              <option value="PERCENT">Percentage off</option>
              <option value="FIXED">Fixed amount off (AED)</option>
            </select>
          </label>
          <label>{form.type === "PERCENT" ? "Percent (1 to 100)" : "Amount (AED)"}<input type="number" min={form.type === "PERCENT" ? "1" : "0.01"} max={form.type === "PERCENT" ? "100" : undefined} step={form.type === "PERCENT" ? "1" : "0.01"} value={form.value} onChange={set("value")} required /></label>
          {form.type === "PERCENT" && <label>Most it can take off, AED (optional)<input type="number" min="0.01" step="0.01" value={form.maxDiscount} onChange={set("maxDiscount")} /></label>}
          <label>Minimum items total, AED (optional)<input type="number" min="0.01" step="0.01" value={form.minSubtotal} onChange={set("minSubtotal")} /></label>
          <label>Total uses allowed (optional)<input type="number" min="1" step="1" value={form.maxUses} onChange={set("maxUses")} /></label>
          <label>Uses per customer (optional)<input type="number" min="1" step="1" value={form.perUserLimit} onChange={set("perUserLimit")} /></label>
          <label>Starts (optional)<input type="datetime-local" value={form.startsAt} onChange={set("startsAt")} /></label>
          <label>Ends (optional)<input type="datetime-local" value={form.endsAt} onChange={set("endsAt")} /></label>
        </div>
        <p className="muted small" style={{ margin: 0 }}>Athleap pays for the discount: sellers are still paid for the full item price. A coupon takes money off the items only, not delivery.</p>
        {msg && <div className="error">{msg}</div>}
        <div><button className="btn btn-primary" disabled={busy}>Create coupon</button></div>
      </form>

      {error && <div className="error">{error}</div>}
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>Code</th><th>Discount</th><th>Used</th><th>Valid</th><th>Status</th><th /></tr></thead>
          <tbody>
            {!data && !error && <SkeletonRows cols={6} />}
            {data?.length === 0 && <tr><td colSpan={6} className="muted">No coupons yet.</td></tr>}
            {data?.map((c) => (
              <tr key={c.id}>
                <td><strong>{c.code}</strong>{c.description && <div className="muted small">{c.description}</div>}</td>
                <td className="small">{describe(c)}</td>
                <td className="small">{c.usedCount}{c.maxUses !== null ? ` / ${c.maxUses}` : ""}{c.orderCount > c.usedCount ? <div className="muted">{c.orderCount} orders in total, incl. cancelled</div> : null}{c.perUserLimit ? <div className="muted">{c.perUserLimit} per customer</div> : null}</td>
                <td className="small">{c.startsAt ? dateTime(c.startsAt) : "Now"} to {c.endsAt ? dateTime(c.endsAt) : "no end"}</td>
                <td><span className={"tag" + (state(c) === "Live" ? " tag-new" : "")}>{state(c)}</span></td>
                <td className="small">
                  <button className="link-btn" disabled={busy} onClick={() => run(() => api().admin.updateCoupon(c.id, { isActive: !c.isActive }))}>{c.isActive ? "Switch off" : "Switch on"}</button>{" "}
                  {c.orderCount === 0 ? (
                    <button
                      className="link-btn"
                      disabled={busy}
                      onClick={async () => {
                        if (await ask({ title: `Delete ${c.code}?`, message: "This cannot be undone.", confirmLabel: "Delete", danger: true })) void run(() => api().admin.deleteCoupon(c.id));
                      }}
                    >
                      Delete
                    </button>
                  ) : (
                    <span className="muted" title="Orders used this coupon, so it is kept for the records. Switch it off instead.">Kept for records</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
