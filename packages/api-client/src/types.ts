// Shapes of what the Athleap API sends and accepts. Prices are integer fils (100 fils = AED 1).

export type Gender = "MEN" | "WOMEN" | "KIDS" | "UNISEX";
export type PaymentMethod = "CARD" | "UPI" | "PAY_LATER" | "CASH_ON_DELIVERY";
export type OfferStatus = "PENDING_REVIEW" | "ACTIVE" | "PAUSED" | "REJECTED";
export type SellerStatus = "PENDING" | "APPROVED" | "SUSPENDED" | "REJECTED";

export interface Page<T> {
  total: number;
  page: number;
  limit: number;
  items: T[];
}

// ───────────── auth ─────────────

export interface Tokens {
  accessToken: string;
  refreshToken: string;
  /** Seconds until the access token expires. */
  expiresIn: number;
}

export interface Me {
  id: string;
  phone: string;
  email: string | null;
  name: string | null;
  role: "CUSTOMER" | "SELLER_STAFF" | "ADMIN";
  hasPassword: boolean;
  /** Which channels order updates arrive on. */
  notifications: NotificationPrefs;
  sellers: { id: string; slug: string; businessName: string; status: SellerStatus; role: string }[];
}

export interface SignedIn extends Tokens {
  isNewUser: boolean;
  user: Me;
}

// ───────────── catalog ─────────────

export interface Brand {
  slug: string;
  name: string;
  tagline: string | null;
  logoUrl: string | null;
  productCount: number;
}

export interface Category {
  slug: string;
  name: string;
  parentSlug: string | null;
  productCount: number;
}

export interface ProductSummary {
  slug: string;
  title: string;
  gender: Gender;
  brand: { slug: string; name: string };
  category: { slug: string; name: string };
  images: string[];
  colour: string | null;
  priceFils: number;
  wasPriceFils: number | null;
  buyBoxSeller: string;
  sellerCount: number;
  express: boolean;
  sizesInStock: string[];
}

export interface PublicOffer {
  offerId: string;
  seller: { slug: string; name: string; isLooma: boolean; rating: number | null };
  priceFils: number;
  wasPriceFils: number | null;
  available: number;
  express: boolean;
}

export interface ProductDetail {
  slug: string;
  title: string;
  description: string | null;
  gender: Gender;
  brand: { slug: string; name: string };
  category: { slug: string; name: string };
  images: string[];
  sizeChart: unknown;
  buyBox: PublicOffer | null;
  variants: {
    variantId: string;
    sku: string;
    colour: string;
    size: string;
    inStock: boolean;
    buyBox: PublicOffer | null;
    offers: PublicOffer[];
  }[];
}

export interface SellerProfile {
  slug: string;
  name: string;
  isLooma: boolean;
  rating: number | null;
  productCount: number;
}

export interface ProductQuery {
  q?: string;
  gender?: string[];
  category?: string[];
  brand?: string[];
  seller?: string[];
  size?: string[];
  slug?: string[];
  /** AED */
  minPrice?: number;
  maxPrice?: number;
  sale?: boolean;
  express?: boolean;
  sort?: "relevance" | "newest" | "price_asc" | "price_desc";
  page?: number;
  limit?: number;
}

export interface SearchResult extends Page<ProductSummary> {
  engine: "meilisearch" | "database";
  facets: Record<string, Record<string, number>>;
}

// ───────────── cart, wishlist, addresses, orders ─────────────

export interface CartLine {
  offerId: string;
  quantity: number;
  available: number;
  issue: "UNAVAILABLE" | "LOW_STOCK" | null;
  priceFils: number;
  wasPriceFils: number | null;
  lineTotalFils: number;
  express: boolean;
  seller: { slug: string; name: string; isLooma: boolean };
  product: { slug: string; title: string; brand: string; category: string; colour: string; size: string; image: string | null };
}

export interface Cart {
  lines: CartLine[];
  itemCount: number;
  subtotalFils: number;
  hasIssues: boolean;
}

