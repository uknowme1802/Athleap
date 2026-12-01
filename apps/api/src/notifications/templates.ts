/** Every message the platform sends about an order, a return or a payout. English only for now. */
export type Message =
  | { name: "COD_CONFIRM"; orderNumber: string; code: string }
  | { name: "DISPUTE_OPENED"; orderNumber: string; disputeNumber: string }
  | { name: "DISPUTE_REPLY"; orderNumber: string; disputeNumber: string }
  | { name: "DISPUTE_RESOLVED"; orderNumber: string; disputeNumber: string; outcome: string; refundFils: number; note: string | null }
  | { name: "ORDER_PLACED"; orderNumber: string; totalFils: number; cod: boolean }
  | { name: "ORDER_SHIPPED"; orderNumber: string; seller: string; carrier: string | null; trackingNumber: string | null }
  | { name: "ORDER_OUT_FOR_DELIVERY"; orderNumber: string; seller: string; cashFils: number | null }
  | { name: "DELIVERY_FAILED"; orderNumber: string; seller: string; attempt: number; willRetry: boolean }
  | { name: "ORDER_DELIVERED"; orderNumber: string; seller: string }
  | { name: "ORDER_CANCELLED"; orderNumber: string; byStaff: boolean; reason: string | null; refundFils?: number }
  | { name: "RETURN_REQUESTED"; orderNumber: string }
  | { name: "RETURN_APPROVED"; orderNumber: string; note: string | null }
  | { name: "RETURN_REJECTED"; orderNumber: string; note: string | null }
  | { name: "RETURN_REFUNDED"; orderNumber: string; amountFils: number; cod: boolean }
  | { name: "SELLER_NEW_ORDER"; orderNumber: string; itemCount: number; subtotalFils: number }
  | { name: "PAYOUT_PAID"; amountFils: number; reference: string | null };

export interface Rendered {
  /** Email subject. */
  subject: string;
  /** Text message and WhatsApp: short, one paragraph. */
  short: string;
  /** Email body. */
  long: string;
}

/** Whole dirhams have no decimals ("AED 250"); anything else has two ("AED 422.10"). */
const aed = (fils: number) => {
  const d = fils % 100 === 0 ? 0 : 2;
  return `AED ${(fils / 100).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d })}`;
};
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const withNote = (text: string, note: string | null) => (note ? `${text} ${note}` : text);

