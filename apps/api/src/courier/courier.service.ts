import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from "@nestjs/common";
import { Prisma, ShipmentStatus } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { allocateCod, canMoveShipment, MAX_DELIVERY_ATTEMPTS } from "@looma/shared";
import { NotificationsService } from "../notifications/notifications.service";
import { AdminOrdersService } from "../orders/admin-orders.service";
import { PrismaService } from "../prisma/prisma.service";
import { CourierAdapter, CourierEvent, emirateIn } from "./courier.adapter";
import { labelPdf } from "./label.pdf";
import { shipmentView } from "./shipment.view";

const page = {
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
};

export const bookBody = z.object({ service: z.enum(["STANDARD", "EXPRESS"]) });

export const simulateBody = z.object({
  status: z.enum(["PICKED_UP", "IN_TRANSIT", "OUT_FOR_DELIVERY", "FAILED_ATTEMPT", "DELIVERED", "RETURNING", "RETURNED"]),
});

export const shipmentsQuery = z.object({
  status: z.enum(["BOOKED", "PICKED_UP", "IN_TRANSIT", "OUT_FOR_DELIVERY", "FAILED_ATTEMPT", "DELIVERED", "RETURNING", "RETURNED", "CANCELLED"]).optional(),
  /** Parcels that need staff: a failed delivery or on the way back. */
  attention: z.enum(["1"]).optional(),
  /** Tracking number or order number. */
  q: z.string().trim().max(60).optional(),
  ...page,
});

export const remitBody = z.object({
  shipmentIds: z.array(z.string().min(1)).min(1).max(500),
  receivedFils: z.number().int().min(0).max(100_000_000),
  reference: z.string().trim().max(100).optional(),
  note: z.string().trim().max(300).optional(),
});

/** Stages that still have the cash with the courier (or the parcel with them). */
const ON_THE_ROAD: ShipmentStatus[] = ["BOOKED", "PICKED_UP", "IN_TRANSIT", "OUT_FOR_DELIVERY", "FAILED_ATTEMPT", "RETURNING"];
const NEEDS_ATTENTION: ShipmentStatus[] = ["FAILED_ATTEMPT", "RETURNING", "RETURNED"];

const SIM_LOCATION: Partial<Record<ShipmentStatus, string>> = {
  PICKED_UP: "Seller pickup",
  IN_TRANSIT: "Sorting hub",
  OUT_FOR_DELIVERY: "Delivery van",
  FAILED_ATTEMPT: "Customer address",
  DELIVERED: "Customer address",
  RETURNING: "Sorting hub",
  RETURNED: "Seller",
};
const SIM_NOTE: Partial<Record<ShipmentStatus, string>> = {
  FAILED_ATTEMPT: "Customer not available",
  RETURNING: "Returning to seller",
};

@Injectable()
export class CourierService {
  private readonly log = new Logger(CourierService.name);

  constructor(
    private readonly db: PrismaService,
    private readonly courier: CourierAdapter,
    private readonly adminOrders: AdminOrdersService,
    private readonly notifications: NotificationsService,
  ) {}

  get isFake() {
    return this.courier.isFake;
  }

  // ───────────────────────────── booking ─────────────────────────────

  private async parcelContext(number: string, parcelId: string) {
    const order = await this.db.order.findUnique({
      where: { number },
      include: {
        address: true,
        subOrders: { orderBy: { id: "asc" }, include: { seller: true, shipment: { select: { id: true } } } },
      },
    });
    if (!order) throw new NotFoundException("Order not found");
    const index = order.subOrders.findIndex((s) => s.id === parcelId);
    if (index < 0) throw new NotFoundException("That parcel is not part of this order");
    const parcel = order.subOrders[index]!;
    const cod = order.paymentMethod === "CASH_ON_DELIVERY";
    const codFils = cod ? allocateCod(order.totalFils, order.subOrders.map((s) => s.subtotalFils))[index]! : 0;
    return { order, parcel, cod, codFils };
  }

