import type * as T from "./types";

/** Where the client keeps the sign-in tokens. The website uses localStorage; the mobile app will use secure storage. */
export interface TokenStore {
  get(): T.Tokens | null;
  set(tokens: T.Tokens | null): void;
}

export interface ClientOptions {
  /** e.g. https://api.athleap.com/v1 */
  baseUrl: string;
  tokens?: TokenStore;
  fetch?: typeof fetch;
  /** Called when the session cannot be renewed, so the app can show the sign-in screen. */
  onSignedOut?: () => void;
}

/** An error response from the API, with the plain-language message it sent. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** Per-field problems for a 400, e.g. [{ field: "phone", message: "..." }]. */
    readonly errors: { field?: string; message: string }[] = [],
    /** The whole response body, for details such as cart issues on a 409. */
    readonly body: unknown = undefined,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

type Query = Record<string, string | number | boolean | string[] | undefined>;

/** Turns `{ brand: ["a","b"], sale: true, minPrice: 100 }` into `brand=a,b&sale=true&minPrice=100`. */
export function toQueryString(q: Query = {}): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) {
    if (v === undefined || v === "" || (Array.isArray(v) && v.length === 0)) continue;
    p.set(k, Array.isArray(v) ? v.join(",") : String(v));
  }
  const s = p.toString();
  return s ? `?${s}` : "";
}

