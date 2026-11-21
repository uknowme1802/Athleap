/**
 * Normalises a UAE mobile number to E.164 (+9715XXXXXXXX), or returns null if it is not one.
 * Accepts: 0501234567, 501234567, 971501234567, +971 50 123 4567, 00971501234567.
 * UAE mobile prefixes: 50, 52, 54, 55, 56, 58.
 */
export function normalizeUaeMobile(input: string): string | null {
  let s = input.replace(/[\s\-().]/g, "");
  if (s.startsWith("+")) s = s.slice(1);
  if (s.startsWith("00")) s = s.slice(2);
  if (s.startsWith("971")) s = s.slice(3);
  else if (s.startsWith("0")) s = s.slice(1);
  return /^5[024568]\d{7}$/.test(s) ? `+971${s}` : null;
}