export interface WishlistCard {
  slug: string;
  title: string;
  brand: { slug: string; name: string };
  image: string | null;
  colour: string | null;
  inStock: boolean;
  priceFils: number | null;
  wasPriceFils: number | null;
  savedAt: string;
}

export interface Address {
  id: string;
  label: string | null;
  fullName: string;
  phone: string;
  emirate: string;
  area: string;
  building: string;
  flat: string | null;
  latitude: number | null;
  longitude: number | null;
  isDefault: boolean;
}

export interface NewAddress {
  label?: string | null;
  fullName: string;
  phone: string;
  emirate: string;
  area: string;
  building: string;
  flat?: string | null;
  isDefault?: boolean;
}

/** Why an order is being cancelled. Customers and staff choose from different lists: see cancelReasonsFor in @looma/shared. */
export interface CancelReason {
  category: string;
  issue: string;
  description: string;
}

export interface OrderCancellation {
  /** REQUESTED = a customer asked and staff have not decided yet. */
  status: "REQUESTED" | "APPROVED" | "REJECTED";
  source: "CUSTOMER" | "ADMIN";
  /** Empty when staff cancelled: their category and issue are internal. */
  category: string | null;
  issue: string | null;
  description: string;
  decisionNote: string | null;
  requestedAt: string;
  decidedAt: string | null;
}

export interface AccountSummary {
  id: string;
  name: string | null;
  phone: string;
  email: string | null;
  role: string;
}

export interface Order {
  number: string;
  status: string;
  paymentMethod: PaymentMethod;
  subtotalFils: number;
  cancellation?: OrderCancellation | null;
  /** PENDING: a cash on delivery order the customer still has to confirm with the text message code. */
  codConfirmation?: "NOT_REQUIRED" | "PENDING" | "CONFIRMED";
  discountFils: number;
  /** The coupon that gave the discount, if any. */
  couponCode?: string | null;
  deliveryFeeFils: number;
  codFeeFils: number;
  totalFils: number;
  vatFils: number;
  createdAt: string;
  placedAt: string | null;
  /** Held by the fraud rules while staff check it. */
  underReview: boolean;
  paymentExpiresAt: string | null;
  address: { fullName: string; phone: string; emirate: string; area: string; building: string; flat: string | null };
  parcels: {
    seller: { slug: string; name: string; isLooma: boolean };
    status: string;
    subtotalFils: number;
    carrier: string | null;
    trackingNumber: string | null;
    shippedAt: string | null;
    deliveredAt: string | null;
    /** Set while a delivered parcel can still be returned. */
    returnableUntil: string | null;
    items: { offerId: string; title: string; unitPriceFils: number; quantity: number; lineTotalFils: number; returnableQuantity: number }[];
  }[];
  history: { status: string; note: string | null; at: string }[];
}

export interface OrderSummary {
  number: string;
  status: string;
  totalFils: number;
  createdAt: string;
  itemCount: number;
  titles: string[];
}

// ───────────── seller centre ─────────────

export interface SellerAccount {
  slug: string;
  businessName: string;
  status: SellerStatus;
  isLooma: boolean;
  commissionBps: number;
  tradeLicenceNo: string | null;
  vatNumber: string | null;
  address: string | null;
  bankName: string | null;
  iban: string | null;
  role: string;
  offerCounts?: Partial<Record<OfferStatus, number>>;
  brandAuthorisations?: { id: string; brand: { slug: string; name: string }; status: "APPROVED" | "PENDING"; evidenceUrl: string | null }[];
}

export interface SellerApplication {
  businessName: string;
  tradeLicenceNo: string;
  vatNumber?: string;
  /** Printed on tax invoices. */
  address?: string;
  bankName?: string;
  iban?: string;
}

export interface SellerOffer {
  id: string;
  status: OfferStatus;
  priceFils: number;
  wasPriceFils: number | null;
  stock: number;
  reserved: number;
  express: boolean;
  sku: string;
  colour: string;
  size: string;
  product: { slug: string; title: string; brand: string };
  updatedAt: string;
}