export function createApiClient(opts: ClientOptions) {
  const base = opts.baseUrl.replace(/\/+$/, "");
  const doFetch = opts.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  let refreshing: Promise<boolean> | null = null;

  async function send(method: string, path: string, body: unknown, auth: boolean): Promise<Response> {
    const headers: Record<string, string> = {};
    let payload: BodyInit | undefined;
    if (body instanceof FormData) payload = body;
    else if (body !== undefined) {
      headers["content-type"] = "application/json";
      payload = JSON.stringify(body);
    }
    const access = opts.tokens?.get()?.accessToken;
    if (auth && access) headers["authorization"] = `Bearer ${access}`;
    return doFetch(`${base}${path}`, { method, headers, body: payload, cache: "no-store" } as RequestInit);
  }

  /** Swaps the refresh token for new tokens. Concurrent callers share one request, because refresh tokens are single use. */
  function refresh(): Promise<boolean> {
    refreshing ??= (async () => {
      const current = opts.tokens?.get();
      if (!current) return false;
      try {
        const res = await send("POST", "/auth/refresh", { refreshToken: current.refreshToken }, false);
        if (!res.ok) {
          opts.tokens?.set(null);
          opts.onSignedOut?.();
          return false;
        }
        opts.tokens?.set((await res.json()) as T.Tokens);
        return true;
      } catch {
        return false; // network trouble: keep the session and let the caller retry later
      }
    })().finally(() => {
      refreshing = null;
    });
    return refreshing;
  }

  async function request<R>(method: string, path: string, body?: unknown, auth = true): Promise<R> {
    let res = await send(method, path, body, auth);
    if (res.status === 401 && auth && opts.tokens?.get() && (await refresh())) {
      res = await send(method, path, body, auth);
    }
    if (res.status === 204) return undefined as R;
    const text = await res.text();
    const data = text ? safeJson(text) : undefined;
    if (!res.ok) {
      const d = (data ?? {}) as { message?: string | string[]; errors?: { field?: string; message: string }[] };
      const message = Array.isArray(d.message) ? d.message.join(", ") : (d.message ?? `Request failed (${res.status})`);
      throw new ApiError(res.status, message, d.errors ?? [], data);
    }
    return data as R;
  }

  /** Same as `request`, but for a text file such as a CSV download. */
  async function requestText(path: string): Promise<string> {
    let res = await send("GET", path, undefined, true);
    if (res.status === 401 && opts.tokens?.get() && (await refresh())) res = await send("GET", path, undefined, true);
    const text = await res.text();
    if (!res.ok) {
      const d = (safeJson(text) ?? {}) as { message?: string | string[] };
      throw new ApiError(res.status, Array.isArray(d.message) ? d.message.join(", ") : (d.message ?? `Request failed (${res.status})`));
    }
    return text;
  }

  /** Same again for a binary file such as a PDF. */
  async function requestBlob(path: string): Promise<Blob> {
    let res = await send("GET", path, undefined, true);
    if (res.status === 401 && opts.tokens?.get() && (await refresh())) res = await send("GET", path, undefined, true);
    if (!res.ok) {
      const d = (safeJson(await res.text()) ?? {}) as { message?: string | string[] };
      throw new ApiError(res.status, Array.isArray(d.message) ? d.message.join(", ") : (d.message ?? `Request failed (${res.status})`));
    }
    return res.blob();
  }

  const get = <R>(path: string, q?: Query, auth = false) => request<R>("GET", path + toQueryString(q), undefined, auth);
  const getAuth = <R>(path: string, q?: Query) => get<R>(path, q, true);
  const post = <R>(path: string, body?: unknown, auth = true) => request<R>("POST", path, body ?? {}, auth);
  const patch = <R>(path: string, body: unknown) => request<R>("PATCH", path, body);
  const put = <R>(path: string, body?: unknown) => request<R>("PUT", path, body);
  const del = <R>(path: string) => request<R>("DELETE", path);

  return {
    /** Whether a session is stored (it may still turn out to have expired). */
    hasSession: () => !!opts.tokens?.get(),

    auth: {
      requestCode: (phone: string) => post<{ sent: boolean; expiresInSeconds: number }>("/auth/otp/request", { phone }, false),
      async verifyCode(phone: string, code: string) {
        const r = await post<T.SignedIn>("/auth/otp/verify", { phone, code }, false);
        opts.tokens?.set({ accessToken: r.accessToken, refreshToken: r.refreshToken, expiresIn: r.expiresIn });
        return r;
      },
      async logout() {
        const t = opts.tokens?.get();
        opts.tokens?.set(null);
        if (t) await post<void>("/auth/logout", { refreshToken: t.refreshToken }, false).catch(() => undefined);
      },
      me: () => getAuth<T.Me>("/me"),
      updateMe: (data: { name?: string; email?: string; notifications?: Partial<T.NotificationPrefs> }) => patch<T.Me>("/me", data),
    },

    catalog: {
      brands: () => get<T.Brand[]>("/brands"),
      categories: () => get<T.Category[]>("/categories"),
      products: (q?: T.ProductQuery) => get<T.Page<T.ProductSummary>>("/products", q as Query),
      product: (slug: string) => get<T.ProductDetail>(`/products/${encodeURIComponent(slug)}`),
      seller: (slug: string) => get<T.SellerProfile>(`/sellers/${encodeURIComponent(slug)}`),
    },

    search: {
      find: (q?: T.ProductQuery) => get<T.SearchResult>("/search", q as Query),
      suggest: (q: string) =>
        get<{ engine: string; items: { slug: string; title: string; brand: string; image: string | null }[] }>("/search/suggest", { q }),
    },

    cart: {
      get: () => getAuth<T.Cart>("/cart"),
      add: (offerId: string, quantity = 1) => post<T.Cart>("/cart/items", { offerId, quantity }),
      setQuantity: (offerId: string, quantity: number) => patch<T.Cart>(`/cart/items/${encodeURIComponent(offerId)}`, { quantity }),
      remove: (offerId: string) => del<T.Cart>(`/cart/items/${encodeURIComponent(offerId)}`),
      clear: () => del<void>("/cart"),
      merge: (items: { offerId: string; quantity: number }[]) =>
        post<{ cart: T.Cart; skipped: string[]; adjusted: string[] }>("/cart/merge", { items }),
      /** Prices a guest's browser-held cart. Works without signing in. */
      preview: (items: { offerId: string; quantity: number }[]) =>
        post<T.Cart & { skipped: string[] }>("/cart/preview", { items }, false),
    },

    disputes: {
      forOrder: (number: string) => getAuth<T.Dispute[]>(`/orders/${encodeURIComponent(number)}/disputes`),
      open: (number: string, input: { category: string; description: string }) => post<T.Dispute>(`/orders/${encodeURIComponent(number)}/disputes`, input),
      message: (disputeNumber: string, body: string) => post<T.Dispute>(`/disputes/${encodeURIComponent(disputeNumber)}/messages`, { body }),
    },

    coupons: {
      /** The discount a code gives on the signed-in customer's cart. */
      check: (code: string) => post<T.CouponCheck>("/coupons/check", { code }),
    },

    /** Banners the home page shows right now. */
    banners: () => get<T.PublicBanner[]>("/banners"),

    wishlist: {
      list: () => getAuth<{ items: T.WishlistCard[] }>("/wishlist"),
      add: (slug: string) => put<unknown>(`/wishlist/${encodeURIComponent(slug)}`),
      remove: (slug: string) => del<void>(`/wishlist/${encodeURIComponent(slug)}`),
      merge: (slugs: string[]) => post<unknown>("/wishlist/merge", { slugs }),
    },

    addresses: {
      list: () => getAuth<{ items: T.Address[] }>("/addresses"),
      create: (a: T.NewAddress) => post<T.Address>("/addresses", a),
      remove: (id: string) => del<void>(`/addresses/${encodeURIComponent(id)}`),
    },

    orders: {
      checkout: (addressId: string, paymentMethod: T.PaymentMethod, couponCode?: string) =>
        post<T.Order>("/orders", { addressId, paymentMethod, ...(couponCode ? { couponCode } : {}) }),
      list: (page = 1, limit = 10) => getAuth<T.Page<T.OrderSummary>>("/orders", { page, limit }),
      get: (number: string) => getAuth<T.Order>(`/orders/${encodeURIComponent(number)}`),
      confirmCod: (number: string, code: string) => post<T.Order>(`/orders/${encodeURIComponent(number)}/confirm-cod`, { code }),
      resendCodCode: (number: string) => post<{ sent: boolean }>(`/orders/${encodeURIComponent(number)}/resend-cod-code`),
      cancel: (number: string, reason: T.CancelReason) => post<T.Order>(`/orders/${encodeURIComponent(number)}/cancel`, reason),
      tracking: (number: string) => getAuth<T.OrderTracking>(`/orders/${encodeURIComponent(number)}/tracking`),
      payment: (number: string) => getAuth<T.PaymentSession>(`/orders/${encodeURIComponent(number)}/payment`),
      payWithCard: (number: string, card: T.CardInput) => post<T.PaymentSession>(`/orders/${encodeURIComponent(number)}/payment/card`, card),
      /** Only with the demo payment provider. */
      simulatePayment: (number: string, outcome: "PAID" | "FAILED") => post<T.PaymentSession>(`/orders/${encodeURIComponent(number)}/payment/simulate`, { outcome }),
    },

    payments: {
      options: () => get<T.PaymentOptions>("/payments/options"),
    },

    returns: {
      request: (r: T.NewReturn) => post<T.ReturnRequest>("/returns", r),
      list: (q?: { orderNumber?: string; page?: number; limit?: number }) => getAuth<T.Page<T.ReturnRequest>>("/returns", q as Query),
      get: (id: string) => getAuth<T.ReturnRequest>(`/returns/${encodeURIComponent(id)}`),
    },

    /** Tax invoices and credit notes on the signed-in customer's own orders. */
    invoices: {
      forOrder: (orderNumber: string) => getAuth<{ items: T.TaxInvoice[] }>(`/orders/${encodeURIComponent(orderNumber)}/invoices`),
      get: (id: string) => getAuth<T.TaxInvoiceDetail>(`/invoices/${encodeURIComponent(id)}`),
      /** The printable PDF. */
      pdf: (id: string) => requestBlob(`/invoices/${encodeURIComponent(id)}/pdf`),
    },

    seller: {
      payouts: (q?: { status?: T.PayoutStatus; page?: number; limit?: number }) => getAuth<T.MyPayouts>("/seller/payouts", q as Query),
      payout: (id: string) => getAuth<T.PayoutDetail>(`/seller/payouts/${encodeURIComponent(id)}`),
      apply: (a: T.SellerApplication) => post<T.SellerAccount>("/seller/apply", a),
      me: () => getAuth<T.SellerAccount>("/seller/me"),
      catalog: (q: string) => getAuth<{ items: T.CatalogVariant[] }>("/seller/catalog", { q }),
      offers: (q?: { status?: T.OfferStatus; q?: string; page?: number; limit?: number }) =>
        getAuth<T.Page<T.SellerOffer>>("/seller/offers", q as Query),
      createOffer: (o: { sku: string; priceFils: number; wasPriceFils?: number | null; stock: number; express?: boolean }) =>
        post<T.SellerOffer>("/seller/offers", o),
      updateOffer: (id: string, p: T.OfferPatch) => patch<T.SellerOffer>(`/seller/offers/${encodeURIComponent(id)}`, p),
      bulkUpload: (csv: string) => post<T.BulkResult>("/seller/offers/bulk", { csv }),
      requestBrand: (brandSlug: string, evidenceUrl?: string) =>
        post<{ id: string; brand: { slug: string; name: string }; status: "PENDING" }>("/seller/brand-requests", { brandSlug, evidenceUrl }),
    },

    /** For Athleap staff (users with the ADMIN role). */
    admin: {
      stats: () => getAuth<T.AdminStats>("/admin/stats"),
      sellers: (q?: { status?: T.SellerStatus; page?: number; limit?: number }) => getAuth<T.Page<T.AdminSeller>>("/admin/sellers", q as Query),
      setSellerStatus: (id: string, status: "APPROVED" | "REJECTED" | "SUSPENDED", commissionBps?: number) =>
        post<{ id: string; slug: string; status: T.SellerStatus; commissionBps: number }>(`/admin/sellers/${encodeURIComponent(id)}/status`, {
          status,
          commissionBps,
        }),
      offers: (q?: { status?: T.OfferStatus; page?: number; limit?: number }) => getAuth<T.Page<T.AdminOffer>>("/admin/offers", q as Query),
      reviewOffer: (id: string, decision: "APPROVE" | "REJECT", note?: string) =>
        post<{ id: string; status: T.OfferStatus }>(`/admin/offers/${encodeURIComponent(id)}/review`, { decision, note }),
      brandRequests: (q?: { pending?: boolean; page?: number; limit?: number }) =>
        getAuth<T.Page<T.AdminBrandRequest>>("/admin/brand-requests", { ...q, pending: q?.pending === false ? "false" : "true" }),
      reviewBrandRequest: (id: string, decision: "APPROVE" | "REJECT", note?: string) =>
        post<{ id: string; status: string }>(`/admin/brand-requests/${encodeURIComponent(id)}/review`, { decision, note }),
      orders: (q?: { status?: T.OrderStatus; risk?: "REVIEW" | "APPROVED" | "REJECTED"; cancel?: "REQUESTED"; cod?: "PENDING"; q?: string; page?: number; limit?: number }) =>
        getAuth<T.Page<T.AdminOrderSummary>>("/admin/orders", q as Query),
      order: (number: string) => getAuth<T.AdminOrder>(`/admin/orders/${encodeURIComponent(number)}`),
      updateParcel: (number: string, parcelId: string, update: T.ParcelUpdate) =>
        post<T.AdminOrder>(`/admin/orders/${encodeURIComponent(number)}/parcels/${encodeURIComponent(parcelId)}/status`, update),
      returns: (q?: { status?: T.ReturnStatus; q?: string; page?: number; limit?: number }) =>
        getAuth<T.Page<T.AdminReturn>>("/admin/returns", q as Query),
      returnRequest: (id: string) => getAuth<T.AdminReturn>(`/admin/returns/${encodeURIComponent(id)}`),
      decideReturn: (id: string, decision: "APPROVE" | "REJECT", note?: string) =>
        post<T.AdminReturn>(`/admin/returns/${encodeURIComponent(id)}/decision`, { decision, note }),
      pickedUpReturn: (id: string) => post<T.AdminReturn>(`/admin/returns/${encodeURIComponent(id)}/picked-up`),
      receiveReturn: (id: string, inspection: T.ReturnInspection) =>
        post<T.AdminReturn>(`/admin/returns/${encodeURIComponent(id)}/receive`, inspection),
      refundReturn: (id: string, refund?: { amountFils?: number; note?: string }) =>
        post<T.AdminReturn>(`/admin/returns/${encodeURIComponent(id)}/refund`, refund ?? {}),
      messages: (q?: { channel?: T.NotificationChannel; status?: T.NotificationStatus; q?: string; page?: number; limit?: number }) =>
        getAuth<T.AdminMessages>("/admin/notifications", q as Query),
      /** Sends whatever is waiting now. */
      sendMessagesNow: () => post<{ sent: number; failed: number; retrying: number }>("/admin/notifications/dispatch"),
      retryMessage: (id: string) => post<{ id: string; status: "QUEUED" }>(`/admin/notifications/${encodeURIComponent(id)}/retry`),
      invoices: (q?: { q?: string; kind?: T.InvoiceKind; page?: number; limit?: number }) => getAuth<T.Page<T.TaxInvoice>>("/admin/invoices", q as Query),
      payouts: (q?: { status?: T.PayoutStatus; sellerId?: string; page?: number; limit?: number }) =>
        getAuth<T.AdminPayouts>("/admin/payouts", q as Query),
      payout: (id: string) => getAuth<T.PayoutDetail>(`/admin/payouts/${encodeURIComponent(id)}`),
      generatePayouts: (input?: { sellerId?: string; periodEnd?: string }) =>
        post<{ created: T.Payout[]; skipped: number; periodEnd: string }>("/admin/payouts/generate", input ?? {}),
      approvePayout: (id: string) => post<T.PayoutDetail>(`/admin/payouts/${encodeURIComponent(id)}/approve`),
      payPayout: (id: string, reference?: string) => post<T.PayoutDetail>(`/admin/payouts/${encodeURIComponent(id)}/paid`, { reference }),
      discardPayout: (id: string) => post<{ id: string; discarded: boolean }>(`/admin/payouts/${encodeURIComponent(id)}/discard`),
      /** The bank transfer file, as CSV text. */
      payoutsCsv: (status: "APPROVED" | "PAID" = "APPROVED") => requestText(`/admin/payouts/export${toQueryString({ status })}`),
      decideRisk: (number: string, decision: "approve" | "reject", note?: string) =>
        post<T.AdminOrder>(`/admin/orders/${encodeURIComponent(number)}/risk`, { decision, note }),
      codConfirmation: (number: string, action: "confirm" | "no_answer" | "resend", note?: string) =>
        post<T.AdminOrder>(`/admin/orders/${encodeURIComponent(number)}/cod-confirmation`, { action, note }),
      disputes: (q?: { status?: T.DisputeStatus | "ACTIVE"; q?: string; page?: number; limit?: number }) => getAuth<T.Page<T.AdminDisputeSummary>>("/admin/disputes", q as Query),
      dispute: (number: string) => getAuth<T.AdminDispute>(`/admin/disputes/${encodeURIComponent(number)}`),
      replyDispute: (number: string, body: string, internal = false) => post<T.AdminDispute>(`/admin/disputes/${encodeURIComponent(number)}/messages`, { body, internal }),
      startDisputeReview: (number: string) => post<T.AdminDispute>(`/admin/disputes/${encodeURIComponent(number)}/status`, { status: "UNDER_REVIEW" }),
      resolveDispute: (number: string, input: T.DisputeResolution) => post<T.AdminDispute>(`/admin/disputes/${encodeURIComponent(number)}/resolve`, input),
      setProductImages: (slug: string, urls: string[]) => put<{ slug: string; images: string[] }>(`/admin/products/${encodeURIComponent(slug)}/images`, { urls }),
      setBrandLogo: (slug: string, url: string | null) => put<{ slug: string; logoUrl: string | null }>(`/admin/brands/${encodeURIComponent(slug)}/logo`, { url }),
      coupons: () => getAuth<T.Coupon[]>("/admin/coupons"),
      createCoupon: (input: T.CouponInput) => post<T.Coupon>("/admin/coupons", input),
      updateCoupon: (id: string, input: T.CouponInput) => patch<T.Coupon>(`/admin/coupons/${encodeURIComponent(id)}`, input),
      deleteCoupon: (id: string) => del<{ ok: boolean }>(`/admin/coupons/${encodeURIComponent(id)}`),
      banners: () => getAuth<T.Banner[]>("/admin/banners"),
      createBanner: (input: T.BannerInput) => post<T.Banner>("/admin/banners", input),
      updateBanner: (id: string, input: T.BannerInput) => patch<T.Banner>(`/admin/banners/${encodeURIComponent(id)}`, input),
      deleteBanner: (id: string) => del<{ ok: boolean }>(`/admin/banners/${encodeURIComponent(id)}`),
      blocklist: () => getAuth<T.BlockListEntry[]>("/admin/fraud/blocklist"),
      block: (input: T.BlockListInput) => post<T.BlockListEntry>("/admin/fraud/blocklist", input),
      unblock: (id: string) => del<{ ok: boolean }>(`/admin/fraud/blocklist/${encodeURIComponent(id)}`),
      courierQuote: (number: string, parcelId: string) =>
        getAuth<{ courier: string; rates: T.CourierRate[] }>(`/admin/orders/${encodeURIComponent(number)}/parcels/${encodeURIComponent(parcelId)}/courier-quote`),
      bookCourier: (number: string, parcelId: string, service: "STANDARD" | "EXPRESS") =>
        post<T.AdminOrder>(`/admin/orders/${encodeURIComponent(number)}/parcels/${encodeURIComponent(parcelId)}/book-courier`, { service }),
      shipments: (q?: { status?: T.ShipmentStatus; attention?: boolean; q?: string; page?: number; limit?: number }) =>
        getAuth<T.Page<T.ShipmentSummary>>("/admin/shipments", { ...q, attention: q?.attention ? "1" : undefined } as Query),
      shipment: (id: string) => getAuth<T.ShipmentDetail>(`/admin/shipments/${encodeURIComponent(id)}`),
      shipmentLabel: (id: string) => requestBlob(`/admin/shipments/${encodeURIComponent(id)}/label`),
      simulateShipment: (id: string, status: Exclude<T.ShipmentStatus, "BOOKED" | "CANCELLED">) =>
        post<T.ShipmentDetail>(`/admin/shipments/${encodeURIComponent(id)}/simulate`, { status }),
      codOverview: () => getAuth<{ couriers: T.CodCourier[] }>("/admin/courier/cod"),
      recordCash: (input: { shipmentIds: string[]; receivedFils: number; reference?: string; note?: string }) =>
        post<T.CodRemittance>("/admin/courier/remittances", input),
      cashHistory: (q?: { page?: number; limit?: number }) => getAuth<T.Page<T.CodRemittance>>("/admin/courier/remittances", q as Query),
      cancelOrder: (number: string, reason: T.CancelReason) => post<T.AdminOrder>(`/admin/orders/${encodeURIComponent(number)}/cancel`, reason),
      decideCancellation: (number: string, decision: "approve" | "reject", note?: string) =>
        post<T.AdminOrder>(`/admin/orders/${encodeURIComponent(number)}/cancellation`, { decision, note }),
    },

    uploads: {
      image(file: Blob, filename = "image") {
        const form = new FormData();
        form.append("file", file, filename);
        return request<T.UploadedImage>("POST", "/uploads/images", form);
      },
    },
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return { message: text.slice(0, 200) };
  }
}
