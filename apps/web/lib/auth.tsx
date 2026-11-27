"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { Me } from "@looma/api-client";
import { api, onSessionChange } from "./api";

interface AuthValue {
  /** False until we know whether the stored session (if any) is still good. */
  ready: boolean;
  user: Me | null;
  signedIn: boolean;
  requestCode: (phone: string) => Promise<void>;
  verifyCode: (phone: string, code: string) => Promise<Me>;
  signOut: () => Promise<void>;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false);
  const [user, setUser] = useState<Me | null>(null);

  useEffect(() => {
    let live = true;
    (async () => {
      if (api().hasSession()) {
        try {
          const me = await api().auth.me();
          if (live) setUser(me);
        } catch {
          /* an expired session is cleared by the client; the visitor is simply a guest */
        }
      }
      if (live) setReady(true);
    })();
    const off = onSessionChange((signedIn) => {
      if (!signedIn) setUser(null);
    });
    return () => {
      live = false;
      off();
    };
  }, []);

  const requestCode = useCallback(async (phone: string) => {
    await api().auth.requestCode(phone);
  }, []);

  const verifyCode = useCallback(async (phone: string, code: string) => {
    const r = await api().auth.verifyCode(phone, code);
    setUser(r.user);
    return r.user;
  }, []);

  const signOut = useCallback(async () => {
    await api().auth.logout();
    setUser(null);
  }, []);

  const refreshUser = useCallback(async () => {
    if (api().hasSession()) setUser(await api().auth.me());
  }, []);

  const value = useMemo(
    () => ({ ready, user, signedIn: !!user, requestCode, verifyCode, signOut, refreshUser }),
    [ready, user, requestCode, verifyCode, signOut, refreshUser],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const v = useContext(AuthContext);
  if (!v) throw new Error("useAuth must be used inside AuthProvider");
  return v;
}
