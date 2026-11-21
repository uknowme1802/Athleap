export const VAT_RATE = 0.05;
export const FREE_DELIVERY_THRESHOLD_AED = 150;

/** Prices are stored as integer fils (1 AED = 100 fils) to avoid float errors. */
export const toFils = (aed: number): number => Math.round(aed * 100);
export const toAed = (fils: number): number => fils / 100;

/** VAT portion of a VAT-inclusive price, in fils. */
export const vatIncluded = (grossFils: number): number =>
  Math.round(grossFils - grossFils / (1 + VAT_RATE));
export * from "./buybox";
export * from "./phone";
