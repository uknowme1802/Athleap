import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import { InvoiceKind, InvoiceScope, Prisma } from "@prisma/client";
import { vatIncluded } from "@looma/shared";
import { z } from "zod";
import { AppConfig, CONFIG } from "../config";
import { PrismaService } from "../prisma/prisma.service";
import { AuthUser } from "../auth/auth.guard";
import { InvoiceDoc, InvoiceLine, renderInvoicePdf } from "./invoice.pdf";

type Tx = Prisma.TransactionClient;

export const adminInvoicesQuery = z.object({
  q: z.string().trim().max(60).optional(),
  kind: z.enum(["INVOICE", "CREDIT_NOTE"]).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

/** What a line costs and how much VAT is inside it. Prices already include VAT. */
function line(description: string, quantity: number, grossFils: number, taxable: boolean): InvoiceLine {
  const vatFils = taxable ? vatIncluded(grossFils) : 0;
  return { description, quantity, grossFils, vatFils, netFils: grossFils - vatFils };
}

const totalsOf = (lines: InvoiceLine[]) => ({
  netFils: lines.reduce((n, l) => n + l.netFils, 0),
  vatFils: lines.reduce((n, l) => n + l.vatFils, 0),
  grossFils: lines.reduce((n, l) => n + l.grossFils, 0),
});

type InvoiceRow = Prisma.TaxInvoiceGetPayload<{ include: { order: { select: { number: true; userId: true } }; parent: { select: { number: true } } } }>;
const invoiceInclude = { order: { select: { number: true, userId: true } }, parent: { select: { number: true } } } as const;

function summary(i: InvoiceRow) {
  return {
    id: i.id,
    number: i.number,
    kind: i.kind,
    scope: i.scope,
    taxable: i.taxable,
    orderNumber: i.order.number,
    supplierName: i.supplierName,
    supplierTrn: i.supplierTrn,
    parentNumber: i.parent?.number ?? null,
    issuedAt: i.issuedAt,
    netFils: i.netFils,
    vatFils: i.vatFils,
    grossFils: i.grossFils,
  };
}

/**
 * Tax invoices and credit notes.
 *
 * - Each parcel gets an invoice from its seller (or from Athleap for its own stock) when it ships.
 * - Delivery and cash on delivery fees are Athleap's own supply, so they get a separate invoice
 *   from Athleap, issued with the first parcel invoice of the order.
 * - Each completed refund gets a credit note pointing at the invoice it corrects.
 * - A supplier without a TRN cannot charge VAT, so its document is a plain invoice with no VAT.
 *
 * Everything printed is copied in when issued. Numbers run in order with no gaps.
 */
@Injectable()
export class InvoicesService {
  constructor(
    private readonly db: PrismaService,
    @Inject(CONFIG) private readonly cfg: AppConfig,
  ) {}

  // ───────────────────────────── issuing (called inside the caller's transaction) ─────────────────────────────

  /** Makes the invoice for a parcel that has shipped, plus the fees invoice if the order has fees. Safe to call twice. */
  async issueForParcel(tx: Tx, subOrderId: string): Promise<void> {
    const sub = await tx.subOrder.findUniqueOrThrow({ where: { id: subOrderId }, select: { orderId: true } });
    await this.lockOrder(tx, sub.orderId);
    await this.goodsInvoice(tx, subOrderId);
    await this.servicesInvoice(tx, sub.orderId);
  }

  /** Makes the credit note for a completed refund. If the parcel somehow has no invoice yet, that is issued first. */
  async issueCreditNote(tx: Tx, refundId: string): Promise<void> {
    const refund = await tx.refund.findUniqueOrThrow({
      where: { id: refundId },
      include: { return: { include: { subOrder: { select: { id: true, orderId: true } }, items: { include: { orderItem: true } } } } },
    });
    if (!refund.return) return; // refunds that are not for a return have no goods to credit
    const { subOrder } = refund.return;
    await this.lockOrder(tx, subOrder.orderId);
    if (await tx.taxInvoice.findUnique({ where: { refundId } })) return;

    const parent = await this.goodsInvoice(tx, subOrder.id);
    const due = refund.return.items.reduce((n, i) => n + (i.acceptedQuantity ?? 0) * i.orderItem.unitPriceFils, 0);
    const lines =
      refund.amountFils === due
        ? refund.return.items
            .filter((i) => (i.acceptedQuantity ?? 0) > 0)
            .map((i) => line(`Returned: ${i.orderItem.titleSnapshot}`, i.acceptedQuantity!, i.acceptedQuantity! * i.orderItem.unitPriceFils, parent.taxable))
        : [line("Refund for returned items", 1, refund.amountFils, parent.taxable)];

    await tx.taxInvoice.create({
      data: {
        number: await this.nextNumber(tx, "CN"),
        kind: "CREDIT_NOTE",
        scope: "GOODS",
        orderId: parent.orderId,
        refundId,
        parentId: parent.id,
        taxable: parent.taxable,
        supplierName: parent.supplierName,
        supplierTrn: parent.supplierTrn,
        supplierAddress: parent.supplierAddress,
        customerName: parent.customerName,
        customerAddress: parent.customerAddress,
        lines: lines as unknown as Prisma.InputJsonValue,
        ...totalsOf(lines),
        issuedAt: refund.completedAt ?? new Date(),
      },
    });
  }

  /**
   * Fills in anything missing for an order: parcels that shipped before invoices existed, and refunds
   * without a credit note. Runs whenever invoices are listed, so old orders catch up.
   */
  async ensureForOrder(orderId: string): Promise<void> {
    const [parcels, invoices, refunds] = await Promise.all([
      this.db.subOrder.findMany({ where: { orderId, status: { in: ["SHIPPED", "DELIVERED", "RETURNED"] } }, select: { id: true } }),
      this.db.taxInvoice.findMany({ where: { orderId }, select: { subOrderId: true, refundId: true } }),
      this.db.refund.findMany({ where: { status: "COMPLETED", return: { subOrder: { orderId } } }, select: { id: true } }),
    ]);
    const hasParcel = new Set(invoices.map((i) => i.subOrderId));
    const hasRefund = new Set(invoices.map((i) => i.refundId));
    const missingParcels = parcels.filter((p) => !hasParcel.has(p.id));
    const missingRefunds = refunds.filter((r) => !hasRefund.has(r.id));
    if (!missingParcels.length && !missingRefunds.length) return;
    await this.db.$transaction(async (tx) => {
      for (const p of missingParcels) await this.issueForParcel(tx, p.id);
      for (const r of missingRefunds) await this.issueCreditNote(tx, r.id);
    });
  }

  // ───────────────────────────── reading ─────────────────────────────

  async listForOrder(user: AuthUser, number: string) {
    const order = await this.db.order.findFirst({ where: { number, userId: user.id }, select: { id: true } });
    if (!order) throw new NotFoundException("Order not found");
    await this.ensureForOrder(order.id);
    const rows = await this.db.taxInvoice.findMany({ where: { orderId: order.id }, include: invoiceInclude, orderBy: [{ issuedAt: "asc" }, { number: "asc" }] });
    return { items: rows.map(summary) };
  }

  async get(user: AuthUser, id: string) {
    const row = await this.find(user, id);
    return { ...summary(row), supplierAddress: row.supplierAddress, customerName: row.customerName, customerAddress: row.customerAddress, lines: row.lines as unknown as InvoiceLine[] };
  }

  async pdf(user: AuthUser, id: string): Promise<{ filename: string; data: Buffer }> {
    const row = await this.find(user, id);
    const doc: InvoiceDoc = {
      number: row.number,
      kind: row.kind,
      scope: row.scope,
      taxable: row.taxable,
      issuedAt: row.issuedAt,
      orderNumber: row.order.number,
      parentNumber: row.parent?.number ?? null,
      supplier: { name: row.supplierName, trn: row.supplierTrn, address: row.supplierAddress },
      customer: { name: row.customerName, address: row.customerAddress },
      marketplace: { name: this.cfg.PLATFORM_LEGAL_NAME, trn: this.cfg.PLATFORM_TRN ?? null },
      lines: row.lines as unknown as InvoiceLine[],
      netFils: row.netFils,
      vatFils: row.vatFils,
      grossFils: row.grossFils,
    };
    return { filename: `${row.number}.pdf`, data: await renderInvoicePdf(doc) };
  }

  /** Staff see every invoice; customers only the ones on their own orders. */
  private async find(user: AuthUser, id: string): Promise<InvoiceRow> {
    const row = await this.db.taxInvoice.findUnique({ where: { id }, include: invoiceInclude });
    if (!row || (user.role !== "ADMIN" && row.order.userId !== user.id)) throw new NotFoundException("Invoice not found");
    return row;
  }

  async list(q: { q?: string; kind?: InvoiceKind; page: number; limit: number }) {
    const term = q.q?.trim();
    const where: Prisma.TaxInvoiceWhereInput = {
      kind: q.kind,
      ...(term
        ? { OR: [{ number: { contains: term, mode: "insensitive" } }, { order: { number: { contains: term, mode: "insensitive" } } }, { supplierName: { contains: term, mode: "insensitive" } }] }
        : {}),
    };
    const [total, rows] = await Promise.all([
      this.db.taxInvoice.count({ where }),
      this.db.taxInvoice.findMany({ where, include: invoiceInclude, orderBy: [{ issuedAt: "desc" }, { number: "desc" }], skip: (q.page - 1) * q.limit, take: q.limit }),
    ]);
    return { items: rows.map(summary), total, page: q.page, limit: q.limit };
  }

  // ───────────────────────────── internals ─────────────────────────────

  /** One issuer at a time per order, so two requests cannot both make the same invoice. */
  private async lockOrder(tx: Tx, orderId: string) {
    await tx.$queryRaw`SELECT "id" FROM "Order" WHERE "id" = ${orderId} FOR UPDATE`;
  }

  /** The next number in a series, one series per kind and year. Held in the caller's transaction so a failure leaves no gap. */
  private async nextNumber(tx: Tx, prefix: "INV" | "CN"): Promise<string> {
    const year = new Date().getUTCFullYear();
    const rows = await tx.$queryRaw<{ last: number }[]>`
      INSERT INTO "InvoiceCounter" ("key", "last") VALUES (${`${prefix}-${year}`}, 1)
      ON CONFLICT ("key") DO UPDATE SET "last" = "InvoiceCounter"."last" + 1
      RETURNING "last"`;
    return `${prefix}-${year}-${String(rows[0]!.last).padStart(6, "0")}`;
  }

  private async customerOf(tx: Tx, orderId: string) {
    const order = await tx.order.findUniqueOrThrow({ where: { id: orderId }, include: { address: true } });
    const a = order.address;
    return {
      order,
      name: a.fullName,
      address: [a.building, a.flat ? `Flat ${a.flat}` : null, a.area, a.emirate, "United Arab Emirates"].filter(Boolean).join(", "),
    };
  }

  /** The invoice for one parcel, created if it does not exist yet. The caller holds the order lock. */
  private async goodsInvoice(tx: Tx, subOrderId: string) {
    const existing = await tx.taxInvoice.findUnique({ where: { subOrderId } });
    if (existing) return existing;

    const sub = await tx.subOrder.findUniqueOrThrow({ where: { id: subOrderId }, include: { seller: true, items: { orderBy: { id: "asc" } } } });
    const customer = await this.customerOf(tx, sub.orderId);
    const supplier = sub.seller.isLooma
      ? { name: this.cfg.PLATFORM_LEGAL_NAME, trn: this.cfg.PLATFORM_TRN ?? null, address: this.cfg.PLATFORM_ADDRESS }
      : { name: sub.seller.businessName, trn: sub.seller.vatNumber, address: sub.seller.address ?? "United Arab Emirates" };
    const taxable = !!supplier.trn;
    const lines = sub.items.map((i) => line(i.titleSnapshot, i.quantity, i.unitPriceFils * i.quantity, taxable));

    return tx.taxInvoice.create({
      data: {
        number: await this.nextNumber(tx, "INV"),
        kind: "INVOICE",
        scope: "GOODS",
        orderId: sub.orderId,
        subOrderId,
        taxable,
        supplierName: supplier.name,
        supplierTrn: supplier.trn,
        supplierAddress: supplier.address,
        customerName: customer.name,
        customerAddress: customer.address,
        lines: lines as unknown as Prisma.InputJsonValue,
        ...totalsOf(lines),
        issuedAt: sub.shippedAt ?? new Date(),
      },
    });
  }

  /** Athleap's invoice for delivery and cash on delivery fees, if the order has any. */
  private async servicesInvoice(tx: Tx, orderId: string) {
    const customer = await this.customerOf(tx, orderId);
    const { order } = customer;
    if (order.deliveryFeeFils + order.codFeeFils === 0) return;
    if (await tx.taxInvoice.findUnique({ where: { serviceOrderId: orderId } })) return;

    const taxable = !!this.cfg.PLATFORM_TRN;
    const lines = [
      ...(order.deliveryFeeFils > 0 ? [line("Delivery fee", 1, order.deliveryFeeFils, taxable)] : []),
      ...(order.codFeeFils > 0 ? [line("Cash on delivery fee", 1, order.codFeeFils, taxable)] : []),
    ];
    await tx.taxInvoice.create({
      data: {
        number: await this.nextNumber(tx, "INV"),
        kind: "INVOICE",
        scope: "SERVICES" satisfies InvoiceScope,
        orderId,
        serviceOrderId: orderId,
        taxable,
        supplierName: this.cfg.PLATFORM_LEGAL_NAME,
        supplierTrn: this.cfg.PLATFORM_TRN ?? null,
        supplierAddress: this.cfg.PLATFORM_ADDRESS,
        customerName: customer.name,
        customerAddress: customer.address,
        lines: lines as unknown as Prisma.InputJsonValue,
        ...totalsOf(lines),
        issuedAt: new Date(),
      },
    });
  }
}