/** Turns a message into its text. `webUrl` is the website address, for links. */
export function render(m: Message, webUrl: string): Rendered {
  const order = (n: string) => `${webUrl}/order/${n}`;
  const email = (lines: string[]) => ["Hello,", "", ...lines, "", "Thank you for shopping on Athleap.", "Athleap"].join("\n");

  switch (m.name) {
    case "COD_CONFIRM":
      return {
        subject: `Confirm your Athleap order ${m.orderNumber}`,
        short: `Athleap: your code to confirm cash on delivery order ${m.orderNumber} is ${m.code}. Enter it here: ${order(m.orderNumber)}. We will not prepare the order until it is confirmed. Do not share this code.`,
        long: email([`Please confirm your cash on delivery order ${m.orderNumber}. Your code is ${m.code}.`, `Enter it here: ${order(m.orderNumber)}`, "We will not prepare your order until it is confirmed. Do not share this code with anyone."]),
      };
    case "DISPUTE_OPENED":
      return {
        subject: `We received your report about order ${m.orderNumber}`,
        short: `Athleap: we received your report ${m.disputeNumber} about order ${m.orderNumber}. We will reply soon. ${order(m.orderNumber)}`,
        long: email([`We received your report ${m.disputeNumber} about order ${m.orderNumber}.`, "Our team will look into it and reply here soon.", order(m.orderNumber)]),
      };
    case "DISPUTE_REPLY":
      return {
        subject: `Athleap replied about order ${m.orderNumber}`,
        short: `Athleap: we replied to your report ${m.disputeNumber} about order ${m.orderNumber}. ${order(m.orderNumber)}`,
        long: email([`We replied to your report ${m.disputeNumber} about order ${m.orderNumber}.`, `Read it here: ${order(m.orderNumber)}`]),
      };
    case "DISPUTE_RESOLVED": {
      const what =
        m.outcome === "REFUND" || m.outcome === "PARTIAL_REFUND"
          ? `We are refunding ${aed(m.refundFils)} to you.`
          : m.outcome === "REPLACEMENT"
            ? "We will send you a replacement."
            : "We could not take further action on this one.";
      return {
        subject: `Your report ${m.disputeNumber} about order ${m.orderNumber} is resolved`,
        short: `Athleap: your report ${m.disputeNumber} about order ${m.orderNumber} is resolved. ${withNote(what, m.note)} ${order(m.orderNumber)}`,
        long: email([`Your report ${m.disputeNumber} about order ${m.orderNumber} is resolved.`, withNote(what, m.note), order(m.orderNumber)]),
      };
    }
    case "ORDER_PLACED": {
      const pay = m.cod ? "You pay the courier in cash when it arrives." : "Your payment was received.";
      return {
        subject: `Your Athleap order ${m.orderNumber} is confirmed`,
        short: `Athleap: order ${m.orderNumber} is confirmed. Total ${aed(m.totalFils)}. ${pay} ${order(m.orderNumber)}`,
        long: email([`Your order ${m.orderNumber} is confirmed. The total is ${aed(m.totalFils)}.`, pay, "We will message you when it ships.", `Track it here: ${order(m.orderNumber)}`]),
      };
    }
    case "ORDER_SHIPPED": {
      const how = m.carrier ? `with ${m.carrier}${m.trackingNumber ? ` (tracking ${m.trackingNumber})` : ""}` : "";
      return {
        subject: `Your Athleap order ${m.orderNumber} has shipped`,
        short: `Athleap: items from ${m.seller} in order ${m.orderNumber} are on their way ${how}. ${order(m.orderNumber)}`.replace(/\s+\./, "."),
        long: email([`Items from ${m.seller} in order ${m.orderNumber} have shipped ${how}.`.replace(/\s+\./, "."), `Your tax invoice is ready to download: ${order(m.orderNumber)}`]),
      };
    }
    case "ORDER_OUT_FOR_DELIVERY": {
      const cash = m.cashFils ? ` Please have ${aed(m.cashFils)} in cash ready.` : "";
      return {
        subject: `Your Athleap order ${m.orderNumber} is out for delivery`,
        short: `Athleap: items from ${m.seller} in order ${m.orderNumber} are out for delivery today.${cash} ${order(m.orderNumber)}`,
        long: email([`Items from ${m.seller} in order ${m.orderNumber} are out for delivery today.${cash}`, `Track it here: ${order(m.orderNumber)}`]),
      };
    }
    case "DELIVERY_FAILED": {
      const next = m.willRetry ? "The courier will try again. Please keep your phone on." : "We could not reach you after several tries, so the parcel is going back to the seller.";
      return {
        subject: `We could not deliver your Athleap order ${m.orderNumber}`,
        short: `Athleap: the courier could not deliver items from ${m.seller} in order ${m.orderNumber} (attempt ${m.attempt}). ${next}`,
        long: email([`The courier could not deliver items from ${m.seller} in order ${m.orderNumber} (attempt ${m.attempt}).`, next, `Order details: ${order(m.orderNumber)}`]),
      };
    }
    case "ORDER_DELIVERED":
      return {
        subject: `Your Athleap order ${m.orderNumber} was delivered`,
        short: `Athleap: items from ${m.seller} in order ${m.orderNumber} were delivered. Need to send something back? You have 14 days. ${order(m.orderNumber)}`,
        long: email([`Items from ${m.seller} in order ${m.orderNumber} were delivered.`, `If something is not right, you can return it within 14 days: ${order(m.orderNumber)}`]),
      };
    case "ORDER_CANCELLED": {
      const why = m.byStaff ? "We are sorry, Athleap had to cancel it." : "As you asked, it is cancelled.";
      const money = m.refundFils ? `We are refunding ${aed(m.refundFils)} to the payment method you used. It can take a few days to show.` : "You will not be charged.";
      return {
        subject: `Your Athleap order ${m.orderNumber} was cancelled`,
        short: `Athleap: order ${m.orderNumber} is cancelled. ${withNote(why, m.reason)} ${money}`,
        long: email([`Order ${m.orderNumber} is cancelled. ${withNote(why, m.reason)}`, money]),
      };
    }
    case "RETURN_REQUESTED":
      return {
        subject: `We got your return request for order ${m.orderNumber}`,
        short: `Athleap: we got your return request for order ${m.orderNumber}. We will review it and message you.`,
        long: email([`We received your return request for order ${m.orderNumber}.`, "We will review it and let you know the next step.", `See its progress: ${order(m.orderNumber)}`]),
      };
    case "RETURN_APPROVED":
      return {
        subject: `Your return for order ${m.orderNumber} is approved`,
        short: withNote(`Athleap: your return for order ${m.orderNumber} is approved. We will arrange pickup.`, m.note),
        long: email([withNote(`Your return for order ${m.orderNumber} is approved. We will arrange the pickup and message you.`, m.note), `See its progress: ${order(m.orderNumber)}`]),
      };
    case "RETURN_REJECTED":
      return {
        subject: `Update on your return for order ${m.orderNumber}`,
        short: withNote(`Athleap: we could not accept your return for order ${m.orderNumber}.`, m.note ? `Reason: ${m.note}` : null),
        long: email([withNote(`We could not accept your return for order ${m.orderNumber}.`, m.note ? `Reason: ${m.note}` : null), `Questions? See the order: ${order(m.orderNumber)}`]),
      };
    case "RETURN_REFUNDED": {
      const where = m.cod ? "We will send it to you by bank transfer." : "It goes back to the payment method you used.";
      return {
        subject: `Refund of ${aed(m.amountFils)} for order ${m.orderNumber}`,
        short: `Athleap: refund of ${aed(m.amountFils)} recorded for your return on order ${m.orderNumber}. ${where}`,
        long: email([`We recorded a refund of ${aed(m.amountFils)} for the items you returned from order ${m.orderNumber}.`, where, "A credit note is on your order page."]),
      };
    }
    case "SELLER_NEW_ORDER":
      return {
        subject: `New Athleap order ${m.orderNumber}`,
        short: `Athleap: new order ${m.orderNumber}, ${plural(m.itemCount, "item")}, ${aed(m.subtotalFils)}. Open the seller centre to prepare it. ${webUrl}/sell`,
        long: ["Hello,", "", `You have a new order ${m.orderNumber}: ${plural(m.itemCount, "item")}, ${aed(m.subtotalFils)}.`, "Please pack it and hand it to the courier within 24 hours.", `Seller centre: ${webUrl}/sell`, "", "Athleap"].join("\n"),
      };
    case "PAYOUT_PAID":
      return {
        subject: `Athleap paid you ${aed(m.amountFils)}`,
        short: `Athleap: we paid ${aed(m.amountFils)} to your bank account${m.reference ? ` (ref ${m.reference})` : ""}. See your statement in the seller centre.`,
        long: ["Hello,", "", `We paid ${aed(m.amountFils)} to your bank account${m.reference ? `, transfer reference ${m.reference}` : ""}.`, `Your statement: ${webUrl}/sell`, "", "Athleap"].join("\n"),
      };
  }
}
