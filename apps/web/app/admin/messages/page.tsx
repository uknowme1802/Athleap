"use client";

import Link from "next/link";
import { useState } from "react";
import type { NotificationChannel, NotificationStatus } from "@looma/api-client";
import { api } from "@/lib/api";
import { errorText } from "@/lib/store";
import { Pager, StatusTag, Tabs, dateTime, humanise, useLoad } from "../ui";
import { SkeletonRows } from "@/components/Skeleton";

const LIMIT = 25;
type Channel = NotificationChannel | "ALL";
const TABS: { id: Channel; label: string }[] = [
  { id: "ALL", label: "All" },
  { id: "SMS", label: "Text" },
  { id: "WHATSAPP", label: "WhatsApp" },
  { id: "EMAIL", label: "Email" },
];
const STATUSES: (NotificationStatus | "")[] = ["", "QUEUED", "SENT", "FAILED"];

/**
 * Every message the platform sends. Until real text, WhatsApp and email providers are connected,
 * nothing leaves the machine, so this is also where you read what customers would receive.
 */
export default function AdminMessages() {
  const [channel, setChannel] = useState<Channel>("ALL");
  const [status, setStatus] = useState<NotificationStatus | "">("");
  const [q, setQ] = useState(() => (typeof window === "undefined" ? "" : (new URLSearchParams(window.location.search).get("q") ?? "")));
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);
  const { data, error, reload } = useLoad(
    () => api().admin.messages({ channel: channel === "ALL" ? undefined : channel, status: status || undefined, q: q.trim() || undefined, page, limit: LIMIT }),
    [channel, status, q, page],
  );

  async function run(action: () => Promise<string>) {
    setBusy(true);
    setMsg(null);
    try {
      setMsg({ ok: true, text: await action() });
      reload();
    } catch (e) {
      setMsg({ ok: false, text: errorText(e) });
    } finally {
      setBusy(false);
    }
  }

  const c = data?.counts;
  return (
    <>
      <div className="stats">
        <div className="stat"><span className="muted small">Waiting</span><strong>{c?.QUEUED ?? 0}</strong><span className="muted small">sent within seconds</span></div>
        <div className="stat"><span className="muted small">Sent</span><strong>{c?.SENT ?? 0}</strong></div>
        <div className="stat"><span className="muted small">Failed</span><strong>{c?.FAILED ?? 0}</strong><span className="muted small">gave up after 5 tries</span></div>
      </div>
      <div className="row-between wrap" style={{ gap: 8, margin: "12px 0" }}>
        <input
          value={q}
          onChange={(e) => { setQ(e.target.value); setPage(1); }}
          placeholder="Search by order number, phone, email or message type"
          aria-label="Search messages"
          style={{ padding: 10, borderRadius: 10, border: "1.5px solid var(--line)", minWidth: 320 }}
        />
        <div style={{ display: "flex", gap: 8 }}>
          <select value={status} onChange={(e) => { setStatus(e.target.value as NotificationStatus | ""); setPage(1); }} aria-label="Status">
            {STATUSES.map((s) => <option key={s} value={s}>{s ? humanise(s) : "Any status"}</option>)}
          </select>
          <button
            className="btn btn-ghost"
            disabled={busy}
            onClick={() => run(async () => {
              const r = await api().admin.sendMessagesNow();
              return r.sent + r.failed + r.retrying === 0 ? "Nothing was waiting." : `Sent ${r.sent}${r.retrying ? `, ${r.retrying} will be tried again` : ""}${r.failed ? `, ${r.failed} failed` : ""}.`;
            })}
          >
            Send waiting now
          </button>
        </div>
      </div>
      {msg && <div className={msg.ok ? "notice" : "error"} style={{ marginBottom: 12 }}>{msg.text}</div>}

      <Tabs value={channel} options={TABS} onChange={(ch) => { setPage(1); setChannel(ch); }} />
      {error && <div className="error">{error}</div>}
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr><th>When</th><th>Channel</th><th>To</th><th>Message</th><th>Order</th><th>Status</th></tr>
          </thead>
          <tbody>
            {!data && !error && <SkeletonRows cols={6} />}
            {data?.items.length === 0 && <tr><td colSpan={6} className="muted">No messages here yet. They appear when orders are placed, shipped, returned or paid out.</td></tr>}
            {data?.items.map((m) => (
              <tr key={m.id}>
                <td className="small">{dateTime(m.createdAt)}</td>
                <td className="small">{m.channel === "SMS" ? "Text" : humanise(m.channel)}</td>
                <td className="small">{m.to}</td>
                <td className="small" style={{ maxWidth: 420 }}>
                  <button className="link-btn" onClick={() => setOpen(open === m.id ? null : m.id)} style={{ textAlign: "left" }}>
                    {m.subject ?? m.body.slice(0, 70) + (m.body.length > 70 ? "…" : "")}
                  </button>
                  <div className="muted">{humanise(m.template)}</div>
                  {open === m.id && <pre style={{ whiteSpace: "pre-wrap", font: "inherit", background: "var(--card, #fff)", border: "1px solid var(--line)", borderRadius: 8, padding: 10, marginTop: 6 }}>{m.body}</pre>}
                  {m.lastError && <div className="warn">{m.lastError}</div>}
                </td>
                <td>{m.orderNumber ? <Link href={`/admin/orders/${m.orderNumber}`}>{m.orderNumber}</Link> : "—"}</td>
                <td>
                  <StatusTag status={m.status} />
                  {m.attempts > 1 && <div className="muted small">{m.attempts} tries</div>}
                  {m.status === "FAILED" && (
                    <button className="link-btn small" disabled={busy} onClick={() => run(async () => { await api().admin.retryMessage(m.id); return "Back in the queue."; })}>Try again</button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {data && <Pager page={page} total={data.total} limit={LIMIT} onPage={setPage} />}
    </>
  );
}
