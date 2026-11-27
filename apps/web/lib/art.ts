// Products without uploaded photos are drawn as simple coloured artwork. The colour comes from the
// colour name, so "Ocean Blue" is blue and anything unknown still gets a stable, pleasant pair.

export type ArtCategory = "shoes" | "jackets" | "tshirts" | "hoodies" | "pants" | "shorts" | "tracksuits";
export const ART_CATEGORIES: ArtCategory[] = ["shoes", "jackets", "tshirts", "hoodies", "pants", "shorts", "tracksuits"];

const NAMED: [RegExp, [string, string]][] = [
  [/black/i, ["#1d1d24", "#f4f4f4"]],
  [/white|cloud/i, ["#f1f1ee", "#c9c9c4"]],
  [/blue|navy|ocean/i, ["#2b5fd9", "#bcd2ff"]],
  [/red|ember/i, ["#d83a2c", "#ffd0c9"]],
  [/green|forest|olive/i, ["#2f6b4f", "#c8e6d4"]],
  [/sand|beige|tan|cream/i, ["#cdb38b", "#6b5638"]],
  [/volt|lime|yellow/i, ["#c6e83a", "#283010"]],
  [/purple|grape|violet/i, ["#6a3fc1", "#e1d4ff"]],
  [/grey|gray|slate|charcoal/i, ["#5d6470", "#dfe3e8"]],
  [/orange|sunset/i, ["#f07a24", "#2a1a0e"]],
  [/pink|rose/i, ["#d9588a", "#ffd9e8"]],
];

const FALLBACK: [string, string][] = [
  ["#1d1d24", "#f4f4f4"],
  ["#5d6470", "#dfe3e8"],
  ["#cdb38b", "#6b5638"],
  ["#2f6b4f", "#c8e6d4"],
];

export function colorsFor(colourName: string | null | undefined): [string, string] {
  const name = colourName ?? "";
  const hit = NAMED.find(([re]) => re.test(name));
  if (hit) return hit[1];
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return FALLBACK[h % FALLBACK.length];
}

/** The drawing to use for a category slug; unknown categories get a plain tee. */
export function artFor(slug: string | null | undefined): ArtCategory {
  return ART_CATEGORIES.includes(slug as ArtCategory) ? (slug as ArtCategory) : "tshirts";
}

/** A stable brand accent colour from its slug, for the brand badges. */
export function brandColor(slug: string): string {
  const palette = ["#111111", "#2b5fd9", "#d83a2c", "#2f6b4f", "#6a3fc1", "#f07a24", "#5d6470", "#8a7f66"];
  let h = 0;
  for (const c of slug) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return palette[h % palette.length];
}