export interface CatalogVariant {
  sku: string;
  barcode: string | null;
  colour: string;
  size: string;
  product: { slug: string; title: string; brand: string };
  myOffer: { id: string; status: OfferStatus; priceFils: number; stock: number } | null;
}

export interface BulkResult {
  total: number;
  created: number;
  updated: number;
  failed: number;
  errors: { row: number; sku: string; error: string }[];
}

export interface OfferPatch {
  priceFils?: number;
  wasPriceFils?: number | null;
  stock?: number;
  express?: boolean;
  status?: "ACTIVE" | "PAUSED";
}

export interface UploadedImage {
  id: string;
  url: string;
  sizes: { width: number; height: number; url: string }[];
}

// ───────────── admin ─────────────

export type OrderStatus =
  | "PENDING_PAYMENT"
  | "PLACED"
  | "CONFIRMED"
  | "PARTIALLY_SHIPPED"
  | "SHIPPED"
  | "DELIVERED"
  | "CANCELLED"
  | "REFUNDED";
export type ParcelStatus = "PENDING" | "ACCEPTED" | "PACKED" | "SHIPPED" | "DELIVERED" | "CANCELLED" | "RETURNED";

export interface AdminStats {
  pending: { sellers: number; listings: number; brandRequests: number; returns: number; heldOrders: number; courierAttention: number; cancelRequests: number; codToConfirm: number; disputes: number };
  orders: Partial<Record<OrderStatus, number>>;
  ordersToday: number;
  salesFils: number;
  salesOrders: number;
}

export interface AdminSeller {
  id: string;
  slug: string;
  businessName: string;
  tradeLicenceNo: string | null;
  vatNumber: string | null;
  status: SellerStatus;
  commissionBps: number;
  offerCount: number;
  createdAt: string;
}

export interface AdminOffer {
  id: string;
  status: OfferStatus;
  priceFils: number;
  wasPriceFils: number | null;
  stock: number;
  express: boolean;
  sku: string;
  size: string;
  colour: string;
  product: { slug: string; title: string };
  brand: { slug: string; name: string };
  seller: { slug: string; businessName: string; status: SellerStatus };
  createdAt: string;
}

export interface AdminBrandRequest {
  id: string;
  brand: { slug: string; name: string };
  seller: { id: string; slug: string; businessName: string };
  evidenceUrl: string | null;
  approvedAt: string | null;
}

export interface AdminOrderSummary {
  number: string;
  status: OrderStatus;
  paymentMethod: PaymentMethod;
  riskStatus: RiskStatus;
  cancelRequested: boolean;
  codPending: boolean;
  totalFils: number;
  createdAt: string;
  customer: { name: string; phone: string; emirate: string };
  sellers: string[];
  parcels: ParcelStatus[];
}

export type RiskStatus = "CLEAR" | "REVIEW" | "APPROVED" | "REJECTED";

export interface BlockListEntry {
  id: string;
  kind: "PHONE" | "ADDRESS";
  value: string;
  reason: string | null;
  createdAt: string;
}

export type DisputeStatus = "OPEN" | "UNDER_REVIEW" | "RESOLVED" | "REJECTED";

export interface DisputeMessage {
  id: string;
  from: "CUSTOMER" | "STAFF";
  body: string;
  internal: boolean;
  at: string;
  /** Staff view only. */
  author?: string;
}

export interface Dispute {
  number: string;
  orderNumber: string;
  category: string;
  description: string;
  status: DisputeStatus;
  outcome: string | null;
  refundFils: number;
  resolutionNote: string | null;
  createdAt: string;
  resolvedAt: string | null;
  messages: DisputeMessage[];
}

export interface AdminDispute extends Dispute {
  customer: { id: string; name: string | null; phone: string; email: string | null };
  assignedTo: { id: string; name: string | null; phone: string } | null;
  resolvedBy: { id: string; name: string | null; phone: string } | null;
  order: { number: string; status: string; paymentMethod: string; totalFils: number };
  /** What is left to refund on the order's payment. */
  refundableFils: number;
}

