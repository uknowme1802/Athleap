import type { ReactNode } from "react";
import { aed as aedText, aedExact as aedExactText, discountPct } from "@looma/api-client";

// Prices come from the API as integer fils. These helpers show them as dirhams, with the dirham sign.
// The `...Text` versions give plain "AED 250" strings for places that cannot show an image
// (confirm dialogs, aria labels, file exports).
export { aedText, aedExactText, discountPct };

/** The UAE dirham sign, drawn as an SVG so it shows on every device (fonts do not carry it yet). It takes the text colour and size. */
export function Dirham({ className }: { className?: string }) {
  return (
    <svg
      className={"dirham" + (className ? " " + className : "")}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="square"
      role="img"
      aria-label="AED"
    >
      <path d="M7 3v18M7 3h4.5a8.5 8.5 0 0 1 0 18H7" />
      <path d="M2.5 10h16M2.5 14h16" />
    </svg>
  );
}

const amount = (s: string) => s.replace(/^AED\s*/, "");

/** 24950 gives the dirham sign and "249.5". */
export function aed(fils: number): ReactNode {
  return <span className="aed"><Dirham />{amount(aedText(fils))}</span>;
}

/** Always two decimals, for statements and payments. */
export function aedExact(fils: number): ReactNode {
  return <span className="aed"><Dirham />{amount(aedExactText(fils))}</span>;
}

/** A fixed amount in dirhams, for copy such as "orders over 150". */
export function dirhams(n: number): ReactNode {
  return <span className="aed"><Dirham />{n.toLocaleString("en-AE")}</span>;
}
