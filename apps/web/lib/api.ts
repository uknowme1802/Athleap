import { createApiClient, type ApiClient, type TokenStore, type Tokens } from "@looma/api-client";

const DEFAULT_API = "http://localhost:4000/v1";

/** Browsers call NEXT_PUBLIC_API_URL; the server can use a private address (API_URL) if it has one. */
const baseUrl =
  typeof window === "undefined"
    ? (process.env.API_URL ?? process.env.NEXT_PUBLIC_API_URL ?? DEFAULT_API)
    : (process.env.NEXT_PUBLIC_API_URL ?? DEFAULT_API);

import { cachedFetch } from "./server-cache";

const KEY = "looma.session.v1";

/** Sign-in tokens live in this browser's localStorage. */
const browserTokens: TokenStore = {
  get() {
    try {
      const raw = localStorage.getItem(KEY);
      return raw ? (JSON.parse(raw) as Tokens) : null;
    } catch {
      return null;
    }
  },
  set(t) {
    try {
      if (t) localStorage.setItem(KEY, JSON.stringify(t));
      else localStorage.removeItem(KEY);
    } catch {
      /* private mode: the session simply will not persist */
    }
    listeners.forEach((fn) => fn(!!t));
  },
};

const listeners = new Set<(signedIn: boolean) => void>();
/** Lets the app react when the session ends (for example when a refresh fails). */
export function onSessionChange(fn: (signedIn: boolean) => void) {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

let browser: ApiClient | undefined;

/** For client components: sends the signed-in customer's token. */
export function api(): ApiClient {
  return (browser ??= createApiClient({ baseUrl, tokens: browserTokens }));
}

/** For server components: public catalog calls only, no session. */
export const serverApi = createApiClient({ baseUrl, fetch: cachedFetch() });
