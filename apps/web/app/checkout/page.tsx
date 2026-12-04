"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { orderTotals } from "@looma/shared";
import { ApiError, type Address, type CouponCheck, type PaymentMethod, type PaymentOptions } from "@looma/api-client";
import { api } from "@/lib/api";
import { EMIRATES } from "@/lib/constants";
import { aed, dirhams } from "@/lib/format";
import { errorText, useStore } from "@/lib/store";
import RequireSignIn from "@/components/RequireSignIn";
import { ListSkeleton } from "@/components/Skeleton";

export default function CheckoutPage() {
  return (
    <RequireSignIn message="Sign in with your mobile number to check out. Your cart will be kept.">
      <Checkout />
    </RequireSignIn>
  );
}

function Checkout() {
  const { ready, cart, reloadCart } = useStore();
  const router = useRouter();
  const [addresses, setAddresses] = useState<Address[] | null>(null);
  const [addressId, setAddressId] = useState<string>("");
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [options, setOptions] = useState<PaymentOptions | null>(null);
  const [method, setMethod] = useState<PaymentMethod | null>(null);
  const [couponText, setCouponText] = useState("");
  const [coupon, setCoupon] = useState<CouponCheck | null>(null);
  const [couponMsg, setCouponMsg] = useState<string | null>(null);
  const [couponBusy, setCouponBusy] = useState(false);

  useEffect(() => {
    let live = true;
    api()
      .addresses.list()
      .then(({ items }) => {
        if (!live) return;
        setAddresses(items);
        const def = items.find((a) => a.isDefault) ?? items[0];
        if (def) setAddressId(def.id);
        else setAdding(true);
      })
      .catch((e) => live && (setError(errorText(e)), setAddresses([])));
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    let live = true;
    api()
      .payments.options()
      .then((o) => {
        if (!live) return;
        setOptions(o);
        setMethod((m) => m ?? (o.card ? "CARD" : "CASH_ON_DELIVERY"));
      })
      .catch(() => {
        if (!live) return;
        setOptions({ card: false, upi: false, sandbox: false, aedToInr: 0 });
        setMethod((m) => m ?? "CASH_ON_DELIVERY");
      });
    return () => {
      live = false;
    };
  }, []);

  if (!ready || addresses === null || !options || !method) return <ListSkeleton rows={2} />;

  if (cart.lines.length === 0)
    return (
      <div className="container section empty">
        <h1>Nothing to check out</h1>
        <Link href="/shop" className="btn btn-primary">Continue shopping</Link>
      </div>
    );

  const t = orderTotals(cart.subtotalFils, method, coupon?.discountFils ?? 0);
  const online = method === "CARD" || method === "UPI";
  const codTooBig = orderTotals(cart.subtotalFils, "CASH_ON_DELIVERY").totalFils > 100_000;

  const applyCoupon = async () => {
    if (!couponText.trim()) return;
    setCouponBusy(true);
    setCouponMsg(null);
    try {
      setCoupon(await api().coupons.check(couponText.trim()));
    } catch (e) {
      setCoupon(null);
      setCouponMsg(errorText(e));
    } finally {
      setCouponBusy(false);
    }
  };

  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);
    setFieldErrors({});
    setBusy(true);
    try {
      let id = addressId;
      if (adding) {
        const fd = new FormData(e.currentTarget);
        const get = (k: string) => String(fd.get(k) ?? "").trim();
        const created = await api().addresses.create({
          fullName: get("fullName"),
          phone: get("phone"),
          emirate: get("emirate"),
          area: get("area"),
          building: get("building"),
          flat: get("flat") || null,
          isDefault: addresses.length === 0,
        });
        id = created.id;
        setAddresses([...addresses, created]);
        setAddressId(created.id);
        setAdding(false);
      }
      const order = await api().orders.checkout(id, method, coupon?.code);
      // The cart stays until an online payment lands, so only a placed order empties it.
      await reloadCart();
      router.push(online ? `/pay/${order.number}` : `/order/${order.number}`);
    } catch (err) {
      if (err instanceof ApiError && err.status === 400 && err.errors.length) {
        setFieldErrors(Object.fromEntries(err.errors.filter((x) => x.field).map((x) => [x.field!, x.message])));
      }
      if (err instanceof ApiError && err.status === 409) {
        await reloadCart().catch(() => undefined);
        setError(`${err.message}. Please review your cart.`);
      } else setError(errorText(err));
      setBusy(false);
    }
  };

  const fe = (name: string) => fieldErrors[name] && <span className="warn small">{fieldErrors[name]}</span>;

  return (
    <div className="container section">
      <h1>Checkout</h1>
      <form className="cart" onSubmit={submit}>
        <div className="checkout-main">
          <fieldset className="panel">
            <legend>1. Delivery address</legend>
            {!adding && addresses.map((a) => (
              <label key={a.id} className={"offer" + (a.id === addressId ? " on" : "")}>
                <input type="radio" name="address" checked={a.id === addressId} onChange={() => setAddressId(a.id)} />
                <span className="grow">
                  <strong>{a.fullName}</strong>
                  <span className="muted small"> {a.flat ? `${a.flat}, ` : ""}{a.building}, {a.area}, {a.emirate} · {a.phone}</span>
                </span>
              </label>
            ))}
            {!adding && <button type="button" className="link-btn" onClick={() => setAdding(true)}>+ Add a new address</button>}
            {adding && (
              <div className="form-grid">
                <label>Full name<input name="fullName" required autoComplete="name" />{fe("fullName")}</label>
                <label>Mobile number<input name="phone" required placeholder="05X XXX XXXX" inputMode="tel" autoComplete="tel" />{fe("phone")}</label>
                <label>Emirate
                  <select name="emirate" defaultValue="Dubai">{EMIRATES.map((x) => <option key={x}>{x}</option>)}</select>
                </label>
                <label>Area<input name="area" required placeholder="e.g. Jumeirah Village Circle" />{fe("area")}</label>
                <label className="span2">Building and street<input name="building" required placeholder="Building name, street" />{fe("building")}</label>
                <label>Apartment or villa<input name="flat" placeholder="e.g. 1204" /></label>
                {addresses.length > 0 && <button type="button" className="link-btn" onClick={() => setAdding(false)}>Use a saved address</button>}
              </div>
            )}
          </fieldset>

          <fieldset className="panel">
            <legend>2. Payment</legend>
            <label className={"offer" + (method === "CARD" ? " on" : "") + (options.card ? "" : " off")}>
              <input type="radio" name="method" checked={method === "CARD"} disabled={!options.card} onChange={() => setMethod("CARD")} />
              <span className="grow"><strong>Credit or debit card</strong><span className="muted small"> {options.card ? "Visa, Mastercard · no extra fee" : "Not available right now"}</span></span>
            </label>
            <label className={"offer" + (method === "UPI" ? " on" : "") + (options.upi ? "" : " off")}>
              <input type="radio" name="method" checked={method === "UPI"} disabled={!options.upi} onChange={() => setMethod("UPI")} />
              <span className="grow"><strong>UPI QR code</strong><span className="muted small"> {options.upi ? "Scan with any UPI app · no extra fee" : "Not available right now"}</span></span>
            </label>
            <label className={"offer" + (method === "CASH_ON_DELIVERY" ? " on" : "") + (codTooBig ? " off" : "")}>
              <input type="radio" name="method" checked={method === "CASH_ON_DELIVERY"} disabled={codTooBig} onChange={() => setMethod("CASH_ON_DELIVERY")} />
              <span className="grow"><strong>Cash on delivery</strong><span className="muted small"> {aed(1000)} fee · orders up to {dirhams(1000)}{codTooBig ? " (your order is over this)" : ""}</span></span>
            </label>
            {online && <p className="muted small" style={{ margin: "4px 0 0" }}>You will pay on the next step. Your items are held for 15 minutes.</p>}
          </fieldset>
          {error && <div className="error">{error}</div>}
        </div>

        <aside className="summary">
          <h3>Your order</h3>
          <div className="coupon-box">
            {coupon ? (
              <div className="row-between small">
                <span><strong>{coupon.code}</strong> applied</span>
                <button type="button" className="link-btn" onClick={() => { setCoupon(null); setCouponText(""); }}>Remove</button>
              </div>
            ) : (
              <div className="coupon-row">
                <input value={couponText} onChange={(e) => setCouponText(e.target.value)} placeholder="Coupon code" aria-label="Coupon code" maxLength={40}
                  onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void applyCoupon(); } }} />
                <button type="button" className="btn btn-ghost" disabled={couponBusy || !couponText.trim()} onClick={applyCoupon}>Apply</button>
              </div>
            )}
            {couponMsg && <span className="warn small">{couponMsg}</span>}
          </div>
          {cart.lines.map((l) => (
            <div key={l.offerId} className="row-between small">
              <span className="clip">{l.quantity} × {l.product.title} ({l.product.size})</span>
              <span>{aed(l.lineTotalFils)}</span>
            </div>
          ))}
          <hr />
          <div className="row-between"><span>Subtotal</span><span>{aed(t.subtotalFils)}</span></div>
          {t.discountFils > 0 && <div className="row-between"><span>Coupon {coupon?.code}</span><span>−{aed(t.discountFils)}</span></div>}
          <div className="row-between"><span>Delivery</span><span>{t.deliveryFeeFils === 0 ? "Free" : aed(t.deliveryFeeFils)}</span></div>
          {t.codFeeFils > 0 && <div className="row-between"><span>Cash on delivery fee</span><span>{aed(t.codFeeFils)}</span></div>}
          <hr />
          <div className="row-between total"><span>Total</span><span>{aed(t.totalFils)}</span></div>
          <div className="muted small">Includes VAT of {aed(t.vatFils)}</div>
          <button className="btn btn-primary block" disabled={busy || cart.hasIssues || (!adding && !addressId)}>{online ? "Continue to payment" : "Place order"}</button>
        </aside>
      </form>
    </div>
  );
}