  /** What the courier would charge for this parcel, so staff can pick a service. */
  async quote(number: string, parcelId: string) {
    const { order, parcel, cod } = await this.parcelContext(number, parcelId);
    const rates = await this.courier.quote({ fromEmirate: emirateIn(parcel.seller.address), toEmirate: order.address.emirate, cod });
    return { courier: this.courier.name, rates };
  }

  /** Books the parcel with the courier and marks it shipped (which issues the tax invoice). The parcel must be packed. */
  async book(adminId: string, number: string, parcelId: string, service: "STANDARD" | "EXPRESS") {
    const { order, parcel, cod, codFils } = await this.parcelContext(number, parcelId);
    if (parcel.shipment) throw new ConflictException("This parcel is already booked with a courier");
    if (parcel.status !== "PACKED") throw new ConflictException("Pack the parcel before booking a courier");
    if (order.riskStatus === "REVIEW") throw new ConflictException("This order is held for a fraud check");

    const a = order.address;
    const booking = await this.courier.book({
      service,
      cod,
      codFils,
      orderNumber: order.number,
      fromEmirate: emirateIn(parcel.seller.address),
      toEmirate: a.emirate,
      pickup: { name: parcel.seller.businessName, address: parcel.seller.address ?? "Seller address on file" },
      dropoff: { name: a.fullName, phone: a.phone, address: [a.flat, a.building, a.area, a.emirate].filter(Boolean).join(", ") },
    });

    try {
      await this.db.shipment.create({
        data: {
          subOrderId: parcel.id,
          courier: this.courier.key,
          courierName: this.courier.name,
          service,
          trackingNumber: booking.trackingNumber,
          feeFils: booking.feeFils,
          codAmountFils: codFils,
          etaDays: booking.etaDays,
          events: { create: { status: "BOOKED", note: `Booked (${service.toLowerCase()})`, occurredAt: new Date() } },
        },
      });
      await this.adminOrders.setParcelStatus(adminId, number, parcelId, { status: "SHIPPED", carrier: this.courier.name, trackingNumber: booking.trackingNumber });
    } catch (e) {
      // Do not leave a booking nobody knows about.
      await this.db.shipment.deleteMany({ where: { subOrderId: parcel.id, status: "BOOKED" } }).catch(() => undefined);
      await this.courier.cancel(booking.trackingNumber).catch(() => undefined);
      throw e;
    }
    return this.adminOrders.get(number);
  }

  // ───────────────────────────── courier updates ─────────────────────────────

