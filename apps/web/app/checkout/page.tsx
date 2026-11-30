"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { orderTotals } from "@looma/shared";
import { ApiError, type Address } from "@looma/api-client";
import { api } from "@/lib/api";
import { EMIRATES } from "@/lib/constants";
import { aed, dirhams } from "@/lib/format";
import { errorText, useStore } from "@/lib/store";
import RequireSignIn from "@/components/RequireSignIn";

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

  if (!ready || addresses === null) return <div className="container section">Loading…</div>;

  if (cart.lines.length === 0)
    return (
      <div className="container section empty">
        <h1>Nothing to check out</h1>
        <Link href="/shop" className="btn btn-primary">Continue shopping</Link>
      </div>
    );

  const t = orderTotals(cart.subtotalFils, "CASH_ON_DELIVERY");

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
      const order = await api().orders.checkout(id, "CASH_ON_DELIVERY");
      await reloadCart();
      router.push(`/order/${order.number}`);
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
            <label className="offer on">
              <input type="radio" checked readOnly />
              <span className="grow"><strong>Cash on delivery</strong><span className="muted small"> {aed(t.codFeeFils)} fee · orders up to {dirhams(1000)}</span></span>
            </label>
            <label className="offer" style={{ opacity: 0.6 }}>
              <input type="radio" disabled />
              <span className="grow"><strong>Credit or debit card</strong><span className="muted small"> Coming soon</span></span>
            </label>
          </fieldset>
          {error && <div className="error">{error}</div>}
        </div>

        <aside className="summary">
          <h3>Your order</h3>
          {cart.lines.map((l) => (
            <div key={l.offerId} className="row-between small">
              <span className="clip">{l.quantity} × {l.product.title} ({l.product.size})</span>
              <span>{aed(l.lineTotalFils)}</span>
            </div>
          ))}
          <hr />
          <div className="row-between"><span>Subtotal</span><span>{aed(t.subtotalFils)}</span></div>
          <div className="row-between"><span>Delivery</span><span>{t.deliveryFeeFils === 0 ? "Free" : aed(t.deliveryFeeFils)}</span></div>
          <div className="row-between"><span>Cash on delivery fee</span><span>{aed(t.codFeeFils)}</span></div>
          <hr />
          <div className="row-between total"><span>Total</span><span>{aed(t.totalFils)}</span></div>
          <div className="muted small">Includes VAT of {aed(t.vatFils)}</div>
          <button className="btn btn-primary block" disabled={busy || cart.hasIssues || (!adding && !addressId)}>Place order</button>
        </aside>
      </form>
    </div>
  );
}
