// Placeholder product imagery drawn as SVG so the demo needs no photos.
// Swap for real product photos (seller uploads) when going live.

import type { CategoryId } from "@/lib/data";

const shapes: Record<CategoryId, (a: string, b: string) => React.ReactNode> = {
  shoes: (a, b) => (
    <g>
      <path d="M40 128c0-10 6-18 16-20l38-8c10-2 18-10 24-20l6-10c4-6 12-8 18-4l10 8c10 8 22 12 34 12h14c12 0 22 10 22 22v8c0 8-6 14-14 14H54c-8 0-14-2-14-2z" fill={a} />
      <path d="M40 128h184c0 8-6 14-14 14H54c-8 0-14-6-14-14z" fill={b} />
      <path d="M104 88l14 10M114 80l14 10M124 72l14 10" stroke={b} strokeWidth="5" strokeLinecap="round" />
      <path d="M150 104c14 4 30 6 46 4" stroke={b} strokeWidth="6" strokeLinecap="round" fill="none" opacity=".8" />
    </g>
  ),
  jackets: (a, b) => (
    <g>
      <path d="M96 40l-34 18-22 74 22 6 12-40v86h112v-86l12 40 22-6-22-74-34-18c-4 14-18 22-34 22s-30-8-34-22z" fill={a} />
      <path d="M130 62v122" stroke={b} strokeWidth="5" />
      <path d="M96 40c4 14 18 22 34 22s30-8 34-22l-10-4c-4 10-14 16-24 16s-20-6-24-16z" fill={b} />
      <rect x="92" y="130" width="22" height="6" rx="3" fill={b} />
      <rect x="146" y="130" width="22" height="6" rx="3" fill={b} />
    </g>
  ),
  tshirts: (a, b) => (
    <g>
      <path d="M98 42l-46 22 14 34 18-8v98h92v-98l18 8 14-34-46-22c-4 12-16 20-32 20s-28-8-32-20z" fill={a} />
      <path d="M98 42c4 12 16 20 32 20s28-8 32-20" stroke={b} strokeWidth="6" fill="none" />
      <circle cx="130" cy="110" r="14" fill={b} opacity=".85" />
    </g>
  ),
  hoodies: (a, b) => (
    <g>
      <path d="M100 52c0-18 14-30 30-30s30 12 30 30l34 16 20 70-22 6-12-36v88H80v-88l-12 36-22-6 20-70z" fill={a} />
      <path d="M108 54c0-12 10-22 22-22s22 10 22 22c0 10-10 16-22 16s-22-6-22-16z" fill={b} opacity=".55" />
      <path d="M100 150h60v24c0 4-4 8-8 8h-44c-4 0-8-4-8-8z" fill={b} opacity=".5" />
      <path d="M122 70v24M138 70v24" stroke={b} strokeWidth="3" strokeLinecap="round" />
    </g>
  ),
  pants: (a, b) => (
    <g>
      <path d="M90 36h80l14 160h-34l-20-112-20 112H76z" fill={a} />
      <rect x="90" y="36" width="80" height="12" fill={b} />
      <path d="M78 186h32M150 186h32" stroke={b} strokeWidth="8" />
      <path d="M100 40l-4 40M160 40l4 40" stroke={b} strokeWidth="3" opacity=".7" />
    </g>
  ),
  shorts: (a, b) => (
    <g>
      <path d="M80 64h100l14 94h-50l-14-42-14 42H66z" fill={a} />
      <rect x="80" y="64" width="100" height="14" fill={b} />
      <path d="M72 140l-4 18h44M188 140l4 18h-44" stroke={b} strokeWidth="5" fill="none" />
    </g>
  ),
  tracksuits: (a, b) => (
    <g>
      <path d="M86 26l-24 12-14 50 16 4 8-26v58h58V66l8 26 16-4-14-50-24-12c-3 9-12 14-22 14s-19-5-22-14z" fill={a} />
      <path d="M108 40v84" stroke={b} strokeWidth="4" />
      <path d="M150 104h56l10 100h-24l-14-70-14 70h-24z" fill={a} />
      <rect x="150" y="104" width="56" height="9" fill={b} />
      <path d="M62 40l-14 48M154 40l14 48" stroke={b} strokeWidth="4" />
    </g>
  ),
};

export default function ProductArt({
  category,
  colors,
  label,
  className,
}: {
  category: CategoryId;
  colors: [string, string];
  label?: string;
  className?: string;
}) {
  const [a, b] = colors;
  const light = isLight(a);
  return (
    <svg viewBox="0 0 260 230" className={className} role="img" aria-label={label ?? category}>
      <rect width="260" height="230" fill={light ? "#e6dfcf" : "#f1ead9"} />
      <ellipse cx="130" cy="206" rx="92" ry="10" fill="#000" opacity=".07" />
      {shapes[category](a, b)}
    </svg>
  );
}

function isLight(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, bl = n & 255;
  return 0.299 * r + 0.587 * g + 0.114 * bl > 200;
}
