"use client";

import { useCallback, useEffect, useState } from "react";
import { errorText } from "@/lib/store";

/** "PENDING_REVIEW" -> "Pending review" */
export const humanise = (s: string) => {
  const t = s.toLowerCase().replace(/_/g, " ");
  return t.charAt(0).toUpperCase() + t.slice(1);
};

export const dateTime = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

/** Loads data when the page opens or `deps` change, and again on `reload()`. */
export function useLoad<T>(load: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const run = useCallback(load, deps);

  useEffect(() => {
    let live = true;
    setError(null);
    run()
      .then((d) => live && setData(d))
      .catch((e) => live && setError(errorText(e)));
    return () => {
      live = false;
    };
  }, [run, tick]);

  return { data, error, reload: () => setTick((n) => n + 1) };
}

const GOOD = new Set(["APPROVED", "ACTIVE", "DELIVERED", "PAID"]);

export function StatusTag({ status }: { status: string }) {
  return <span className={"tag" + (GOOD.has(status) ? " tag-new" : "")}>{humanise(status)}</span>;
}

export function Pager({ page, total, limit, onPage }: { page: number; total: number; limit: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / limit));
  if (pages <= 1) return null;
  return (
    <div className="row-between" style={{ marginTop: 16 }}>
      <button className="btn btn-ghost" disabled={page <= 1} onClick={() => onPage(page - 1)}>← Previous</button>
      <span className="muted">Page {page} of {pages}</span>
      <button className="btn btn-ghost" disabled={page >= pages} onClick={() => onPage(page + 1)}>Next →</button>
    </div>
  );
}

export function Tabs<T extends string>({ value, options, onChange }: { value: T; options: { id: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="tabs" style={{ marginTop: 0 }}>
      {options.map((o) => (
        <button key={o.id} className={"tab" + (value === o.id ? " on" : "")} onClick={() => onChange(o.id)}>{o.label}</button>
      ))}
    </div>
  );
}
