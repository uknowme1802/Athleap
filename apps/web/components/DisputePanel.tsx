"use client";

import { useCallback, useEffect, useState } from "react";
import { DISPUTE_CATEGORIES, DISPUTE_CATEGORY_IDS, DISPUTE_MESSAGE_MIN, DISPUTE_TEXT_MIN, DISPUTE_WINDOW_DAYS } from "@looma/shared";
import type { Dispute, DisputeStatus, Order } from "@looma/api-client";
import { api } from "@/lib/api";
import { aed } from "@/lib/format";
import { errorText } from "@/lib/store";

const STATUS_TEXT: Record<DisputeStatus, string> = {
  OPEN: "Received",
  UNDER_REVIEW: "Being looked at",
  RESOLVED: "Resolved",
  REJECTED: "Closed, no action",
};

const OUTCOME_TEXT: Record<string, string> = {
  REFUND: "Refunded",
  PARTIAL_REFUND: "Partly refunded",
  REPLACEMENT: "Replacement on its way",
  NO_ACTION: "No action taken",
};

const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** Report a problem with an order and talk to Athleap about it. */
export default function DisputePanel({ order }: { order: Order }) {
  const [list, setList] = useState<Dispute[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState(false);
  const [category, setCategory] = useState<string>(DISPUTE_CATEGORY_IDS[0]);
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [reply, setReply] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    try {
      setList(await api().disputes.forOrder(order.number));
    } catch (e) {
      setError(errorText(e));
    }
  }, [order.number]);
  useEffect(() => {
    void load();
  }, [load]);

  // Once something has shipped there is something to report (not received, damaged, wrong item).
  const reportable = order.parcels.some((p) => p.status === "SHIPPED" || p.status === "DELIVERED" || p.status === "RETURNED");
  if (!list) return error ? <div className="error">{error}</div> : null;
  const active = list.some((d) => d.status === "OPEN" || d.status === "UNDER_REVIEW");
  if (!reportable && list.length === 0) return null;

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await action();
      await load();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="panel" style={{ marginTop: 16 }}>
      <div className="row-between wrap">
        <h3 style={{ margin: 0 }}>Problems with this order</h3>
        {reportable && !active && !form && <button className="btn btn-ghost" onClick={() => setForm(true)}>Report a problem</button>}
      </div>
      {error && <div className="error">{error}</div>}

      {form && (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              await api().disputes.open(order.number, { category, description: description.trim() });
              setForm(false);
              setDescription("");
            });
          }}
        >
          <label className="dialog-field">
            What went wrong?
            <select value={category} onChange={(e) => setCategory(e.target.value)}>
              {DISPUTE_CATEGORY_IDS.map((id) => <option key={id} value={id}>{DISPUTE_CATEGORIES[id]}</option>)}
            </select>
          </label>
          <label className="dialog-field">
            Tell us what happened
            <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={4} maxLength={1000} required placeholder="The more detail you give, the faster we can help." />
          </label>
          <div className="row-between" style={{ justifyContent: "flex-end", gap: 8 }}>
            <button type="button" className="btn btn-ghost" onClick={() => setForm(false)} disabled={busy}>Cancel</button>
            <button className="btn btn-primary" disabled={busy || description.trim().length < DISPUTE_TEXT_MIN}>Send report</button>
          </div>
        </form>
      )}

      {list.length === 0 && !form && <p className="muted small" style={{ margin: 0 }}>Something not right? You can report it for {DISPUTE_WINDOW_DAYS} days after you order.</p>}

      {list.map((d) => {
        const open = d.status === "OPEN" || d.status === "UNDER_REVIEW";
        return (
          <div key={d.number} className="dispute">
            <div className="row-between wrap">
              <strong>{d.number} · {DISPUTE_CATEGORIES[d.category as keyof typeof DISPUTE_CATEGORIES] ?? d.category}</strong>
              <span className={"tag" + (d.status === "RESOLVED" ? " tag-new" : "")}>{STATUS_TEXT[d.status]}</span>
            </div>
            <div className="muted small">Reported {when(d.createdAt)}</div>
            <p className="small" style={{ margin: "6px 0" }}>{d.description}</p>
            {d.messages.map((m) => (
              <div key={m.id} className={"bubble " + (m.from === "STAFF" ? "staff" : "mine")}>
                <div className="muted small">{m.from === "STAFF" ? "Athleap" : "You"} · {when(m.at)}</div>
                {m.body}
              </div>
            ))}
            {!open && (
              <div className="notice">
                <strong>{d.outcome ? OUTCOME_TEXT[d.outcome] ?? d.outcome : "Closed"}</strong>
                {d.refundFils > 0 && <> · {aed(d.refundFils)} is on its way back to you</>}
                {d.resolutionNote && <><br />{d.resolutionNote}</>}
              </div>
            )}
            {open && (
              <form
                className="reply-row"
                onSubmit={(e) => {
                  e.preventDefault();
                  void run(async () => {
                    await api().disputes.message(d.number, (reply[d.number] ?? "").trim());
                    setReply({ ...reply, [d.number]: "" });
                  });
                }}
              >
                <input
                  value={reply[d.number] ?? ""}
                  onChange={(e) => setReply({ ...reply, [d.number]: e.target.value })}
                  placeholder="Add a message"
                  aria-label="Add a message"
                  maxLength={1000}
                />
                <button className="btn btn-ghost" disabled={busy || (reply[d.number] ?? "").trim().length < DISPUTE_MESSAGE_MIN}>Send</button>
              </form>
            )}
          </div>
        );
      })}
    </div>
  );
}
