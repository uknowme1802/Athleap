"use client";

import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { CANCEL_DESCRIPTION_MAX, CANCEL_DESCRIPTION_MIN, cancelReasonsFor } from "@looma/shared";
import type { CancelReason } from "@looma/api-client";
import { errorText } from "@/lib/store";

/**
 * Asks why an order is being cancelled: a category, an issue within it, and a few words.
 * Used by customers (a short list of categories) and by staff (all of them).
 */
export default function CancelReasonDialog({
  open,
  title,
  intro,
  audience,
  confirmLabel,
  onSubmit,
  onClose,
}: {
  open: boolean;
  title: string;
  intro?: ReactNode;
  audience: "customer" | "staff";
  confirmLabel: string;
  onSubmit: (reason: CancelReason) => Promise<void>;
  onClose: () => void;
}) {
  const reasons = cancelReasonsFor(audience);
  const categories = Object.keys(reasons);
  const [category, setCategory] = useState<string>(categories[0]!);
  const [issue, setIssue] = useState<string>(reasons[categories[0]!]![0]!);
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // A fresh form every time it opens; Escape closes it.
  useEffect(() => {
    if (!open) return;
    setCategory(categories[0]!);
    setIssue(reasons[categories[0]!]![0]!);
    setDescription("");
    setError(null);
    setBusy(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = previous;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open) return null;

  const issues = reasons[category] ?? [];
  const tooShort = description.trim().length < CANCEL_DESCRIPTION_MIN;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (tooShort) return setError("Please tell us a little more.");
    setBusy(true);
    setError(null);
    try {
      await onSubmit({ category, issue, description: description.trim() });
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };

  // Rendered on the page body, outside the animated page wrapper, so it is placed against the screen and not the page.
  return createPortal(
    <div className="dialog-backdrop" onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <form className="dialog" role="dialog" aria-modal="true" aria-labelledby="cancel-title" onSubmit={submit}>
        <h3 id="cancel-title">{title}</h3>
        {intro && <p className="muted">{intro}</p>}
        <label className="dialog-field">
          {audience === "staff" ? "Reason category" : "Category"}
          <select
            autoFocus
            value={category}
            onChange={(e) => {
              const c = e.target.value;
              setCategory(c);
              setIssue(reasons[c]![0]!);
            }}
          >
            {categories.map((c) => <option key={c}>{c}</option>)}
          </select>
        </label>
        <label className="dialog-field">
          Issue
          <select value={issue} onChange={(e) => setIssue(e.target.value)}>
            {issues.map((i) => <option key={i}>{i}</option>)}
          </select>
        </label>
        <label className="dialog-field">
          Description
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={4}
            maxLength={CANCEL_DESCRIPTION_MAX}
            placeholder={audience === "staff" ? "Why is this order being cancelled? The customer will see this." : "Tell us why you want to cancel."}
            required
          />
          <span className="muted small">{description.trim().length}/{CANCEL_DESCRIPTION_MAX}</span>
        </label>
        {error && <div className="error">{error}</div>}
        <div className="dialog-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy}>Go back</button>
          <button className="btn btn-danger" disabled={busy || tooShort}>{busy ? "Please wait…" : confirmLabel}</button>
        </div>
      </form>
    </div>,
    document.body,
  );
}