export interface AdminDisputeSummary {
  number: string;
  orderNumber: string;
  category: string;
  status: DisputeStatus;
  outcome: string | null;
  customer: { name: string | null; phone: string };
  messages: number;
  createdAt: string;
}

export interface DisputeResolution {
  outcome: "REFUND" | "PARTIAL_REFUND" | "REPLACEMENT" | "NO_ACTION";
  /** For a partial refund, in AED. */
  refundAed?: number;
  note: string;
}

export interface Coupon {
  id: string;
  /** Every order that ever used this coupon, cancelled ones included. Coupons with orders cannot be deleted. */
  orderCount: number;
  code: string;
  description: string | null;
  type: "PERCENT" | "FIXED";
  /** Percent (1-100), or fils for a fixed coupon. */
  value: number;
  maxDiscountFils: number | null;
  minSubtotalFils: number | null;
  maxUses: number | null;
  perUserLimit: number | null;
  usedCount: number;
  startsAt: string | null;
  endsAt: string | null;
  isActive: boolean;
  createdAt: string;
}

/** Money fields are typed in AED; a FIXED value is AED too. */
export interface CouponInput {
  code?: string;
  description?: string | null;
  type?: "PERCENT" | "FIXED";
  value?: number;
  maxDiscountAed?: number | null;
  minSubtotalAed?: number | null;
  maxUses?: number | null;
  perUserLimit?: number | null;
  startsAt?: string | null;
  endsAt?: string | null;
  isActive?: boolean;
}

export interface CouponCheck {
  code: string;
  description: string | null;
  discountFils: number;
}

export type BannerPlacement = "HERO" | "STRIP";

export interface PublicBanner {
  id: string;
  title: string;
  subtitle: string | null;
  imageUrl: string | null;
  linkUrl: string | null;
  linkLabel: string | null;
  placement: BannerPlacement;
}

export interface Banner extends PublicBanner {
  sortOrder: number;
  isActive: boolean;
  startsAt: string | null;
  endsAt: string | null;
}

export interface BannerInput {
  title?: string;
  subtitle?: string | null;
  imageUrl?: string | null;
  linkUrl?: string | null;
  linkLabel?: string | null;
  placement?: BannerPlacement;
  sortOrder?: number;
  isActive?: boolean;
  startsAt?: string | null;
  endsAt?: string | null;
}

export type BlockListInput =
  | { kind: "PHONE"; phone: string; reason?: string }
  | { kind: "ADDRESS"; emirate: string; area: string; building: string; flat: string; reason?: string };

export type ShipmentStatus =
  | "BOOKED" | "PICKED_UP" | "IN_TRANSIT" | "OUT_FOR_DELIVERY" | "FAILED_ATTEMPT" | "DELIVERED" | "RETURNING" | "RETURNED" | "CANCELLED";

export interface ShipmentEvent {
  status: ShipmentStatus;
  note: string | null;
  location: string | null;
  at: string;
}

/** A parcel booked with a courier, as staff see it. */
export interface Shipment {
  id: string;
  courierName: string;
  service: "STANDARD" | "EXPRESS";
  trackingNumber: string;
  status: ShipmentStatus;
  feeFils: number;
  codAmountFils: number;
  codCollectedFils: number | null;
  attempts: number;
  etaDays: number | null;
  deliveredAt: string | null;
  cashHandedOver: boolean;
  events: ShipmentEvent[];
  /** The demo courier can be driven by hand. */
  canSimulate: boolean;
}

export interface ShipmentDetail extends Shipment {
  orderNumber: string;
  parcelId: string;
  seller: string;
}

export interface ShipmentSummary {
  id: string;
  trackingNumber: string;
  courierName: string;
  service: string;
  status: ShipmentStatus;
  attempts: number;
  codAmountFils: number;
  feeFils: number;
  createdAt: string;
  orderNumber: string;
  seller: string;
  customer: { name: string; emirate: string };
}

