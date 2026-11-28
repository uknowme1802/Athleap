/**
 * Minimal CSV reader for seller bulk uploads: a header row, quoted fields with commas, doubled
 * quotes and line breaks inside quotes, a leading byte-order mark and CRLF line endings.
 * Returns one object per data row, keyed by the lower-cased header.
 */
export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const src = text.replace(/^﻿/, "");

  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
    } else if (c === '"' && field === "") quoted = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      rows.push(row);
      row = [];
    } else field += c;
  }
  if (quoted) throw new Error("A quoted value is never closed");
  if (field !== "" || row.length) {
    row.push(field);
    rows.push(row);
  }

  const nonEmpty = rows.filter((r) => r.some((f) => f.trim() !== ""));
  if (nonEmpty.length === 0) return [];
  const header = nonEmpty[0].map((h) => h.trim().toLowerCase());
  return nonEmpty.slice(1).map((r) => Object.fromEntries(header.map((h, i) => [h, (r[i] ?? "").trim()])));
}

/**
 * One CSV line for a file someone will open in a spreadsheet or upload to a bank. Values that start
 * with = + - @ are prefixed with an apostrophe so a spreadsheet never runs them as a formula.
 */
export function csvRow(values: (string | number)[]): string {
  return values
    .map((v) => {
      let s = String(v);
      if (/^[=+\-@\t\r]/.test(s) && typeof v === "string") s = `'${s}`;
      return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    })
    .join(",");
}
