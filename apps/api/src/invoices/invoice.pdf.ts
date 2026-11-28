import PDFDocument from "pdfkit";

/** One row on an invoice. Amounts are in fils and include VAT in `grossFils`. */
export interface InvoiceLine {
  description: string;
  quantity: number;
  netFils: number;
  vatFils: number;
  grossFils: number;
}

/** Everything the PDF prints. It is built from the saved invoice, so reprinting never changes it. */
export interface InvoiceDoc {
  number: string;
  kind: "INVOICE" | "CREDIT_NOTE";
  scope: "GOODS" | "SERVICES";
  /** False when the supplier has no TRN: no VAT is shown. */
  taxable: boolean;
  issuedAt: Date;
  orderNumber: string;
  /** For a credit note: the invoice it corrects. */
  parentNumber: string | null;
  supplier: { name: string; trn: string | null; address: string };
  customer: { name: string; address: string };
  /** Athleap as the marketplace the order was placed on. */
  marketplace: { name: string; trn: string | null };
  lines: InvoiceLine[];
  netFils: number;
  vatFils: number;
  grossFils: number;
}

export function documentTitle(d: Pick<InvoiceDoc, "kind" | "taxable">): string {
  if (d.kind === "CREDIT_NOTE") return d.taxable ? "TAX CREDIT NOTE" : "CREDIT NOTE";
  return d.taxable ? "TAX INVOICE" : "INVOICE";
}

