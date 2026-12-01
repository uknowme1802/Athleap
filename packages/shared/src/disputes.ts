/** What a customer can report about an order. */
export const DISPUTE_CATEGORIES = {
  NOT_RECEIVED: "I did not receive my order",
  DAMAGED: "An item arrived damaged or faulty",
  WRONG_ITEM: "I received the wrong item",
  NOT_AS_DESCRIBED: "An item is not as described",
  PAYMENT_ISSUE: "I was charged incorrectly",
  SELLER_CONDUCT: "A problem with the seller",
  OTHER: "Something else",
} as const;
export type DisputeCategory = keyof typeof DISPUTE_CATEGORIES;
export const DISPUTE_CATEGORY_IDS = Object.keys(DISPUTE_CATEGORIES) as [DisputeCategory, ...DisputeCategory[]];

/** How staff can close a dispute. NO_ACTION closes it as rejected. */
export const DISPUTE_OUTCOMES = {
  REFUND: "Full refund of what is left to refund",
  PARTIAL_REFUND: "Partial refund",
  REPLACEMENT: "Send a replacement",
  NO_ACTION: "No action (reject the report)",
} as const;
export type DisputeOutcome = keyof typeof DISPUTE_OUTCOMES;
export const DISPUTE_OUTCOME_IDS = Object.keys(DISPUTE_OUTCOMES) as [DisputeOutcome, ...DisputeOutcome[]];

/** A customer can report a problem for this many days after the order was placed. */
export const DISPUTE_WINDOW_DAYS = 60;
/** The first report and a resolution note need a proper explanation. */
export const DISPUTE_TEXT_MIN = 10;
/** A reply in the conversation can be short ("OK", "Thanks"). */
export const DISPUTE_MESSAGE_MIN = 2;
export const DISPUTE_TEXT_MAX = 1000;
