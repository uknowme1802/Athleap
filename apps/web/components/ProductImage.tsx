import { artFor, colorsFor } from "@/lib/art";
import ProductArt from "./ProductArt";

/** The product photo if there is one, otherwise artwork drawn from the category and colour. */
export default function ProductImage({
  images,
  category,
  colour,
  label,
  colors,
}: {
  images?: string[];
  category: string | null | undefined;
  colour?: string | null;
  label: string;
  /** Override the artwork colours (used for the alternate views on a product page). */
  colors?: [string, string];
}) {
  const photo = images?.[0];
  if (photo) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={photo} alt={label} loading="lazy" style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />;
  }
  return <ProductArt category={artFor(category)} colors={colors ?? colorsFor(colour)} label={label} />;
}
