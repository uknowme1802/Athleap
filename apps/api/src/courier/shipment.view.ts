import type { ShipmentStatus } from "@prisma/client";

/** A shipment as the API shows it. */
export function shipmentView(s: {
  id: string; courierName: string; service: string; trackingNumber: string; status: ShipmentStatus; feeFils: number; codAmountFils: number;
  codCollectedFils: number | null; attempts: number; etaDays: number | null; deliveredAt: Date | null; remittanceId: string | null;
  events: { status: ShipmentStatus; note: string | null; location: string | null; occurredAt: Date }[];
}) {
  return {
    id: s.id,
    courierName: s.courierName,
    service: s.service,
    trackingNumber: s.trackingNumber,
    status: s.status,
    feeFils: s.feeFils,
    codAmountFils: s.codAmountFils,
    codCollectedFils: s.codCollectedFils,
    attempts: s.attempts,
    etaDays: s.etaDays,
    deliveredAt: s.deliveredAt,
    cashHandedOver: s.remittanceId !== null,
    events: s.events.map((e) => ({ status: e.status, note: e.note, location: e.location, at: e.occurredAt })),
  };
}
