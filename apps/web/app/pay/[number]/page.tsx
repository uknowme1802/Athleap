"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { use, useCallback, useEffect, useRef, useState } from "react";
import { cardBrand, cardNotExpired, luhnValid } from "@looma/shared";
import { ApiError, type PaymentSession } from "@looma/api-client";
import { api } from "@/lib/api";
import { aed } from "@/lib/format";
import { errorText, useStore } from "@/lib/store";
import RequireSignIn from "@/components/RequireSignIn";
import { ListSkeleton } from "@/components/Skeleton";

export default function PayPage({ params }: { params: Promise<{ number: string }> }) {
  const { number } = use(params);
  return (
    <RequireSignIn message="Sign in to pay for your order.">
      <Pay number={number} />
    </RequireSignIn>
  );
}

function useCountdown(until: string | null) {
  const [left, setLeft] = useState<number | null>(null);
  useEffect(() => {
    if (!until) return setLeft(null);
    const tick = () => setLeft(Math.max(0, Math.round((new Date(until).getTime() - Date.now()) / 1000)));
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [until]);
  return left;
}

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

function Pay({ number }: { number: string }) {
  const router = useRouter();
  const { reloadCart } = useStore();
  const [session, setSession] = useState<PaymentSession | null>(null);
  const [missing, setMissing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const done = useRef(false);

  // When the payment lands, empty the cart view and show the order.
  const finish = useCallback(() => {
    if (done.current) return;
    done.current = true;
    void reloadCart().catch(() => undefined);
    router.replace(`/order/${number}`);
  }, [number, reloadCart, router]);

  const apply = useCallback((s: PaymentSession) => {
    setSession(s);
    if (s.status === "PAID") finish();
  }, [finish]);

  useEffect(() => {
    let live = true;
    api()
      .orders.payment(number)
      .then((s) => live && apply(s))
      .catch((e) => {
        if (!live) return;
        if (e instanceof ApiError && (e.status === 404 || e.status === 400)) setMissing(true);
        else setError(errorText(e));
      });
    return () => {
      live = false;
    };
  }, [number, apply]);

  // A UPI payment is made in another app, so keep asking until it is done.
  const waiting = session?.status === "PENDING" && session.method === "UPI";
  useEffect(() => {
    if (!waiting) return;
    const id = setInterval(() => {
      api().orders.payment(number).then(apply).catch(() => undefined);
    }, 3000);
    return () => clearInterval(id);
  }, [waiting, number, apply]);

  const left = useCountdown(session?.status === "PENDING" ? session.expiresAt : null);
  const timedOut = session?.status === "EXPIRED" || (session?.status === "PENDING" && left === 0);

  if (missing)
    return (
      <div className="container section empty">
        <h1>Nothing to pay for here</h1>
        <p className="muted">This order was not found, or it is not paid online.</p>
        <Link href="/orders" className="btn btn-primary">My orders</Link>
      </div>
    );
  if (!session) return error ? <div className="container section"><div className="error">{error}</div></div> : <ListSkeleton />;

  if (session.status === "PAID") return <div className="container section">Payment received. Taking you to your order…</div>;

  if (timedOut)
    return (
      <div className="container section empty">
        <h1>This payment window has ended</h1>
        <p className="muted">We held your items for 15 minutes and let them go. You have not been charged. Your cart is still there.</p>
        <Link href="/cart" className="btn btn-primary">Back to my cart</Link>
      </div>
    );

  return (
    <div className="container section narrow">
      <h1>Pay for your order</h1>
      <p className="muted">
        Order {session.orderNumber} · {aed(session.amountFils)}
        {left !== null && <> · we are holding your items for <strong>{clock(left)}</strong></>}
      </p>
      {session.sandbox && (
        <div className="notice" style={{ marginBottom: 16 }}>
          Test mode: no real money moves. {session.method === "CARD" ? "Use card 4242 4242 4242 4242 with any future date and any code to pay. 4000 0000 0000 0002 is declined." : "Press a button under the QR code to play the part of your UPI app."}
        </div>
      )}
      {error && <div className="error">{error}</div>}
      {session.failureReason && <div className="error">{session.failureReason}</div>}
      {session.method === "CARD" ? (
        <CardForm number={number} total={session.amountFils} onPaid={apply} setError={setError} />
      ) : (
        <UpiPanel number={number} session={session} onChange={apply} setError={setError} />
      )}
      <p className="small" style={{ marginTop: 16 }}>
        <Link href={`/order/${number}`} className="link-btn">Pay later from my order page</Link>
      </p>
    </div>
  );
}

function CardForm({ number, total, onPaid, setError }: { number: string; total: number; onPaid: (s: PaymentSession) => void; setError: (e: string | null) => void }) {
  const [busy, setBusy] = useState(false);
  const [num, setNum] = useState("");
  const [exp, setExp] = useState("");
  const [cvc, setCvc] = useState("");
  const [name, setName] = useState("");
  const [problem, setProblem] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setProblem(null);
    const [mm, yy] = exp.split("/").map((x) => Number(x.trim()));
    if (!luhnValid(num)) return setProblem("That card number does not look right. Please check it.");
    if (!mm || yy === undefined || Number.isNaN(yy) || !cardNotExpired(mm, yy)) return setProblem("Enter the expiry as MM/YY. The card must not be expired.");
    setBusy(true);
    try {
      onPaid(await api().orders.payWithCard(number, { number: num, expMonth: mm, expYear: yy, cvc, name }));
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };

  const brand = num.replace(/\D/g, "").length >= 1 ? cardBrand(num) : null;
  return (
    <form className="panel" onSubmit={submit}>
      <h3 style={{ marginTop: 0 }}>Credit or debit card {brand && brand !== "Card" && <span className="tag">{brand}</span>}</h3>
      <div className="form-grid">
        <label className="span2">Card number
          <input
            value={num}
            onChange={(e) => setNum(e.target.value.replace(/[^\d ]/g, "").replace(/\s+/g, " ").slice(0, 23))}
            inputMode="numeric"
            autoComplete="cc-number"
            placeholder="1234 5678 9012 3456"
            required
          />
        </label>
        <label>Expiry (MM/YY)
          <input
            value={exp}
            onChange={(e) => {
              const d = e.target.value.replace(/\D/g, "").slice(0, 4);
              setExp(d.length > 2 ? `${d.slice(0, 2)}/${d.slice(2)}` : d);
            }}
            inputMode="numeric"
            autoComplete="cc-exp"
            placeholder="MM/YY"
            required
          />
        </label>
        <label>Security code
          <input value={cvc} onChange={(e) => setCvc(e.target.value.replace(/\D/g, "").slice(0, 4))} inputMode="numeric" autoComplete="cc-csc" placeholder="123" required />
        </label>
        <label className="span2">Name on card
          <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="cc-name" required minLength={2} />
        </label>
      </div>
      {problem && <div className="error" style={{ marginTop: 12 }}>{problem}</div>}
      <button className="btn btn-primary block" style={{ marginTop: 16 }} disabled={busy}>
        {busy ? "Paying…" : <>Pay {aed(total)}</>}
      </button>
    </form>
  );
}

function UpiPanel({ number, session, onChange, setError }: { number: string; session: PaymentSession; onChange: (s: PaymentSession) => void; setError: (e: string | null) => void }) {
  const [busy, setBusy] = useState(false);
  const upi = session.upi;
  if (!upi) return null;
  const rupees = (upi.amountPaise / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  const simulate = async (outcome: "PAID" | "FAILED") => {
    setBusy(true);
    setError(null);
    try {
      onChange(await api().orders.simulatePayment(number, outcome));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="panel upi">
      <h3 style={{ marginTop: 0 }}>Pay with UPI</h3>
      <div className="upi-body">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="upi-qr" src={upi.qrDataUrl} alt={`UPI QR code to pay ₹${rupees}`} width={240} height={240} />
        <div>
          <ol className="upi-steps">
            <li>Open any UPI app (Google Pay, PhonePe, Paytm, BHIM...).</li>
            <li>Choose <strong>Scan QR</strong> and point it at this code.</li>
            <li>Check the amount and confirm. This page updates by itself.</li>
          </ol>
          <div className="row-between small"><span>Amount in rupees</span><strong>₹{rupees}</strong></div>
          <div className="row-between small"><span>Your order total</span><span>{aed(session.amountFils)}</span></div>
          <div className="muted small">UPI pays in rupees. ₹{upi.rate} = AED 1 today; your bank may use its own rate.</div>
          <div className="muted small">Paying to {upi.vpa}</div>
          <a className="btn btn-ghost" href={upi.uri} style={{ marginTop: 10 }}>On this phone? Open in UPI app</a>
        </div>
      </div>
      {session.sandbox && (
        <div className="row-between wrap" style={{ marginTop: 14, gap: 8 }}>
          <button className="btn btn-primary" onClick={() => simulate("PAID")} disabled={busy}>Test: I paid in my UPI app</button>
          <button className="btn btn-ghost" onClick={() => simulate("FAILED")} disabled={busy}>Test: the payment failed</button>
        </div>
      )}
      <p className="muted small" style={{ marginBottom: 0 }}>Waiting for your payment…</p>
    </div>
  );
}
