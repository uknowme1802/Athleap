/**
 * A small in-memory cache for the website server's own calls to the API (public catalog data only).
 * Without it every click re-fetches the same categories, brands and product lists, so each page
 * change waits on several API round trips. Fresh answers are reused for FRESH_MS; a slightly older
 * one is shown straight away while a new one loads in the background (up to STALE_MS); anything
 * older is waited for. Prices and stock are checked again by the API at checkout, so a short delay here is safe.
 */
export const FRESH_MS = 15_000;
export const STALE_MS = 60_000;
const MAX_ENTRIES = 300;

interface Entry {
  at: number;
  status: number;
  body: string;
  headers: [string, string][];
}

export function cachedFetch(base: typeof fetch = (...a) => fetch(...a), now: () => number = Date.now): typeof fetch {
  const store = new Map<string, Entry>();
  const loading = new Map<string, Promise<Entry>>();

  const respond = (e: Entry) => new Response(e.body, { status: e.status, headers: e.headers });

  function load(key: string, input: Parameters<typeof fetch>[0], init?: RequestInit): Promise<Entry> {
    const running = loading.get(key);
    if (running) return running;
    const p = (async () => {
      const res = await base(input, { ...init, cache: "no-store" });
      const entry: Entry = { at: now(), status: res.status, body: await res.text(), headers: [...res.headers.entries()] };
      // Only good answers are kept, so a hiccup in the API is not shown again and again.
      if (res.ok) {
        store.delete(key);
        store.set(key, entry);
        if (store.size > MAX_ENTRIES) store.delete(store.keys().next().value!);
      }
      return entry;
    })().finally(() => loading.delete(key));
    loading.set(key, p);
    return p;
  }

  return async (input, init) => {
    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    // Anything personal (signed-in calls) or not a plain read is never cached.
    if (method !== "GET" || headers.has("authorization")) return base(input, init);

    const key = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const hit = store.get(key);
    const age = hit ? now() - hit.at : Infinity;
    if (hit && age < FRESH_MS) return respond(hit);
    if (hit && age < STALE_MS) {
      void load(key, input, init).catch(() => undefined); // refresh quietly
      return respond(hit);
    }
    return respond(await load(key, input, init));
  };
}
