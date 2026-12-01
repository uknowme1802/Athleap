"use client";

import { useRef, useState } from "react";
import { api } from "@/lib/api";
import { errorText } from "@/lib/store";

const MAX_MB = 8;
const TYPES = ["image/jpeg", "image/png", "image/webp"];

/**
 * Picks pictures from the computer, uploads them, and keeps the list of their addresses in `value`.
 * The first picture is the main one. With `max` of 1 a new picture replaces the old one.
 */
export default function ImageUploader({
  value,
  onChange,
  max = 1,
  label = "Pictures",
  disabled = false,
}: {
  value: string[];
  onChange: (urls: string[]) => void;
  max?: number;
  label?: string;
  disabled?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function pick(files: FileList | null) {
    if (!files || files.length === 0) return;
    setError(null);
    const chosen = Array.from(files).slice(0, max === 1 ? 1 : max - value.length);
    for (const f of chosen) {
      if (!TYPES.includes(f.type)) return setError("Use a JPG, PNG or WebP picture.");
      if (f.size > MAX_MB * 1024 * 1024) return setError(`Each picture can be up to ${MAX_MB} MB.`);
    }
    setBusy(true);
    try {
      const uploaded: string[] = [];
      for (const f of chosen) uploaded.push((await api().uploads.image(f, f.name)).url);
      onChange(max === 1 ? uploaded.slice(0, 1) : [...value, ...uploaded]);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }

  const full = max > 1 && value.length >= max;
  return (
    <div className="uploader">
      <span className="uploader-label">{label}</span>
      <div className="uploader-grid">
        {value.map((url, i) => (
          <div key={url} className="uploader-item">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={url} alt="" />
            {i === 0 && max > 1 && <span className="tag uploader-main">Main</span>}
            <div className="uploader-actions">
              {i > 0 && <button type="button" className="link-btn" disabled={disabled || busy} onClick={() => onChange([url, ...value.filter((u) => u !== url)])}>Make main</button>}
              <button type="button" className="link-btn" disabled={disabled || busy} onClick={() => onChange(value.filter((u) => u !== url))}>Remove</button>
            </div>
          </div>
        ))}
        {!full && !(max === 1 && value.length === 1) && (
          <button type="button" className="uploader-add" disabled={disabled || busy} onClick={() => input.current?.click()}>
            {busy ? "Uploading…" : "+ Add picture"}
          </button>
        )}
      </div>
      {max === 1 && value.length === 1 && !busy && (
        <button type="button" className="link-btn" style={{ alignSelf: "flex-start" }} disabled={disabled} onClick={() => input.current?.click()}>Replace picture</button>
      )}
      <input ref={input} type="file" accept={TYPES.join(",")} multiple={max > 1} hidden onChange={(e) => void pick(e.target.files)} />
      <span className="muted small">JPG, PNG or WebP, up to {MAX_MB} MB. Pictures are resized and cleaned automatically.</span>
      {error && <div className="error">{error}</div>}
    </div>
  );
}
