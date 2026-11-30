import { Injectable, ServiceUnavailableException, UnauthorizedException } from "@nestjs/common";
import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import type { ShipmentStatus } from "@looma/shared";

export type Service = "STANDARD" | "EXPRESS";

export interface RateRequest {
  /** Where the parcel is collected. Unknown when the seller's address does not name an emirate. */
  fromEmirate: string | null;
  toEmirate: string;
  cod: boolean;
}

export interface Rate {
  service: Service;
  /** What the courier charges Athleap. */
  feeFils: number;
  etaDays: number;
}

export interface BookRequest extends RateRequest {
  service: Service;
  orderNumber: string;
  pickup: { name: string; address: string };
  dropoff: { name: string; phone: string; address: string };
  /** Cash to collect, 0 when already paid. */
  codFils: number;
}

export interface Booking {
  trackingNumber: string;
  feeFils: number;
  etaDays: number;
}

/** A status report from a courier, in the courier-neutral form the platform uses. */
export interface CourierEvent {
  trackingNumber: string;
  status: ShipmentStatus;
  /** The courier's own id for this update, so repeats are ignored. */
  externalId: string | null;
  note: string | null;
  location: string | null;
  occurredAt: Date;
}

/**
 * What the platform needs from a courier company. Each real courier (Aramex, Emirates Post, Quiqup...)
 * gets one implementation; until then FakeCourier lets everything be built and tested locally.
 */
export abstract class CourierAdapter {
  /** Stored on every shipment so it is clear who carries it. */
  abstract readonly key: string;
  abstract readonly name: string;
  /** True for the stand-in: staff get "simulate" buttons and the courier is refused in production. */
  abstract readonly isFake: boolean;
  abstract quote(req: RateRequest): Promise<Rate[]>;
  abstract book(req: BookRequest): Promise<Booking>;
  abstract cancel(trackingNumber: string): Promise<void>;
  /** Checks a webhook call really came from the courier and returns what it says. Throws if not. */
  abstract parseWebhook(headers: Record<string, string | string[] | undefined>, body: unknown): CourierEvent;
}

const EMIRATES = ["Abu Dhabi", "Dubai", "Sharjah", "Ajman", "Umm Al Quwain", "Ras Al Khaimah", "Fujairah"] as const;

/** Finds an emirate named in free text such as a seller's address. */
export function emirateIn(text: string | null | undefined): string | null {
  if (!text) return null;
  const t = text.toLowerCase();
  const alias: Record<string, string> = { "abu dhabi": "Abu Dhabi", "umm al quwain": "Umm Al Quwain", uaq: "Umm Al Quwain", "ras al khaimah": "Ras Al Khaimah", rak: "Ras Al Khaimah" };
  for (const [k, v] of Object.entries(alias)) if (new RegExp(`\\b${k}\\b`).test(t)) return v;
  return EMIRATES.find((e) => t.includes(e.toLowerCase())) ?? null;
}

const ZONE: Record<string, number> = { Dubai: 1, Sharjah: 1, Ajman: 1, "Abu Dhabi": 2, "Umm Al Quwain": 2, "Ras Al Khaimah": 2, Fujairah: 3 };

/**
 * A pretend courier ("Swift Express Demo"). Prices depend on how far apart the two emirates are, it
 * hands out tracking numbers, and its webhooks are signed with a shared secret. It never moves a
 * parcel by itself: staff press "simulate" on the shipment, which sends the same kind of update a real courier would.
 */
@Injectable()
export class FakeCourier extends CourierAdapter {
  readonly key = "swift-demo";
  readonly name = "Swift Express (demo)";
  readonly isFake = true;

  constructor(private readonly secret = process.env.COURIER_WEBHOOK_SECRET || "dev-courier-webhook-secret") {
    super();
  }

  async quote(req: RateRequest): Promise<Rate[]> {
    const gap = Math.abs((ZONE[req.fromEmirate ?? "Dubai"] ?? 1) - (ZONE[req.toEmirate] ?? 2));
    const base = 1_200 + gap * 300 + (req.cod ? 500 : 0);
    return [
      { service: "STANDARD", feeFils: base, etaDays: 1 + gap + 1 },
      { service: "EXPRESS", feeFils: base + 800, etaDays: 1 },
    ];
  }

  async book(req: BookRequest): Promise<Booking> {
    if (process.env.NODE_ENV === "production" && process.env.ALLOW_FAKE_COURIER !== "true") {
      throw new ServiceUnavailableException("No courier is connected. Parcels would get fake tracking numbers.");
    }
    const rate = (await this.quote(req)).find((r) => r.service === req.service)!;
    return { trackingNumber: `SWF${randomInt(1_000_000_000, 10_000_000_000)}`, feeFils: rate.feeFils, etaDays: rate.etaDays };
  }

  async cancel(): Promise<void> {
    // Nothing to cancel with a pretend courier.
  }

  /** The signature a real courier would compute over the fields of an update. */
  sign(e: { trackingNumber: string; status: string; externalId: string; occurredAt: string }): string {
    return createHmac("sha256", this.secret).update(`${e.trackingNumber}|${e.status}|${e.externalId}|${e.occurredAt}`).digest("hex");
  }

  parseWebhook(headers: Record<string, string | string[] | undefined>, body: unknown): CourierEvent {
    const b = (body ?? {}) as Record<string, unknown>;
    const str = (v: unknown) => (typeof v === "string" ? v : "");
    const given = String(headers["x-courier-signature"] ?? "");
    const expected = this.sign({ trackingNumber: str(b.trackingNumber), status: str(b.status), externalId: str(b.externalId), occurredAt: str(b.occurredAt) });
    const ok = given.length === expected.length && timingSafeEqual(Buffer.from(given), Buffer.from(expected));
    if (!ok) throw new UnauthorizedException("Bad courier signature");
    const status = str(b.status) as ShipmentStatus;
    const when = new Date(str(b.occurredAt));
    if (!str(b.trackingNumber) || !str(b.externalId) || Number.isNaN(when.getTime())) throw new UnauthorizedException("Malformed courier update");
    return {
      trackingNumber: str(b.trackingNumber),
      status,
      externalId: str(b.externalId),
      note: str(b.note) || null,
      location: str(b.location) || null,
      occurredAt: when,
    };
  }
}

/**
 * Picks the courier. Only the pretend one exists so far. In production it refuses to book parcels
 * (the rest of the site keeps working) unless ALLOW_FAKE_COURIER=true is set on purpose, for a staging
 * site. Connect a real courier before taking real orders.
 */
export function courierFor(): CourierAdapter {
  return new FakeCourier();
}
