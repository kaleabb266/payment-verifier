export type Provider = "telebirr" | "cbe";

/** A receipt as read from the provider, with the same fields for every provider. */
export interface Receipt {
  provider: Provider;
  /** The provider's own transaction ID (Telebirr receipt no. or CBE FT reference). */
  transactionId: string;
  /** Status as the provider reports it, e.g. "Completed". CBE receipts have none. */
  status: string | null;
  /** Amount the receiver got, in ETB. */
  amount: number;
  payerName: string | null;
  payerAccount: string | null;
  receiverName: string | null;
  /** Often masked by the provider, e.g. "1000****1234" or "2519****5678". */
  receiverAccount: string | null;
  paidAt: Date | null;
  /** The note or reason the payer typed, if the receipt shows one. */
  note: string | null;
}

/**
 * Result of trying to read a receipt.
 * - `found`: the receipt was read.
 * - `not_found`: the provider says it doesn't exist.
 * - `unavailable`: the provider couldn't be reached, timed out or errored.
 * - `unreadable`: a page came back but the fields we need weren't on it.
 */
export type FetchResult =
  | { kind: "found"; receipt: Receipt }
  | { kind: "not_found"; detail: string }
  | { kind: "unavailable"; detail: string }
  | { kind: "unreadable"; detail: string };
