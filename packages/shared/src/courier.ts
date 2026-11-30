/** Courier shipments: how a shipment moves, and how an order's cash is split between its parcels. Pure, so it can be tested alone. */

export const SHIPMENT_STATUSES = [
  "BOOKED",
  "PICKED_UP",
  "IN_TRANSIT",
  "OUT_FOR_DELIVERY",
  "FAILED_ATTEMPT",
  "DELIVERED",
  "RETURNING",
  "RETURNED",
  "CANCELLED",
] as const;
export type ShipmentStatus = (typeof SHIPMENT_STATUSES)[number];

/** After this many failed attempts the courier sends the parcel back. */
export const MAX_DELIVERY_ATTEMPTS = 3;

const TERMINAL: ShipmentStatus[] = ["DELIVERED", "RETURNED", "CANCELLED"];
export const isFinalShipment = (s: ShipmentStatus) => TERMINAL.includes(s);

const ON_THE_ROAD: ShipmentStatus[] = ["BOOKED", "PICKED_UP", "IN_TRANSIT", "OUT_FOR_DELIVERY", "FAILED_ATTEMPT"];

/**
 * Whether a courier update may move a shipment from one status to another. Couriers skip steps and
 * repeat themselves, so any move forward is fine, but nothing moves out of a final status, and a
 * delivered parcel cannot start coming back. A failed attempt is followed by another try or the return trip.
 */
export function canMoveShipment(from: ShipmentStatus, to: ShipmentStatus): boolean {
  if (isFinalShipment(from) || from === to) return false;
  switch (to) {
    case "BOOKED":
      return false;
    case "PICKED_UP":
      return from === "BOOKED";
    case "IN_TRANSIT":
      return from === "BOOKED" || from === "PICKED_UP";
    case "OUT_FOR_DELIVERY":
      return ON_THE_ROAD.includes(from); // includes retrying after a failed attempt
    case "FAILED_ATTEMPT":
      return from === "OUT_FOR_DELIVERY";
    case "DELIVERED":
      return ON_THE_ROAD.includes(from);
    case "RETURNING":
      return ON_THE_ROAD.includes(from);
    case "RETURNED":
      return from === "RETURNING" || ON_THE_ROAD.includes(from); // couriers sometimes report only the final scan
    case "CANCELLED":
      return from === "BOOKED";
  }
}

/**
 * The cash each parcel's courier collects. The order total (goods plus delivery and cash on delivery
 * fees, less any discount) is shared out in proportion to the parcels' goods, and the last parcel
 * takes the rounding, so the amounts always add up to what the customer pays.
 */
export function allocateCod(totalFils: number, parcelSubtotals: number[]): number[] {
  const sum = parcelSubtotals.reduce((n, s) => n + s, 0);
  if (parcelSubtotals.length === 0) return [];
  if (sum <= 0) return parcelSubtotals.map((_, i) => (i === 0 ? totalFils : 0));
  let given = 0;
  return parcelSubtotals.map((s, i) => {
    if (i === parcelSubtotals.length - 1) return totalFils - given;
    const share = Math.round((totalFils * s) / sum);
    given += share;
    return share;
  });
}