export interface CourierRate {
  service: "STANDARD" | "EXPRESS";
  feeFils: number;
  etaDays: number;
}

export interface CodCourier {
  courier: string;
  courierName: string;
  /** Collected from customers, not yet handed to Athleap. */
  awaitingFils: number;
  awaiting: { id: string; trackingNumber: string; orderNumber: string; collectedFils: number; deliveredAt: string | null }[];
  /** Still with the courier, not yet collected. */
  onRoadFils: number;
  onRoadCount: number;
}

export interface CodRemittance {
  id: string;
  courierName: string;
  parcels: number;
  expectedFils: number;
  receivedFils: number;
  differenceFils: number;
  reference: string | null;
  note: string | null;
  createdAt: string;
}

/** What a customer sees of their parcels' journeys. */
/** Which ways to pay online are switched on. `sandbox` means the payment provider is a stand-in. */
export interface PaymentOptions {
  card: boolean;
  upi: boolean;
  sandbox: boolean;
  aedToInr: number;
}

export interface PaymentSession {
  orderNumber: string;
  method: "CARD" | "UPI";
  status: "PENDING" | "PAID" | "EXPIRED";
  amountFils: number;
  expiresAt: string | null;
  failureReason: string | null;
  card: { brand: string; last4: string } | null;
  upi: { uri: string; qrDataUrl: string; amountPaise: number; vpa: string; rate: number } | null;
  sandbox: boolean;
}

export interface CardInput {
  number: string;
  expMonth: number;
  expYear: number;
  cvc: string;
  name: string;
}

export interface OrderTracking {
  parcels: {
    seller: { slug: string; name: string; isLooma: boolean };
    status: string;
    shipment: {
      courierName: string;
      trackingNumber: string;
      status: ShipmentStatus;
      etaDays: number | null;
      events: ShipmentEvent[];
    } | null;
  }[];
}

export interface AdminOrder extends Omit<Order, "parcels"> {
  risk: { status: RiskStatus; reasons: { code: string; label: string }[] };
  customer: { id: string; name: string | null; phone: string; email: string | null };
  /** Cash on delivery confirmation progress. Null for orders that never needed it. */
  cod: { status: "PENDING" | "CONFIRMED"; codesSent: number; wrongCodes: number; callAttempts: number; confirmedAt: string | null; confirmedVia: string | null } | null;
  /** Who asked for the cancellation and who decided it, with their account details. */
  cancellation: (Omit<OrderCancellation, "category" | "issue"> & { category: string; issue: string; requestedBy: AccountSummary; decidedBy: AccountSummary | null }) | null;
  payments: { method: PaymentMethod; status: string; amountFils: number }[];
  parcels: (Order["parcels"][number] & { id: string; shipment: Shipment | null })[];
}

export interface ParcelUpdate {
  status: "ACCEPTED" | "PACKED" | "SHIPPED" | "DELIVERED";
  carrier?: string;
  trackingNumber?: string;
}

// ───────────── returns and refunds ─────────────

export type ReturnStatus = "REQUESTED" | "APPROVED" | "PICKED_UP" | "RECEIVED" | "REFUNDED" | "REJECTED";
export type ReturnReason = "WRONG_ITEM" | "DEFECTIVE" | "SIZE_FIT" | "NOT_AS_DESCRIBED" | "CHANGED_MIND" | "OTHER";

export interface ReturnRequest {
  id: string;
  orderNumber: string;
  seller: string;
  status: ReturnStatus;
  reason: ReturnReason;
  note: string | null;
  /** Looma's reason when a request is rejected. */
  decisionNote: string | null;
  createdAt: string;
  /** `acceptedQuantity` is filled in once Looma has checked the items. */
  items: { title: string; quantity: number; acceptedQuantity: number | null }[];
  refundFils: number;
}

export interface NewReturn {
  orderNumber: string;
  reason: ReturnReason;
  note?: string;
  items: { offerId: string; quantity: number }[];
}

