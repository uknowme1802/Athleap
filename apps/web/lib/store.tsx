"use client";

// Cart and wishlist. Signed in, they live on the server (so they follow the customer to any device
// and to the mobile app). As a guest they live in this browser, and are merged into the account
// the moment the visitor signs in.

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { ApiError, type Cart } from "@looma/api-client";
import { api } from "./api";
import { useAuth } from "./auth";

const GUEST_KEY = "looma.guest.v1";
/** The API allows at most this many of one item. */
export const MAX_LINE_QTY = 10;

interface GuestData {
  cart: { offerId: string; quantity: number }[];
  wishlist: string[];
}

const EMPTY_CART: Cart = { lines: [], itemCount: 0, subtotalFils: 0, hasIssues: false };

function readGuest(): GuestData {
  try {
    const g = JSON.parse(localStorage.getItem(GUEST_KEY) ?? "null");
    return { cart: Array.isArray(g?.cart) ? g.cart : [], wishlist: Array.isArray(g?.wishlist) ? g.wishlist : [] };
  } catch {
    return { cart: [], wishlist: [] };
  }
}
function writeGuest(g: GuestData) {
  try {
    localStorage.setItem(GUEST_KEY, JSON.stringify(g));
  } catch {
    /* private mode */
  }
}

interface StoreValue {
  ready: boolean;
  cart: Cart;
  /** Slugs of saved products. */
  wishlist: string[];
  /** Adds units. Rejects with an ApiError whose message can be shown to the shopper. */
  addToCart: (offerId: string, quantity?: number) => Promise<void>;
  setQty: (offerId: string, quantity: number) => Promise<void>;
  removeFromCart: (offerId: string) => Promise<void>;
  reloadCart: () => Promise<void>;
  toggleWishlist: (slug: string) => Promise<void>;
}

const StoreContext = createContext<StoreValue | null>(null);

export function StoreProvider({ children }: { children: React.ReactNode }) {
  const { ready: authReady, signedIn } = useAuth();
  const [ready, setReady] = useState(false);
  const [cart, setCart] = useState<Cart>(EMPTY_CART);
  const [wishlist, setWishlist] = useState<string[]>([]);
  const guest = useRef<GuestData>({ cart: [], wishlist: [] });

  /** Reads the cart for whoever is browsing. */
  const reloadCart = useCallback(async () => {
    if (signedIn) {
      setCart(await api().cart.get());
      return;
    }
    if (guest.current.cart.length === 0) return setCart(EMPTY_CART);
    const priced = await api().cart.preview(guest.current.cart);
    if (priced.skipped.length) {
      // Offers that no longer exist are dropped from the browser cart.
      guest.current = { ...guest.current, cart: guest.current.cart.filter((c) => !priced.skipped.includes(c.offerId)) };
      writeGuest(guest.current);
    }
    setCart(priced);
  }, [signedIn]);

  // Load, and merge the guest's things into the account when they sign in.
  useEffect(() => {
    if (!authReady) return;
    let live = true;
    (async () => {
      guest.current = readGuest();
      try {
        if (signedIn) {
          const g = guest.current;
          if (g.cart.length) await api().cart.merge(g.cart).catch(() => undefined);
          if (g.wishlist.length) await api().wishlist.merge(g.wishlist).catch(() => undefined);
          if (g.cart.length || g.wishlist.length) {
            guest.current = { cart: [], wishlist: [] };
            writeGuest(guest.current);
          }
          const [c, w] = await Promise.all([api().cart.get(), api().wishlist.list()]);
          if (live) {
            setCart(c);
            setWishlist(w.items.map((i) => i.slug));
          }
        } else {
          if (live) setWishlist(guest.current.wishlist);
          await reloadCart();
        }
      } catch {
        /* the API is unreachable: show an empty cart rather than crash */
      }
      if (live) setReady(true);
    })();
    return () => {
      live = false;
    };
  }, [authReady, signedIn, reloadCart]);

  const addToCart = useCallback(
    async (offerId: string, quantity = 1) => {
      if (signedIn) {
        setCart(await api().cart.add(offerId, quantity));
        return;
      }
      // Guests are checked against live stock before the item is kept.
      const have = guest.current.cart.find((c) => c.offerId === offerId)?.quantity ?? 0;
      const target = have + quantity;
      if (target > MAX_LINE_QTY) throw new ApiError(409, `You can buy at most ${MAX_LINE_QTY} of an item`);
      const next = [...guest.current.cart.filter((c) => c.offerId !== offerId), { offerId, quantity: target }];
      const priced = await api().cart.preview(next);
      const line = priced.lines.find((l) => l.offerId === offerId);
      if (!line || line.issue === "UNAVAILABLE") throw new ApiError(409, "This item is no longer available");
      if (line.issue === "LOW_STOCK") throw new ApiError(409, `Only ${line.available} left in stock`);
      guest.current = { ...guest.current, cart: next };
      writeGuest(guest.current);
      setCart(priced);
    },
    [signedIn],
  );

  const setQty = useCallback(
    async (offerId: string, quantity: number) => {
      const q = Math.max(1, Math.min(MAX_LINE_QTY, quantity));
      if (signedIn) {
        setCart(await api().cart.setQuantity(offerId, q));
        return;
      }
      const next = guest.current.cart.map((c) => (c.offerId === offerId ? { ...c, quantity: q } : c));
      const priced = await api().cart.preview(next);
      const line = priced.lines.find((l) => l.offerId === offerId);
      if (line?.issue === "LOW_STOCK") throw new ApiError(409, `Only ${line.available} left in stock`);
      guest.current = { ...guest.current, cart: next };
      writeGuest(guest.current);
      setCart(priced);
    },
    [signedIn],
  );

  const removeFromCart = useCallback(
    async (offerId: string) => {
      if (signedIn) {
        setCart(await api().cart.remove(offerId));
        return;
      }
      guest.current = { ...guest.current, cart: guest.current.cart.filter((c) => c.offerId !== offerId) };
      writeGuest(guest.current);
      await reloadCart();
    },
    [signedIn, reloadCart],
  );

  const toggleWishlist = useCallback(
    async (slug: string) => {
      const saved = wishlist.includes(slug);
      const next = saved ? wishlist.filter((s) => s !== slug) : [...wishlist, slug];
      setWishlist(next); // show the change straight away
      try {
        if (signedIn) await (saved ? api().wishlist.remove(slug) : api().wishlist.add(slug));
        else {
          guest.current = { ...guest.current, wishlist: next };
          writeGuest(guest.current);
        }
      } catch (e) {
        setWishlist(wishlist); // put it back if the server said no
        throw e;
      }
    },
    [signedIn, wishlist],
  );

  const value = useMemo(
    () => ({ ready, cart, wishlist, addToCart, setQty, removeFromCart, reloadCart, toggleWishlist }),
    [ready, cart, wishlist, addToCart, setQty, removeFromCart, reloadCart, toggleWishlist],
  );
  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore() {
  const v = useContext(StoreContext);
  if (!v) throw new Error("useStore must be used inside StoreProvider");
  return v;
}

/** Message to show a shopper for a failed action. */
export function errorText(e: unknown): string {
  if (e instanceof ApiError) return e.message;
  return "Something went wrong. Please check your connection and try again.";
}
