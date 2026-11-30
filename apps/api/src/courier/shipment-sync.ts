import { Prisma } from "@prisma/client";

/**
 * Called inside the transaction that marks a parcel delivered. If a courier was carrying it and has not
 * reported the delivery yet (staff marked it by hand), the shipment is closed too, so the cash the
 * courier owes shows up in the cash reconciliation.
 */
export async function closeShipmentOnDelivery(tx: Prisma.TransactionClient, subOrderId: string, now: Date): Promise<void> {
  const shipment = await tx.shipment.findUnique({ where: { subOrderId } });
  if (!shipment || ["DELIVERED", "RETURNED", "CANCELLED"].includes(shipment.status)) return;
  await tx.shipment.update({
    where: { id: shipment.id },
    data: { status: "DELIVERED", deliveredAt: now, codCollectedFils: shipment.codAmountFils },
  });
  await tx.shipmentEvent.create({
    data: { shipmentId: shipment.id, status: "DELIVERED", note: "Marked delivered by Athleap staff", occurredAt: now },
  });
}