export interface AdminReturn extends Omit<ReturnRequest, "items"> {
  inspectionNote: string | null;
  receivedAt: string | null;
  customer: { name: string | null; phone: string };
  sellerSlug: string;
  /** What the accepted items are worth. */
  dueFils: number;
  items: { id: string; title: string; unitPriceFils: number; quantity: number; acceptedQuantity: number | null; restock: boolean }[];
  refunds: { id: string; amountFils: number; status: string; reason: string | null; completedAt: string | null }[];
}

export interface ReturnInspection {
  items: { returnItemId: string; acceptedQuantity: number; restock: boolean }[];
  note?: string;
}

// ───────────────────────────── seller payouts ─────────────────────────────

export type PayoutStatus = "DRAFT" | "APPROVED" | "PAID";

/** A seller's statement. net = gross - commission - refunds + commissionBack. */
export interface Payout {
  id: string;
  seller: { id: string; slug: string; businessName: string; bankName: string | null; iban: string | null };
  periodStart: string;
  periodEnd: string;
  grossFils: number;
  commissionFils: number;
  refundsFils: number;
  commissionBackFils: number;
  netFils: number;
  status: PayoutStatus;
  reference: string | null;
  approvedAt: string | null;
  paidAt: string | null;
  createdAt: string;
  parcelCount: number;
  returnCount: number;
}

export interface PayoutDetail extends Payout {
  sales: { orderNumber: string; deliveredAt: string | null; subtotalFils: number; commissionFils: number }[];
  refunds: { returnId: string; orderNumber: string; refundedFils: number; commissionBackFils: number }[];
}

export interface PayoutTotals {
  grossFils: number;
  commissionFils: number;
  refundsFils: number;
  commissionBackFils: number;
  netFils: number;
}

/** The seller's own list, with what the next statement would hold. */
export interface MyPayouts extends Page<Payout> {
  upcoming: PayoutTotals & { parcelCount: number };
}

/** The admin list, with the amount and count in each status. */
export interface AdminPayouts extends Page<Payout> {
  totals: Partial<Record<PayoutStatus, { count: number; netFils: number }>>;
}

// ───────────────────────────── tax invoices ─────────────────────────────

export type InvoiceKind = "INVOICE" | "CREDIT_NOTE";

export interface TaxInvoice {
  id: string;
  /** e.g. INV-2026-000042, or CN-2026-000007 for a credit note. */
  number: string;
  kind: InvoiceKind;
  /** GOODS: a seller's items. SERVICES: Athleap's delivery and cash on delivery fees. */
  scope: "GOODS" | "SERVICES";
  /** False when the supplier has no TRN: a plain invoice with no VAT. */
  taxable: boolean;
  orderNumber: string;
  supplierName: string;
  supplierTrn: string | null;
  /** For a credit note, the invoice it corrects. */
  parentNumber: string | null;
  issuedAt: string;
  netFils: number;
  vatFils: number;
  grossFils: number;
}

export interface TaxInvoiceDetail extends TaxInvoice {
  supplierAddress: string;
  customerName: string;
  customerAddress: string;
  lines: { description: string; quantity: number; netFils: number; vatFils: number; grossFils: number }[];
}

// ───────────────────────────── messages ─────────────────────────────

export interface NotificationPrefs {
  sms: boolean;
  email: boolean;
  /** WhatsApp is sent only after the customer switches it on. */
  whatsapp: boolean;
}

export type NotificationChannel = "SMS" | "EMAIL" | "WHATSAPP";
export type NotificationStatus = "QUEUED" | "SENT" | "FAILED";

/** A message the platform has sent or is about to send. */
export interface PlatformMessage {
  id: string;
  channel: NotificationChannel;
  /** Phone number or email address. */
  to: string;
  template: string;
  subject: string | null;
  body: string;
  orderNumber: string | null;
  status: NotificationStatus;
  attempts: number;
  lastError: string | null;
  createdAt: string;
  sentAt: string | null;
}

export interface AdminMessages extends Page<PlatformMessage> {
  counts: Partial<Record<NotificationStatus, number>>;
}
