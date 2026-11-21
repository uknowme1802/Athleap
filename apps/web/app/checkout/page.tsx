"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { emirates, getProductById } from "@/lib/data";
import { aed } from "@/lib/format";
import { offerFor, totals, useStore } from "@/lib/store";

export default function CheckoutPage() {
  const { ready, cart, placeOrder } = useStore();
  const router = useRouter();
  const [payment, setPayment] = useState<"card" | "cod">("card");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!ready) return <div className="container section">Loading…</div>;
  const items = cart
    .map((i) => ({ i, p: getProductById(i.productId), o: offerFor(i) }))
    .filter((x) => x.p && x.o)
    .map(({ i, p, o }) => ({ ...i, price: o!.price, name: p!.name }));
  const base = totals(items);
  const codFee = payment === "cod" ? 10 : 0;
  const t = { ...base, total: base.total + codFee };

  if (items.length === 0)
    return (
      <div className="container section empty">
        <h1>Nothing to check out</h1>
        <Link href="/shop" className="btn btn-primary">Continue shopping</Link>
      </div>
    );

  const submit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const get = (k: string) => String(fd.get(k) ?? "").trim();
    const phone = get("phone").replace(/\s/g, "");
    if (!/^(\+971|0)?5\d{8}$/.test(phone)) {
      setError("Please enter a valid UAE mobile number, for example 050 123 4567.");
      return;
    }
    if (payment === "card" && get("card").replace(/\s/g, "").length < 12) {
      setError("Please enter a card number (demo: any 16 digits).");
      return;
    }
    setBusy(true);
    const order = placeOrder({
      items,
      subtotal: t.subtotal,
      shipping: t.shipping + codFee,
      vat: t.vat,
      total: t.total,
      payment,
      address: { name: get("name"), phone, emirate: get("emirate"), area: get("area"), street: get("street") },
    });
    router.push(`/order?id=${order.id}`);
  };

  return (
    <div className="container section">
      <h1>Checkout</h1>
      <form className="cart" onSubmit={submit}>
        <div className="checkout-main">
          <fieldset className="panel">
            <legend>1. Delivery address</legend>
            <div className="form-grid">
              <label>Full name<input name="name" required autoComplete="name" /></label>
              <label>Mobile number<input name="phone" required placeholder="05X XXX XXXX" inputMode="tel" autoComplete="tel" /></label>
              <label>Emirate
                <select name="emirate" defaultValue="Dubai">{emirates.map((e) => <option key={e}>{e}</option>)}</select>
              </label>
              <label>Area<input name="area" required placeholder="e.g. Jumeirah Village Circle" /></label>
              <label className="span2">Building, street, flat<input name="street" required placeholder="Building name, street, apartment number" /></label>
            </div>
          </fieldset>

          <fieldset className="panel">
            <legend>2. Payment</legend>
            <label className={"offer" + (payment === "card" ? " on" : "")}>
              <input type="radio" checked={payment === "card"} onChange={() => setPayment("card")} />
              <span className="grow"><strong>Credit or debit card</strong><span className="muted small"> Visa, Mastercard</span></span>
            </label>
            {payment === "card" && (
              <div className="form-grid">
                <label className="span2">Card number<input name="card" inputMode="numeric" placeholder="4242 4242 4242 4242" /></label>
                <label>Expiry<input name="exp" placeholder="MM/YY" /></label>
                <label>CVV<input name="cvv" inputMode="numeric" placeholder="123" /></label>
                <p className="muted small span2">Demo only: no card is charged. A payment gateway (Stripe, Telr or Checkout.com) connects here before launch.</p>
              </div>
            )}
            <label className={"offer" + (payment === "cod" ? " on" : "")}>
              <input type="radio" checked={payment === "cod"} onChange={() => setPayment("cod")} />
              <span className="grow"><strong>Cash on delivery</strong><span className="muted small"> AED 10 fee</span></span>
            </label>
          </fieldset>
          {error && <div className="error">{error}</div>}
        </div>

        <aside className="summary">
          <h3>Your order</h3>
          {items.map((i) => (
            <div key={`${i.productId}-${i.sellerId}-${i.size}`} className="row-between small">
              <span className="clip">{i.qty} × {i.name} ({i.size})</span>
              <span>{aed(i.price * i.qty)}</span>
            </div>
          ))}
          <hr />
          <div className="row-between"><span>Subtotal</span><span>{aed(t.subtotal)}</span></div>
          <div className="row-between"><span>Delivery</span><span>{t.shipping === 0 ? "Free" : aed(t.shipping)}</span></div>
          {codFee > 0 && <div className="row-between"><span>Cash on delivery fee</span><span>{aed(codFee)}</span></div>}
          <hr />
          <div className="row-between total"><span>Total</span><span>{aed(t.total)}</span></div>
          <div className="muted small">Includes VAT</div>
          <button className="btn btn-primary block" disabled={busy}>Place order</button>
        </aside>
      </form>
    </div>
  );
}
