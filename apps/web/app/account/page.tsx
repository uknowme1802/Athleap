"use client";

import { useEffect, useState } from "react";
import type { NotificationPrefs } from "@looma/api-client";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { errorText } from "@/lib/store";
import RequireSignIn from "@/components/RequireSignIn";

export default function AccountPage() {
  return (
    <RequireSignIn message="Sign in to manage your details and order updates.">
      <Account />
    </RequireSignIn>
  );
}

function Account() {
  const { user, refreshUser } = useAuth();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [prefs, setPrefs] = useState<NotificationPrefs>({ sms: true, email: true, whatsapp: false });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);

  // Fill the form once the profile has loaded.
  useEffect(() => {
    if (!user) return;
    setName(user.name ?? "");
    setEmail(user.email ?? "");
    setPrefs(user.notifications);
  }, [user]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      await api().auth.updateMe({
        ...(name.trim() && name.trim() !== (user?.name ?? "") ? { name: name.trim() } : {}),
        ...(email.trim() && email.trim().toLowerCase() !== (user?.email ?? "") ? { email: email.trim() } : {}),
        notifications: prefs,
      });
      await refreshUser();
      setMsg({ text: "Saved.", ok: true });
    } catch (err) {
      setMsg({ text: errorText(err), ok: false });
    } finally {
      setBusy(false);
    }
  }

  const row = (key: keyof NotificationPrefs, title: string, hint: string) => (
    <label key={key} style={{ display: "flex", flexDirection: "row", gap: 12, alignItems: "flex-start", padding: "10px 0", borderTop: "1px solid var(--line)" }}>
      <input type="checkbox" checked={prefs[key]} onChange={(e) => setPrefs({ ...prefs, [key]: e.target.checked })} style={{ marginTop: 4, width: "auto", flex: "none" }} />
      <span>
        <strong>{title}</strong>
        <span className="muted small" style={{ display: "block" }}>{hint}</span>
      </span>
    </label>
  );

  return (
    <div className="container section narrow">
      <span className="eyebrow">Account</span>
      <h1>Your details</h1>
      <form className="panel form-grid" onSubmit={save}>
        <label>Name<input value={name} onChange={(e) => setName(e.target.value)} maxLength={100} /></label>
        <label>Email<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" /></label>
        <label className="span2">Mobile number<input value={user?.phone ?? ""} disabled /></label>

        <div className="span2">
          <h3 style={{ marginBottom: 4 }}>Order updates</h3>
          <p className="muted small" style={{ marginTop: 0 }}>
            We message you when an order is confirmed, shipped, delivered or cancelled, and about returns and refunds. We do not send adverts.
          </p>
          {row("sms", "Text message", `To ${user?.phone ?? "your mobile number"}`)}
          {row("email", "Email", user?.email || email ? `To ${email || user?.email}` : "Add your email above to receive these")}
          {row("whatsapp", "WhatsApp", `To ${user?.phone ?? "your mobile number"}. Tick this if you agree to get order updates on WhatsApp.`)}
        </div>

        {msg && <div className={(msg.ok ? "notice" : "error") + " span2"}>{msg.text}</div>}
        <button className="btn btn-primary" disabled={busy}>Save</button>
      </form>
    </div>
  );
}