  /**
   * Takes one status update from the courier (a webhook, or a staff simulation). Safe to receive twice;
   * updates that would move the shipment backwards are ignored.
   */
  async applyEvent(ev: CourierEvent): Promise<{ applied: boolean; status: ShipmentStatus }> {
    const found = await this.db.shipment.findUnique({
      where: { trackingNumber: ev.trackingNumber },
      select: { id: true, subOrder: { select: { id: true, order: { select: { id: true, number: true, userId: true } }, seller: { select: { businessName: true } } } } },
    });
    if (!found) throw new NotFoundException("Unknown tracking number");
    const { subOrder } = found;

    const result = await this.db.$transaction(async (tx) => {
      if (ev.externalId && (await tx.shipmentEvent.findUnique({ where: { shipmentId_externalId: { shipmentId: found.id, externalId: ev.externalId } } }))) {
        const same = await tx.shipment.findUniqueOrThrow({ where: { id: found.id }, select: { status: true } });
        return { applied: false, status: same.status };
      }
      const current = await tx.shipment.findUniqueOrThrow({ where: { id: found.id } });
      // Late or repeated reports that would move the parcel backwards are ignored, so the timeline stays true.
      if (!canMoveShipment(current.status, ev.status)) return { applied: false, status: current.status };

      const attempts = current.attempts + (ev.status === "FAILED_ATTEMPT" ? 1 : 0);
      const moved = await tx.shipment.updateMany({
        where: { id: current.id, status: current.status },
        data: {
          status: ev.status,
          attempts,
          ...(ev.status === "DELIVERED" ? { deliveredAt: ev.occurredAt, codCollectedFils: current.codAmountFils } : {}),
        },
      });
      if (moved.count === 0) return { applied: false, status: current.status };
      await tx.shipmentEvent.create({
        data: { shipmentId: found.id, status: ev.status, note: ev.note, location: ev.location, externalId: ev.externalId, occurredAt: ev.occurredAt },
      });

      const seller = subOrder.seller.businessName;
      const who = subOrder.order;
      if (ev.status === "OUT_FOR_DELIVERY") {
        await this.notifications.toUser(tx, who.userId, { name: "ORDER_OUT_FOR_DELIVERY", orderNumber: who.number, seller, cashFils: current.codAmountFils || null }, `ofd:${current.id}:${attempts}`);
      }
      if (ev.status === "FAILED_ATTEMPT") {
        await this.notifications.toUser(tx, who.userId, { name: "DELIVERY_FAILED", orderNumber: who.number, seller, attempt: attempts, willRetry: attempts < MAX_DELIVERY_ATTEMPTS }, `failed:${current.id}:${attempts}`);
      }
      return { applied: true, status: ev.status };
    });

    // The parcel moves to delivered in its own step. If it was already marked by hand, that is fine.
    if (result.applied && ev.status === "DELIVERED") {
      try {
        await this.adminOrders.setParcelStatus(null, subOrder.order.number, subOrder.id, { status: "DELIVERED" });
      } catch (e) {
        if (!(e instanceof ConflictException)) throw e;
        this.log.warn(`Parcel ${subOrder.id} could not be marked delivered after the courier's report: ${e.message}`);
      }
    }
    return result;
  }

  /** Staff-only stand-in for the courier driving the parcel: sends the update a real courier would. */
  async simulate(shipmentId: string, status: ShipmentStatus) {
    if (!this.courier.isFake) throw new ForbiddenException("Only the demo courier can be simulated");
    const s = await this.db.shipment.findUnique({ where: { id: shipmentId }, select: { trackingNumber: true } });
    if (!s) throw new NotFoundException("Shipment not found");
    const out = await this.applyEvent({
      trackingNumber: s.trackingNumber,
      status,
      externalId: `sim-${randomUUID()}`,
      note: SIM_NOTE[status] ?? null,
      location: SIM_LOCATION[status] ?? null,
      occurredAt: new Date(),
    });
    if (!out.applied) throw new ConflictException(`The shipment is ${out.status.toLowerCase().replace(/_/g, " ")} and cannot move to ${status.toLowerCase().replace(/_/g, " ")}`);
    return this.get(shipmentId);
  }

  // ───────────────────────────── reading ─────────────────────────────

