import type { Provider } from "../providers/types.ts";
import type { Reason, VerifyStatus } from "../verify/checks.ts";

export interface App {
  id: string;
  name: string;
}

export interface CheckRecord {
  appId: string;
  provider: Provider;
  /** What the customer typed (ID or link), trimmed. */
  reference: string;
  orderRef: string | null;
  status: VerifyStatus;
  reasons: Reason[];
  // Only the receipt fields we need; no raw page is kept.
  transactionId: string | null;
  amount: number | null;
  payerName: string | null;
  receiverName: string | null;
  paidAt: Date | null;
}

export type ClaimResult =
  | { claimed: true }
  | { claimed: false; orderRef: string | null; claimedAt: Date };

export interface Store {
  /** Look up the app that owns an API key (by its SHA-256 hash). */
  findAppByKeyHash(keyHash: string): Promise<App | null>;
  createApp(name: string, keyHash: string): Promise<App>;

  /** Has this app already accepted this transaction? Read-only. */
  findClaim(
    appId: string,
    provider: Provider,
    transactionId: string,
  ): Promise<{ orderRef: string | null; claimedAt: Date } | null>;

  /**
   * Atomically record that a transaction paid for an order. If it was already
   * claimed, returns who claimed it instead. Re-claiming for the same orderRef
   * counts as success, so retries are safe.
   */
  claimTransaction(
    appId: string,
    provider: Provider,
    transactionId: string,
    orderRef: string | null,
  ): Promise<ClaimResult>;

  /** Save a check for the log. Returns its ID. */
  logCheck(record: CheckRecord): Promise<string>;

  close(): Promise<void>;
}