const money = (fils: number) => (fils / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** The built-in PDF fonts only cover Latin-1; anything else (such as Arabic) would print as junk. */
const latin = (s: string) => s.replace(/[^ -ÿ]/g, "?");
const date = (d: Date) => d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Dubai" });

const INK = "#111111";
const MUTED = "#6b6b6b";
const RULE = "#d9d6cc";
const LEFT = 48;
const WIDTH = 499; // A4 (595pt) minus 48pt margins

export function renderInvoicePdf(d: InvoiceDoc): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const title = documentTitle(d);
    const doc = new PDFDocument({ size: "A4", margin: LEFT, info: { Title: `${title} ${d.number}`, Author: d.supplier.name } });
    const chunks: Buffer[] = [];
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    // ── header: supplier on the left, document title on the right
    doc.fillColor(INK).font("Helvetica-Bold").fontSize(18).text(latin(d.supplier.name), LEFT, 48, { width: 300 });
    doc.font("Helvetica-Bold").fontSize(20).text(title, LEFT + 250, 48, { width: WIDTH - 250, align: "right" });
    doc.moveDown(0.2);
    const afterHeader = Math.max(doc.y, 84);

    // ── supplier + document details
    let y = afterHeader + 8;
    doc.font("Helvetica").fontSize(9).fillColor(MUTED).text(latin(d.supplier.address), LEFT, y, { width: 260 });
    doc.fillColor(INK).font("Helvetica-Bold").text(d.supplier.trn ? `TRN: ${d.supplier.trn}` : "Not registered for VAT", LEFT, doc.y + 2, { width: 260 });
    const supplierEnd = doc.y;

    const meta: [string, string][] = [
      [d.kind === "CREDIT_NOTE" ? "Credit note no." : "Invoice no.", d.number],
      ["Date", date(d.issuedAt)],
      ["Order", d.orderNumber],
      ...(d.parentNumber ? ([["Corrects invoice", d.parentNumber]] as [string, string][]) : []),
    ];
    let my = y;
    for (const [k, v] of meta) {
      doc.font("Helvetica").fontSize(9).fillColor(MUTED).text(k, LEFT + 300, my, { width: 80 });
      doc.font("Helvetica-Bold").fillColor(INK).text(v, LEFT + 380, my, { width: WIDTH - 380, align: "right" });
      my += 15;
    }

    // ── customer
    y = Math.max(supplierEnd, my) + 18;
    doc.font("Helvetica").fontSize(8).fillColor(MUTED).text(d.kind === "CREDIT_NOTE" ? "CREDIT TO" : "BILL TO", LEFT, y);
    doc.font("Helvetica-Bold").fontSize(10).fillColor(INK).text(latin(d.customer.name), LEFT, y + 12, { width: 300 });
    doc.font("Helvetica").fontSize(9).fillColor(MUTED).text(latin(d.customer.address), LEFT, doc.y + 1, { width: 300 });
    y = doc.y + 22;

    // ── table
    const cols = d.taxable
      ? [
          { key: "description", label: "Description", w: 183, align: "left" as const },
          { key: "quantity", label: "Qty", w: 32, align: "right" as const },
          { key: "unit", label: "Unit price\n(excl. VAT)", w: 62, align: "right" as const },
          { key: "net", label: "Amount\n(excl. VAT)", w: 66, align: "right" as const },
          { key: "vat", label: "VAT 5%", w: 52, align: "right" as const },
          { key: "gross", label: "Total\n(incl. VAT)", w: 104, align: "right" as const },
        ]
      : [
          { key: "description", label: "Description", w: 303, align: "left" as const },
          { key: "quantity", label: "Qty", w: 40, align: "right" as const },
          { key: "unit", label: "Unit price", w: 76, align: "right" as const },
          { key: "gross", label: "Total", w: 80, align: "right" as const },
        ];

    const drawHead = (top: number) => {
      doc.rect(LEFT, top, WIDTH, 28).fill("#f1efe7");
      let x = LEFT;
      doc.font("Helvetica-Bold").fontSize(8).fillColor(INK);
      for (const c of cols) {
        doc.text(c.label, x + 5, top + 6, { width: c.w - 10, align: c.align });
        x += c.w;
      }
      return top + 28;
    };
    y = drawHead(y);

    const cell = (l: InvoiceLine, key: string): string => {
      switch (key) {
        case "description":
          return latin(l.description);
        case "quantity":
          return String(l.quantity);
        case "unit":
          return money((d.taxable ? l.netFils : l.grossFils) / l.quantity);
        case "net":
          return money(l.netFils);
        case "vat":
          return money(l.vatFils);
        default:
          return money(l.grossFils);
      }
    };

    doc.font("Helvetica").fontSize(9);
    for (const l of d.lines) {
      const text = cols.map((c) => cell(l, c.key));
      const h = Math.max(...cols.map((c, i) => doc.heightOfString(text[i]!, { width: c.w - 10 }))) + 12;
      if (y + h > 720) {
        doc.addPage();
        y = drawHead(48);
        doc.font("Helvetica").fontSize(9);
      }
      let x = LEFT;
      doc.fillColor(INK);
      cols.forEach((c, i) => {
        doc.text(text[i]!, x + 5, y + 6, { width: c.w - 10, align: c.align });
        x += c.w;
      });
      y += h;
      doc.moveTo(LEFT, y).lineTo(LEFT + WIDTH, y).lineWidth(0.5).strokeColor(RULE).stroke();
    }

    // ── totals
    if (y + 90 > 760) {
      doc.addPage();
      y = 48;
    }
    y += 14;
    const row = (label: string, value: string, bold = false) => {
      doc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(bold ? 11 : 9).fillColor(INK);
      doc.text(label, LEFT + 250, y, { width: 150 });
      doc.text(value, LEFT + 400, y, { width: WIDTH - 400, align: "right" });
      y += bold ? 20 : 15;
    };
    if (d.taxable) {
      row("Total excluding VAT", money(d.netFils));
      row("VAT (5%)", money(d.vatFils));
    }
    doc.moveTo(LEFT + 250, y - 2).lineTo(LEFT + WIDTH, y - 2).lineWidth(0.8).strokeColor(INK).stroke();
    y += 4;
    row(d.kind === "CREDIT_NOTE" ? "Total credited (AED)" : d.taxable ? "Total incl. VAT (AED)" : "Total (AED)", money(d.grossFils), true);

    // ── notes
    doc.font("Helvetica").fontSize(8).fillColor(MUTED);
    const notes: string[] = [];
    if (!d.taxable) notes.push("The supplier is not registered for VAT, so no VAT is charged on this document.");
    if (d.kind === "CREDIT_NOTE") notes.push(`This credit note reduces invoice ${d.parentNumber ?? ""} for the items returned. The amount is refunded to the customer.`);
    if (d.scope === "GOODS" && d.marketplace.name !== d.supplier.name) {
      notes.push(`Sold through the ${latin(d.marketplace.name)} marketplace${d.marketplace.trn ? ` (TRN ${d.marketplace.trn})` : ""}.`);
    }
    notes.push("All amounts are in UAE dirhams (AED).");
    doc.text(notes.join("\n"), LEFT, Math.max(y + 18, doc.y), { width: WIDTH, lineGap: 3 });

    doc.end();
  });
}