  async list(q: z.infer<typeof shipmentsQuery>) {
    const where: Prisma.ShipmentWhereInput = {};
    if (q.status) where.status = q.status;
    else if (q.attention) where.status = { in: NEEDS_ATTENTION };
    if (q.q) {
      where.OR = [
        { trackingNumber: { contains: q.q, mode: "insensitive" } },
        { subOrder: { order: { number: { contains: q.q, mode: "insensitive" } } } },
      ];
    }
    const [total, rows] = await Promise.all([
      this.db.shipment.count({ where }),
      this.db.shipment.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (q.page - 1) * q.limit,
        take: q.limit,
        include: { subOrder: { select: { seller: { select: { businessName: true } }, order: { select: { number: true, address: { select: { fullName: true, emirate: true } } } } } } },
      }),
    ]);
    return {
      total,
      page: q.page,
      limit: q.limit,
      items: rows.map((s) => ({
        id: s.id,
        trackingNumber: s.trackingNumber,
        courierName: s.courierName,
        service: s.service,
        status: s.status,
        attempts: s.attempts,
        codAmountFils: s.codAmountFils,
        feeFils: s.feeFils,
        createdAt: s.createdAt,
        orderNumber: s.subOrder.order.number,
        seller: s.subOrder.seller.businessName,
        customer: { name: s.subOrder.order.address.fullName, emirate: s.subOrder.order.address.emirate },
      })),
    };
  }

  async get(id: string) {
    const s = await this.db.shipment.findUnique({
      where: { id },
      include: {
        events: { orderBy: [{ occurredAt: "asc" }, { createdAt: "asc" }] },
        subOrder: { include: { seller: { select: { businessName: true } }, order: { select: { number: true, address: true } } } },
      },
    });
    if (!s) throw new NotFoundException("Shipment not found");
    return { ...shipmentView(s), orderNumber: s.subOrder.order.number, parcelId: s.subOrderId, seller: s.subOrder.seller.businessName, canSimulate: this.courier.isFake };
  }

  /** The printable shipping label. */
  async label(id: string): Promise<{ filename: string; data: Buffer }> {
    const s = await this.db.shipment.findUnique({
      where: { id },
      include: { subOrder: { include: { seller: true, items: { select: { quantity: true } }, order: { select: { number: true, address: true } } } } },
    });
    if (!s) throw new NotFoundException("Shipment not found");
    const a = s.subOrder.order.address;
    const data = await labelPdf({
      trackingNumber: s.trackingNumber,
      courierName: s.courierName,
      service: s.service,
      orderNumber: s.subOrder.order.number,
      from: { name: s.subOrder.seller.businessName, address: s.subOrder.seller.address ?? "" },
      to: { name: a.fullName, phone: a.phone, address: [a.flat, a.building, a.area, a.emirate].filter(Boolean).join(", ") },
      pieces: s.subOrder.items.reduce((n, i) => n + i.quantity, 0),
      codFils: s.codAmountFils,
    });
    return { filename: `label-${s.trackingNumber}.pdf`, data };
  }

  /** What the customer sees: each parcel with its courier updates. */
  async trackingFor(userId: string, number: string) {
    const order = await this.db.order.findFirst({
      where: { number, userId },
      select: {
        subOrders: {
          orderBy: { id: "asc" },
          select: {
            status: true,
            seller: { select: { slug: true, businessName: true, isLooma: true } },
            shipment: { include: { events: { orderBy: [{ occurredAt: "asc" }, { createdAt: "asc" }] } } },
          },
        },
      },
    });
    if (!order) throw new NotFoundException("Order not found");
    return {
      parcels: order.subOrders.map((p) => ({
        seller: { slug: p.seller.slug, name: p.seller.businessName, isLooma: p.seller.isLooma },
        status: p.status,
        shipment: p.shipment
          ? {
              courierName: p.shipment.courierName,
              trackingNumber: p.shipment.trackingNumber,
              status: p.shipment.status,
              etaDays: p.shipment.etaDays,
              events: p.shipment.events.map((e) => ({ status: e.status, note: e.note, location: e.location, at: e.occurredAt })),
            }
          : null,
      })),
    };
  }

  // ───────────────────────────── cash on delivery reconciliation ─────────────────────────────

  /** Per courier: cash it has collected but not handed over, and cash still out on the road. */
  async codOverview() {
    const rows = await this.db.shipment.findMany({
      where: { codAmountFils: { gt: 0 }, OR: [{ status: "DELIVERED", remittanceId: null }, { status: { in: ON_THE_ROAD } }] },
      orderBy: [{ deliveredAt: "asc" }, { id: "asc" }],
      include: { subOrder: { select: { order: { select: { number: true } } } } },
    });
    const byCourier = new Map<string, { courier: string; courierName: string; awaitingFils: number; onRoadFils: number; awaiting: unknown[]; onRoadCount: number }>();
    for (const s of rows) {
      const g = byCourier.get(s.courier) ?? { courier: s.courier, courierName: s.courierName, awaitingFils: 0, onRoadFils: 0, awaiting: [], onRoadCount: 0 };
      if (s.status === "DELIVERED") {
        const collected = s.codCollectedFils ?? s.codAmountFils;
        g.awaitingFils += collected;
        g.awaiting.push({ id: s.id, trackingNumber: s.trackingNumber, orderNumber: s.subOrder.order.number, collectedFils: collected, deliveredAt: s.deliveredAt });
      } else {
        g.onRoadFils += s.codAmountFils;
        g.onRoadCount++;
      }
      byCourier.set(s.courier, g);
    }
    return { couriers: [...byCourier.values()] };
  }

  /** Records that a courier handed over cash for a batch of delivered parcels, and how that compares with what it collected. */
  async remit(adminId: string, input: z.infer<typeof remitBody>) {
    const ids = [...new Set(input.shipmentIds)];
    const result = await this.db.$transaction(async (tx) => {
      const shipments = await tx.shipment.findMany({ where: { id: { in: ids } } });
      if (shipments.length !== ids.length) throw new NotFoundException("One of those shipments does not exist");
      if (new Set(shipments.map((s) => s.courier)).size !== 1) throw new BadRequestException("Record one courier at a time");
      if (shipments.some((s) => s.status !== "DELIVERED" || s.codAmountFils === 0)) throw new ConflictException("Only delivered cash on delivery parcels can be included");
      if (shipments.some((s) => s.remittanceId)) throw new ConflictException("One of those parcels is already in a cash handover");

      const expected = shipments.reduce((n, s) => n + (s.codCollectedFils ?? s.codAmountFils), 0);
      const difference = input.receivedFils - expected;
      if (difference !== 0 && !input.note) throw new BadRequestException("The amount received does not match what was collected. Add a note to explain the difference.");

      const row = await tx.codRemittance.create({
        data: {
          courier: shipments[0]!.courier,
          courierName: shipments[0]!.courierName,
          expectedFils: expected,
          receivedFils: input.receivedFils,
          differenceFils: difference,
          reference: input.reference || null,
          note: input.note || null,
          createdById: adminId,
        },
      });
      // The condition makes sure two staff members cannot claim the same parcel.
      const claimed = await tx.shipment.updateMany({ where: { id: { in: ids }, remittanceId: null }, data: { remittanceId: row.id } });
      if (claimed.count !== ids.length) throw new ConflictException("Someone else just recorded one of those parcels. Please reload.");
      await tx.auditLog.create({
        data: { actorId: adminId, action: "courier.cash_received", entityType: "CodRemittance", entityId: row.id, after: { courier: row.courier, expectedFils: expected, receivedFils: input.receivedFils, differenceFils: difference, parcels: ids.length } },
      });
      return { row, count: ids.length };
    });
    return remittanceView(result.row, result.count);
  }

  async remittances(q: { page: number; limit: number }) {
    const [total, rows] = await Promise.all([
      this.db.codRemittance.count(),
      this.db.codRemittance.findMany({ orderBy: [{ createdAt: "desc" }, { id: "desc" }], skip: (q.page - 1) * q.limit, take: q.limit, include: { _count: { select: { shipments: true } } } }),
    ]);
    return { total, page: q.page, limit: q.limit, items: rows.map((r) => remittanceView(r, r._count.shipments)) };
  }
}

type RemittanceRow = { id: string; courierName: string; expectedFils: number; receivedFils: number; differenceFils: number; reference: string | null; note: string | null; createdAt: Date };
function remittanceView(r: RemittanceRow, parcels: number) {
  return { id: r.id, courierName: r.courierName, parcels, expectedFils: r.expectedFils, receivedFils: r.receivedFils, differenceFils: r.differenceFils, reference: r.reference, note: r.note, createdAt: r.createdAt };
}
