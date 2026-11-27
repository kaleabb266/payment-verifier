import type { Receipt } from "../providers/types.ts";
import { accountMatches, nameMatches } from "./match.ts";

export type VerifyStatus = "verified" | "rejected" | "needs_manual";

export type ReasonCode =
  | "invalid_reference"
  | "receipt_not_found"
  | "provider_unavailable"
  | "receipt_unreadable"
  | "reference_mismatch"
  | "not_completed"
  | "receiver_mismatch"
  | "receiver_unconfirmed"
  | "amount_too_low"
  | "paid_before_order"
  | "payment_date_unknown"
  | "already_used";

export interface Reason {
  code: ReasonCode;
  message: string;
}

export interface Expectations {
  /** The reference we asked for, normalized (Telebirr only; CBE IDs differ from tokens). */
  requestedTransactionId?: string;
  expectedReceiver: { name?: string; account?: string };
  minAmount: number;
  paidAfter?: Date;
}

/** Allowed clock difference between the order time and the provider's timestamp. */
const CLOCK_TOLERANCE_MS = 10 * 60 * 1000;

/**
 * Run the payment rules on a receipt we fetched ourselves.
 * `rejections` mean the payment definitely doesn't satisfy the order.
 * `doubts` mean we couldn't confirm something, so a person should look.
 */
export function checkReceipt(
  receipt: Receipt,
  exp: Expectations,
): { rejections: Reason[]; doubts: Reason[] } {
  const rejections: Reason[] = [];
  const doubts: Reason[] = [];

  if (exp.requestedTransactionId && receipt.transactionId !== exp.requestedTransactionId) {
    doubts.push({
      code: "reference_mismatch",
      message: `receipt shows ${receipt.transactionId}, not the requested ${exp.requestedTransactionId}`,
    });
  }

  if (receipt.status !== null && !/^completed$/i.test(receipt.status.trim())) {
    rejections.push({ code: "not_completed", message: `payment status is "${receipt.status}"` });
  }

  const receiver = checkReceiver(receipt, exp.expectedReceiver);
  if (receiver === false) {
    rejections.push({
      code: "receiver_mismatch",
      message: "payment went to a different receiver",
    });
  } else if (receiver === null) {
    doubts.push({
      code: "receiver_unconfirmed",
      message: "receipt doesn't show enough of the receiver to confirm it",
    });
  }

  if (receipt.amount + 1e-9 < exp.minAmount) {
    rejections.push({
      code: "amount_too_low",
      message: `paid ${receipt.amount} ETB, at least ${exp.minAmount} ETB required`,
    });
  }

  if (exp.paidAfter) {
    if (!receipt.paidAt) {
      doubts.push({ code: "payment_date_unknown", message: "receipt shows no payment date" });
    } else if (receipt.paidAt.getTime() < exp.paidAfter.getTime() - CLOCK_TOLERANCE_MS) {
      rejections.push({
        code: "paid_before_order",
        message: `paid at ${receipt.paidAt.toISOString()}, before ${exp.paidAfter.toISOString()}`,
      });
    }
  }

  return { rejections, doubts };
}

/**
 * The account decides when the receipt shows enough of it. Otherwise fall back to the
 * name. A mismatch on either known value is a rejection.
 */
function checkReceiver(
  receipt: Receipt,
  expected: { name?: string; account?: string },
): boolean | null {
  const byAccount = expected.account ? accountMatches(receipt.receiverAccount, expected.account) : null;
  if (byAccount !== null) return byAccount;
  const byName = expected.name ? nameMatches(receipt.receiverName, expected.name) : null;
  return byName;
}

export function decide(rejections: Reason[], doubts: Reason[]): VerifyStatus {
  if (rejections.length > 0) return "rejected";
  if (doubts.length > 0) return "needs_manual";
  return "verified";
}
