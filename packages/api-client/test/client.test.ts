import { ApiError, createApiClient, toQueryString, TokenStore, Tokens } from "../src";
import { aed, discountPct } from "../src/money";

const tokens = (n: number): Tokens => ({ accessToken: `a${n}`, refreshToken: `r${n}`, expiresIn: 900 });

function memoryStore(initial: Tokens | null = null): TokenStore & { current: Tokens | null } {
  const s = {
    current: initial,
    get: () => s.current,
    set: (t: Tokens | null) => void (s.current = t),
  };
  return s;
}

const json = (status: number, body: unknown) =>
  new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const headersOf = (init: RequestInit) => (init.headers ?? {}) as Record<string, string>;

describe("query strings", () => {
  it("joins lists with commas and drops empty values", () => {
    expect(toQueryString({ brand: ["a", "b"], sale: true, minPrice: 100, q: "", size: [], page: undefined })).toBe(
      "?brand=a%2Cb&sale=true&minPrice=100",
    );
    expect(toQueryString()).toBe("");
  });
});

describe("money", () => {
  it("formats fils as dirhams", () => {
    expect(aed(24950)).toBe("AED 249.50");
    expect(aed(25000)).toBe("AED 250");
    expect(aed(125_000)).toBe("AED 1,250");
  });
  it("computes the discount", () => {
    expect(discountPct(7000, 10000)).toBe(30);
    expect(discountPct(10000, 10000)).toBe(0);
    expect(discountPct(10000, null)).toBe(0);
  });
});

describe("api client", () => {
  it("sends the bearer token and JSON body", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const api = createApiClient({
      baseUrl: "https://api.test/v1/",
      tokens: memoryStore(tokens(1)),
      fetch: (async (url: string, init: RequestInit) => (calls.push({ url, init }), json(200, { lines: [] }))) as unknown as typeof fetch,
    });
    await api.cart.add("offer-1", 2);
    expect(calls[0].url).toBe("https://api.test/v1/cart/items");
    expect(calls[0].init.method).toBe("POST");
    expect(calls[0].init.body).toBe(JSON.stringify({ offerId: "offer-1", quantity: 2 }));
    expect(headersOf(calls[0].init).authorization).toBe("Bearer a1");
  });

  it("does not send the token to public endpoints", async () => {
    const seen: Record<string, string>[] = [];
    const api = createApiClient({
      baseUrl: "https://api.test/v1",
      tokens: memoryStore(tokens(1)),
      fetch: (async (_u: string, init: RequestInit) => (seen.push(headersOf(init)), json(200, []))) as unknown as typeof fetch,
    });
    await api.catalog.brands();
    expect(seen[0].authorization).toBeUndefined();
  });

  it("turns API errors into ApiError with the message and field details", async () => {
    const api = createApiClient({
      baseUrl: "https://api.test/v1",
      fetch: (async () =>
        json(400, { message: "Invalid request", errors: [{ field: "phone", message: "Enter a valid UAE mobile number" }] })) as unknown as typeof fetch,
    });
    const err = await api.auth.requestCode("123").catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 400, message: "Invalid request", errors: [{ field: "phone" }] });
  });

  it("keeps the whole body of a conflict, for cart issues", async () => {
    const body = { message: "Some items in your cart changed", errors: [{ offerId: "o1", issue: "LOW_STOCK", available: 2 }] };
    const api = createApiClient({ baseUrl: "https://api.test/v1", fetch: (async () => json(409, body)) as unknown as typeof fetch });
    const err = (await api.orders.checkout("a", "CARD").catch((e) => e)) as ApiError;
    expect(err.status).toBe(409);
    expect(err.body).toEqual(body);
  });

  it("renews an expired session once and retries", async () => {
    const store = memoryStore(tokens(1));
    const log: string[] = [];
    const api = createApiClient({
      baseUrl: "https://api.test/v1",
      tokens: store,
      fetch: (async (url: string, init: RequestInit) => {
        const path = url.replace("https://api.test/v1", "");
        const auth = headersOf(init).authorization ?? "";
        log.push(`${path} ${auth}`);
        if (path === "/auth/refresh") return json(200, tokens(2));
        return auth === "Bearer a2" ? json(200, { lines: [], itemCount: 0, subtotalFils: 0, hasIssues: false }) : json(401, { message: "Session expired" });
      }) as unknown as typeof fetch,
    });
    const cart = await api.cart.get();
    expect(cart.itemCount).toBe(0);
    expect(log).toEqual(["/cart Bearer a1", "/auth/refresh ", "/cart Bearer a2"]);
    expect(store.current).toEqual(tokens(2));
  });

  it("shares one refresh between simultaneous requests, since refresh tokens are single use", async () => {
    const store = memoryStore(tokens(1));
    let refreshes = 0;
    const api = createApiClient({
      baseUrl: "https://api.test/v1",
      tokens: store,
      fetch: (async (url: string, init: RequestInit) => {
        if (url.endsWith("/auth/refresh")) {
          refreshes++;
          await new Promise((r) => setTimeout(r, 10));
          return json(200, tokens(2));
        }
        return headersOf(init).authorization === "Bearer a2" ? json(200, { items: [] }) : json(401, {});
      }) as unknown as typeof fetch,
    });
    await Promise.all([api.wishlist.list(), api.addresses.list(), api.wishlist.list()]);
    expect(refreshes).toBe(1);
  });

  it("signs out when the session cannot be renewed", async () => {
    const store = memoryStore(tokens(1));
    let signedOut = 0;
    const api = createApiClient({
      baseUrl: "https://api.test/v1",
      tokens: store,
      onSignedOut: () => signedOut++,
      fetch: (async () => json(401, { message: "Session expired" })) as unknown as typeof fetch,
    });
    const err = await api.orders.list().catch((e) => e);
    expect(err).toMatchObject({ status: 401 });
    expect(store.current).toBeNull();
    expect(signedOut).toBe(1);
  });

  it("keeps the session when the network is down during renewal", async () => {
    const store = memoryStore(tokens(1));
    const api = createApiClient({
      baseUrl: "https://api.test/v1",
      tokens: store,
      fetch: (async (url: string) => {
        if (url.endsWith("/auth/refresh")) throw new TypeError("network down");
        return json(401, {});
      }) as unknown as typeof fetch,
    });
    await api.orders.list().catch(() => undefined);
    expect(store.current).toEqual(tokens(1));
  });

  it("stores tokens after sign-in and clears them on logout", async () => {
    const store = memoryStore();
    const api = createApiClient({
      baseUrl: "https://api.test/v1",
      tokens: store,
      fetch: (async (url: string) =>
        url.endsWith("/otp/verify") ? json(200, { ...tokens(5), isNewUser: true, user: { id: "u" } }) : json(204, undefined)) as unknown as typeof fetch,
    });
    await api.auth.verifyCode("+971501234567", "123456");
    expect(store.current).toEqual(tokens(5));
    await api.auth.logout();
    expect(store.current).toBeNull();
  });

  it("handles empty 204 responses and non-JSON error pages", async () => {
    const api = createApiClient({
      baseUrl: "https://api.test/v1",
      tokens: memoryStore(tokens(1)),
      fetch: (async (url: string) =>
        url.endsWith("/cart") ? new Response(null, { status: 204 }) : new Response("Bad gateway", { status: 502 })) as unknown as typeof fetch,
    });
    await expect(api.cart.clear()).resolves.toBeUndefined();
    await expect(api.addresses.list()).rejects.toMatchObject({ status: 502, message: "Bad gateway" });
  });
});
