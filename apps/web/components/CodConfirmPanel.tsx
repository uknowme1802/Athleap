"use client";

import { useState } from "react";
import type { Order } from "@looma/api-client";
import { api } from "@/lib/api";
import { errorText } from "@/lib/store";

/** A cash on delivery order waits here until the customer types the 6-digit code from the text message. */
export default function CodConfirmPanel({ order, onChanged }: { order: Order; onChanged: (o: Order) => void }) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  if (done && order.codConfirmation === "CONFIRMED") {
    return <div className="notice" style={{ marginBottom: 16 }}><strong>Thank you, your order is confirmed.</strong> We will start preparing it now.</div>;
  }
  if (order.codConfirmation !== "PENDING" || order.status !== "PLACED") return null;

  async function confirm(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setInfo(null);
    try {
      const updated = await api().orders.confirmCod(order.number, code);
      setDone(true);
      onChanged(updated);
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  }

  async function resend() {
    setBusy(true);
    setError(null);
    setInfo(null);
    try {
      await api().orders.resendCodCode(order.number);
      setInfo("We sent you a new code by text message.");
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="panel warm-panel" onSubmit={confirm} style={{ marginBottom: 16 }}>
      <h3>Confirm your order</h3>
      <p className="muted" style={{ margin: 0 }}>
        We sent a 6-digit code by text message to the number on your account. Enter it to confirm this cash on delivery order. We will not prepare it until you do.
      </p>
      <div className="code-row">
        <input
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
          inputMode="numeric"
          autoComplete="one-time-code"
          placeholder="123456"
          aria-label="Confirmation code"
          maxLength={6}
        />
        <button className="btn btn-primary" disabled={busy || code.length !== 6}>Confirm order</button>
      </div>
      {error && <div className="error">{error}</div>}
      {info && <div className="notice">{info}</div>}
      <div>
        <button type="button" className="link-btn" onClick={resend} disabled={busy}>Send the code again</button>
      </div>
    </form>
  );
}
