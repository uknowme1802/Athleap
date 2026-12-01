"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { useAuth } from "@/lib/auth";
import { errorText } from "@/lib/store";

/** Only send people back to pages on this site. */
function safeNext(next: string | null): string {
  return next && next.startsWith("/") && !next.startsWith("//") ? next : "/";
}

function SignInForm() {
  const router = useRouter();
  const next = safeNext(useSearchParams().get("next"));
  const { requestCode, verifyCode, signedIn } = useAuth();
  // Already signed in: nothing to do here.
  useEffect(() => {
    if (signedIn) router.replace(next);
  }, [signedIn, router, next]);
  const [step, setStep] = useState<"phone" | "code">("phone");
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await requestCode(phone.trim());
      setStep("code");
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const verify = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await verifyCode(phone.trim(), code.trim());
      router.replace(next);
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };

  return (
    <div className="container section signin">
      <h1>Sign in or create an account</h1>
      <p className="muted">We will text you a code. No password needed.</p>
      {step === "phone" ? (
        <form onSubmit={send}>
          <label>
            UAE mobile number
            <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="05X XXX XXXX" inputMode="tel" autoComplete="tel" autoFocus required />
          </label>
          {error && <div className="error">{error}</div>}
          <button className="btn btn-primary" disabled={busy}>Send code</button>
        </form>
      ) : (
        <form onSubmit={verify}>
          <p>
            Enter the 6-digit code sent to <strong>{phone}</strong>.
          </p>
          <label>
            Code
            <input
              className="code-input"
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              inputMode="numeric"
              autoComplete="one-time-code"
              autoFocus
              required
            />
          </label>
          {error && <div className="error">{error}</div>}
          <button className="btn btn-primary" disabled={busy || code.length !== 6}>Continue</button>
          <button type="button" className="link-btn" onClick={() => { setStep("phone"); setCode(""); setError(null); }}>
            Use a different number
          </button>
        </form>
      )}
    </div>
  );
}

export default function SignInPage() {
  return (
    <Suspense fallback={null}>
      <SignInForm />
    </Suspense>
  );
}
