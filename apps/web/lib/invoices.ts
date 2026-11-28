import { api } from "@/lib/api";

/** Which kind of document this is, in plain words. */
export function invoiceTitle(i: { kind: "INVOICE" | "CREDIT_NOTE"; taxable: boolean }): string {
  if (i.kind === "CREDIT_NOTE") return i.taxable ? "Tax credit note" : "Credit note";
  return i.taxable ? "Tax invoice" : "Invoice";
}

/**
 * Opens an invoice PDF in a new tab. The PDF needs the sign-in token, so it is fetched first and
 * shown from a temporary address. The tab is opened before the fetch so the browser does not block it.
 */
export async function openInvoicePdf(id: string): Promise<void> {
  const tab = window.open("", "_blank");
  try {
    const blob = await api().invoices.pdf(id);
    const url = URL.createObjectURL(blob);
    if (tab) tab.location.href = url;
    else window.location.href = url;
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (e) {
    tab?.close();
    throw e;
  }
}
