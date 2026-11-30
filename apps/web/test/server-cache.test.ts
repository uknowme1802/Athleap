import { describe, expect, it, vi } from "vitest";
import { cachedFetch, FRESH_MS, STALE_MS } from "../lib/server-cache";

function setup(respond: () => Response = () => new Response(JSON.stringify({ n: 1 }), { status: 200 })) {
  let t = 0;
  const base = vi.fn(async () => respond());
  const f = cachedFetch(base as unknown as typeof fetch, () => t);
  return { f, base, at: (ms: number) => void (t = ms) };
}

describe("server cache", () => {
  it("answers repeat reads from memory while fresh", async () => {
    const { f, base, at } = setup();
    expect(await (await f("http://api/v1/categories")).json()).toEqual({ n: 1 });
    at(FRESH_MS - 1);
    expect(await (await f("http://api/v1/categories")).json()).toEqual({ n: 1 });
    expect(base).toHaveBeenCalledTimes(1);
  });

  it("keeps different addresses apart", async () => {
    const { f, base } = setup();
    await f("http://api/v1/products?page=1");
    await f("http://api/v1/products?page=2");
    expect(base).toHaveBeenCalledTimes(2);
  });

  it("shows a slightly old answer at once and refreshes it in the background", async () => {
    let n = 0;
    const { f, base, at } = setup(() => new Response(JSON.stringify({ n: ++n }), { status: 200 }));
    await f("http://api/x");
    at(FRESH_MS + 1);
    expect(await (await f("http://api/x")).json()).toEqual({ n: 1 }); // old answer, instantly
    await vi.waitFor(() => expect(base).toHaveBeenCalledTimes(2));
    at(FRESH_MS + 2);
    expect(await (await f("http://api/x")).json()).toEqual({ n: 2 }); // the refreshed one
  });

  it("waits for a new answer once the old one is too old", async () => {
    let n = 0;
    const { f, at } = setup(() => new Response(JSON.stringify({ n: ++n }), { status: 200 }));
    await f("http://api/x");
    at(STALE_MS + 1);
    expect(await (await f("http://api/x")).json()).toEqual({ n: 2 });
  });

  it("joins identical requests that are in flight together", async () => {
    const { f, base } = setup();
    await Promise.all([f("http://api/x"), f("http://api/x"), f("http://api/x")]);
    expect(base).toHaveBeenCalledTimes(1);
  });

  it("never keeps errors, and passes them on unchanged", async () => {
    const { f, base } = setup(() => new Response(JSON.stringify({ message: "nope" }), { status: 500 }));
    expect((await f("http://api/x")).status).toBe(500);
    expect((await f("http://api/x")).status).toBe(500);
    expect(base).toHaveBeenCalledTimes(2);
  });

  it("never caches signed-in calls or writes", async () => {
    const { f, base } = setup();
    await f("http://api/me", { headers: { Authorization: "Bearer abc" } });
    await f("http://api/me", { headers: { Authorization: "Bearer abc" } });
    await f("http://api/cart", { method: "POST", body: "{}" });
    await f("http://api/cart", { method: "POST", body: "{}" });
    expect(base).toHaveBeenCalledTimes(4);
  });
});
