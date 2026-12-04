"use client";

import { useState } from "react";
import type { BannerInput, BannerPlacement } from "@looma/api-client";
import { useConfirm } from "@/components/ConfirmDialog";
import ImageUploader from "@/components/ImageUploader";
import { api } from "@/lib/api";
import { errorText } from "@/lib/store";
import { dateTime, useLoad } from "../ui";
import { SkeletonRows } from "@/components/Skeleton";

const EMPTY = { title: "", subtitle: "", imageUrl: "", linkUrl: "", linkLabel: "", placement: "HERO" as BannerPlacement, sortOrder: "0", startsAt: "", endsAt: "" };
const iso = (v: string) => (v ? new Date(v).toISOString() : null);

function isLive(b: { isActive: boolean; startsAt: string | null; endsAt: string | null }) {
  const now = Date.now();
  return b.isActive && (!b.startsAt || new Date(b.startsAt).getTime() <= now) && (!b.endsAt || new Date(b.endsAt).getTime() > now);
}

export default function AdminBannersPage() {
  const ask = useConfirm();
  const { data, error, reload } = useLoad(() => api().admin.banners(), []);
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
    const input: BannerInput = {
      title: form.title,
      subtitle: form.subtitle.trim() || null,
      imageUrl: form.imageUrl.trim() || null,
      linkUrl: form.linkUrl.trim() || null,
      linkLabel: form.linkLabel.trim() || null,
      placement: form.placement,
      sortOrder: Number(form.sortOrder) || 0,
      startsAt: iso(form.startsAt),
      endsAt: iso(form.endsAt),
    };
    void run(async () => {
      await api().admin.createBanner(input);
      setForm(EMPTY);
    });
  }

  return (
    <>
      <h2>Banners</h2>
      <p className="muted small">The big banner slot sits at the top of the home page (the lowest order number shows first). The thin announcement bar sits above the header.</p>
      <form className="panel" onSubmit={create}>
        <h3 style={{ margin: 0 }}>New banner</h3>
        <div className="form-grid">
          <label>Where
            <select value={form.placement} onChange={set("placement")}>
              <option value="HERO">Big banner on the home page</option>
              <option value="STRIP">Thin announcement bar</option>
            </select>
          </label>
          <label>Order (lowest first)<input type="number" min="0" max="1000" value={form.sortOrder} onChange={set("sortOrder")} /></label>
          <label className="span2">Title<input value={form.title} onChange={set("title")} required maxLength={120} /></label>
          {form.placement === "HERO" && <label className="span2">Short text (optional)<input value={form.subtitle} onChange={set("subtitle")} maxLength={240} /></label>}
          {form.placement === "HERO" && (
            <div className="span2">
              <ImageUploader value={form.imageUrl ? [form.imageUrl] : []} onChange={(urls) => setForm({ ...form, imageUrl: urls[0] ?? "" })} max={1} label="Picture (optional)" disabled={busy} />
            </div>
          )}
          <label>Link (optional, like /shop?sale=1)<input value={form.linkUrl} onChange={set("linkUrl")} maxLength={500} /></label>
          <label>Link text (optional)<input value={form.linkLabel} onChange={set("linkLabel")} maxLength={40} /></label>
          <label>Shows from (optional)<input type="datetime-local" value={form.startsAt} onChange={set("startsAt")} /></label>
          <label>Shows until (optional)<input type="datetime-local" value={form.endsAt} onChange={set("endsAt")} /></label>
        </div>
        {msg && <div className="error">{msg}</div>}
        <div><button className="btn btn-primary" disabled={busy}>Add banner</button></div>
      </form>

      {error && <div className="error">{error}</div>}
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>Banner</th><th>Where</th><th>Order</th><th>Shows</th><th>Status</th><th /></tr></thead>
          <tbody>
            {!data && !error && <SkeletonRows cols={6} />}
            {data?.length === 0 && <tr><td colSpan={6} className="muted">No banners yet. The home page shows its default banner.</td></tr>}
            {data?.map((b) => (
              <tr key={b.id}>
                <td>{b.imageUrl && /* eslint-disable-next-line @next/next/no-img-element */ <img src={b.imageUrl} alt="" className="banner-thumb" />}<strong>{b.title}</strong>{b.subtitle && <div className="muted small">{b.subtitle}</div>}{b.linkUrl && <div className="muted small">{b.linkLabel ? `${b.linkLabel} → ` : ""}{b.linkUrl}</div>}</td>
                <td className="small">{b.placement === "HERO" ? "Big banner" : "Announcement bar"}</td>
                <td className="small">{b.sortOrder}</td>
                <td className="small">{b.startsAt ? dateTime(b.startsAt) : "Now"} to {b.endsAt ? dateTime(b.endsAt) : "no end"}</td>
                <td><span className={"tag" + (isLive(b) ? " tag-new" : "")}>{!b.isActive ? "Off" : isLive(b) ? "Live" : b.startsAt && new Date(b.startsAt).getTime() > Date.now() ? "Scheduled" : "Ended"}</span></td>
                <td className="small">
                  <button className="link-btn" disabled={busy} onClick={() => run(() => api().admin.updateBanner(b.id, { isActive: !b.isActive }))}>{b.isActive ? "Switch off" : "Switch on"}</button>{" "}
                  <button
                    className="link-btn"
                    disabled={busy}
                    onClick={async () => {
                      if (await ask({ title: "Delete this banner?", message: b.title, confirmLabel: "Delete", danger: true })) void run(() => api().admin.deleteBanner(b.id));
                    }}
                  >
                    Delete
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
