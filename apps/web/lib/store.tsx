"use client";

// Client-side cart, wishlist and order store kept in localStorage.
// In production this moves to the backend API so it syncs across web and the mobile app.

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { getProductById, type Offer } from "./data";

export interface CartItem {
  productId: string;
  sellerId: string;
  size: string;
  qty: number;
}

export interface Order {
  id: string;
  createdAt: string;
  items: (CartItem & { price: number; name: string })[];
  subtotal: number;
  shipping: number;
  vat: number;
  total: number;
  payment: "card" | "cod";
  address: { name: string; phone: string; emirate: string; area: string; street: string };
}

interface StoreValue {
  ready: boolean;
  cart: CartItem[];
  wishlist: string[];
  orders: Order[];
  addToCart: (item: Omit<CartItem, "qty">, qty?: number) => void;
  setQty: (item: CartItem, qty: number) => void;
  removeFromCart: (item: CartItem) => void;
  clearCart: () => void;
  toggleWishlist: (productId: string) => void;
  placeOrder: (o: Omit<Order, "id" | "createdAt">) => Order;
}

const StoreContext = createContext<StoreValue | null>(null);

const KEY = "looma.store.v1";
const same = (a: CartItem, b: Omit<CartItem, "qty">) =>
  a.productId === b.productId && a.sellerId === b.sellerId && a.size === b.size;

export function offerFor(item: Pick<CartItem, "productId" | "sellerId">): Offer | undefined {
  return getProductById(item.productId)?.offers.find((o) => o.sellerId === item.sellerId);
}

export function StoreProvider({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false);
  const [cart, setCart] = useState<CartItem[]>([]);
  const [wishlist, setWishlist] = useState<string[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const s = JSON.parse(raw);
        setCart(s.cart ?? []);
        setWishlist(s.wishlist ?? []);
        setOrders(s.orders ?? []);
      }
    } catch {}
    setReady(true);
  }, []);

  useEffect(() => {
    if (!ready) return;
    try {
      localStorage.setItem(KEY, JSON.stringify({ cart, wishlist, orders }));
    } catch {}
  }, [ready, cart, wishlist, orders]);

  const addToCart = useCallback((item: Omit<CartItem, "qty">, qty = 1) => {
    setCart((c) => {
      const found = c.find((x) => same(x, item));
      if (found) return c.map((x) => (same(x, item) ? { ...x, qty: Math.min(10, x.qty + qty) } : x));
      return [...c, { ...item, qty }];
    });
  }, []);

  const setQty = useCallback((item: CartItem, qty: number) => {
    setCart((c) => c.map((x) => (same(x, item) ? { ...x, qty: Math.max(1, Math.min(10, qty)) } : x)));
  }, []);

  const removeFromCart = useCallback((item: CartItem) => {
    setCart((c) => c.filter((x) => !same(x, item)));
  }, []);

  const clearCart = useCallback(() => setCart([]), []);

  const toggleWishlist = useCallback((id: string) => {
    setWishlist((w) => (w.includes(id) ? w.filter((x) => x !== id) : [...w, id]));
  }, []);

  const placeOrder = useCallback((o: Omit<Order, "id" | "createdAt">) => {
    const order: Order = {
      ...o,
      id: "LM" + Date.now().toString().slice(-8),
      createdAt: new Date().toISOString(),
    };
    setOrders((prev) => [order, ...prev]);
    setCart([]);
    return order;
  }, []);

  const value = useMemo(
    () => ({ ready, cart, wishlist, orders, addToCart, setQty, removeFromCart, clearCart, toggleWishlist, placeOrder }),
    [ready, cart, wishlist, orders, addToCart, setQty, removeFromCart, clearCart, toggleWishlist, placeOrder]
  );

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore() {
  const v = useContext(StoreContext);
  if (!v) throw new Error("useStore must be used inside StoreProvider");
  return v;
}

/** UAE: 5% VAT, free shipping over AED 150, otherwise AED 15. Prices shown include VAT. */
export function totals(items: { price: number; qty: number }[]) {
  const subtotal = items.reduce((s, i) => s + i.price * i.qty, 0);
  const shipping = subtotal === 0 || subtotal >= 150 ? 0 : 15;
  const total = subtotal + shipping;
  const vat = Math.round((total - total / 1.05) * 100) / 100;
  return { subtotal, shipping, vat, total };
}
