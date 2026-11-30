"use client";

import { useEffect, useState } from "react";
import type { Order, OrderTracking } from "@looma/api-client";
import { api } from "@/lib/api";

const LABEL: Record<string, string> = {
  BOOKED: "Booked with the courier",
  PICKED_UP: "Picked up from the seller",
  IN_TRANSIT: "On its way",
  OUT_FOR_DELIVERY: "Out for delivery",
  FAILED_ATTEMPT: "Delivery attempt failed",
  DELIVERED: "Delivered",
  RETURNING: "Going back to the seller",
  RETURNED: "Returned to the seller",
};

const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** Where each shipped parcel is, from the courier's updates. Shows nothing until a parcel has shipped with a courier. */
export default function TrackingPanel({ order }: { order: Order }) {
  const [tracking, setTracking] = useState<OrderTracking | null>(null);
  const shippedAny = order.parcels.some((p) => ["SHIPPED", "DELIVERED"].includes(p.status));

  useEffect(() => {
    if (!shippedAny) return;
    let live = true;
    api().orders.tracking(order.number).then((t) => live && setTracking(t)).catch(() => undefined);
    return () => {
      live = false;
    };
  }, [order.number, shippedAny, order.status]);

  const withCourier = tracking?.parcels.filter((p) => p.shipment) ?? [];
  if (withCourier.length === 0) return null;
  return (
    <div className="panel">
      <h3>Tracking</h3>
      {withCourier.map((p) => {
        const s = p.shipment!;
        const last = s.events[s.events.length - 1];
        return (
          <div key={s.trackingNumber}>
            <div className="row-between small">
              <strong>{p.seller.isLooma ? "Athleap" : p.seller.name} · {s.courierName}</strong>
              <span className="muted">Tracking {s.trackingNumber}</span>
            </div>
            {last && s.status !== "DELIVERED" && s.etaDays && s.status === "BOOKED" && <p className="muted small">Expected in about {s.etaDays} day{s.etaDays === 1 ? "" : "s"} after pickup.</p>}
            <ol className="ticks" style={{ listStyle: "none", paddingLeft: 0, margin: "8px 0 14px" }}>
              {[...s.events].reverse().map((e, i) => (
                <li key={i} style={{ opacity: i === 0 ? 1 : 0.65 }}>
                  <strong>{LABEL[e.status] ?? e.status}</strong> <span className="muted">· {when(e.at)}{[e.location, e.note].filter(Boolean).length ? ` · ${[e.location, e.note].filter(Boolean).join(", ")}` : ""}</span>
                </li>
              ))}
            </ol>
          </div>
        );
      })}
    </div>
  );
}
