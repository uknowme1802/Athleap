import PDFDocument from "pdfkit";

export interface LabelDoc {
  trackingNumber: string;
  courierName: string;
  service: string;
  orderNumber: string;
  from: { name: string; address: string };
  to: { name: string; phone: string; address: string };
  pieces: number;
  /** Cash to collect from the customer, 0 when prepaid. */
  codFils: number;
}

/** The built-in PDF fonts only cover Latin-1; anything else (such as Arabic) would print as junk. */
const latin = (s: string) => s.replace(/[^ -ÿ]/g, "?");
const money = (fils: number) => (fils / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** A 4 x 6 inch shipping label to stick on the parcel. */
export function labelPdf(d: LabelDoc): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const W = 288; // 4 in
    const H = 432; // 6 in
    const M = 16;
    const doc = new PDFDocument({ size: [W, H], margin: M, info: { Title: `Label ${d.trackingNumber}` } });
    const chunks: Buffer[] = [];
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    doc.rect(M / 2, M / 2, W - M, H - M).lineWidth(1.5).stroke("#111111");

    doc.fillColor("#111111").font("Helvetica-Bold").fontSize(13).text(latin(d.courierName), M, M + 4, { width: W - 2 * M - 70 });
    doc.fontSize(11).text(d.service, W - M - 70, M + 5, { width: 70, align: "right" });

    // Tracking number in large type, with a bar strip made from it so the label looks scannable.
    // (A real courier prints its own barcode; this is a stand-in.)
    let y = M + 34;
    doc.fontSize(22).text(d.trackingNumber, M, y, { width: W - 2 * M, align: "center" });
    y += 34;
    let x = M + 20;
    for (const ch of d.trackingNumber) {
      const w = (ch.charCodeAt(0) % 3) + 1;
      doc.rect(x, y, w, 30).fill("#111111");
      x += w + 2;
      if (x > W - M - 20) break;
    }
    y += 44;

    doc.moveTo(M, y).lineTo(W - M, y).lineWidth(0.5).stroke("#999999");
    y += 8;
    doc.fillColor("#6b6b6b").font("Helvetica").fontSize(8).text("DELIVER TO", M, y);
    doc.fillColor("#111111").font("Helvetica-Bold").fontSize(14).text(latin(d.to.name), M, y + 11, { width: W - 2 * M });
    doc.font("Helvetica").fontSize(11).text(latin(d.to.address), M, doc.y + 2, { width: W - 2 * M });
    doc.font("Helvetica-Bold").fontSize(12).text(latin(d.to.phone), M, doc.y + 4);

    y = doc.y + 12;
    doc.moveTo(M, y).lineTo(W - M, y).lineWidth(0.5).stroke("#999999");
    doc.fillColor("#6b6b6b").font("Helvetica").fontSize(8).text("FROM", M, y + 8);
    doc.fillColor("#111111").font("Helvetica").fontSize(10).text(`${latin(d.from.name)}${d.from.address ? ", " + latin(d.from.address) : ""}`, M, y + 19, { width: W - 2 * M });

    doc.fillColor("#6b6b6b").fontSize(8).text(`Order ${d.orderNumber} · ${d.pieces} item${d.pieces === 1 ? "" : "s"}`, M, H - M - 52, { width: W - 2 * M });
    if (d.codFils > 0) {
      doc.rect(M, H - M - 36, W - 2 * M, 30).fill("#111111");
      doc.fillColor("#ffffff").font("Helvetica-Bold").fontSize(14).text(`COLLECT CASH: AED ${money(d.codFils)}`, M, H - M - 28, { width: W - 2 * M, align: "center" });
    } else {
      doc.fillColor("#111111").font("Helvetica-Bold").fontSize(12).text("PREPAID - DO NOT COLLECT CASH", M, H - M - 26, { width: W - 2 * M, align: "center" });
    }
    doc.end();
  });
}
