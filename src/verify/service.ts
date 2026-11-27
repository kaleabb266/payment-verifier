import { fetchCbeReceipt, parseCbeReference, type CbeReference } from "../providers/cbe.ts";
import { fetchTelebirrReceipt, normalizeTelebirrReference } from "../providers/telebirr.ts";
import type { FetchResult, Provider, Receipt } from "../providers/types.ts";
import type { Store } from "../store/types.ts";
import { checkReceipt, decide, type Reason, type VerifyStatus } from "./checks.ts";

export interface VerifyRequest {
  provider: Provider;
  /** Transaction ID or receipt link, as the customer gave it. */
  reference: string;
  /** CBE FT references only: last 8 digits of the receiver's account. */
  accountSuffix?: string;
  expectedReceiver: { name?: string; account?: string };
  minAmount: number;
  paidAfter?: Date;
  /** The calling app's own order ID. Lets a retry for the same order succeed. */
  orderRef?: string;
}

export interface VerifyResponse {
  checkId: string;
  status: VerifyStatus;
  reasons: Reason[];
  receipt: {
    transactionId: string;
    amount: number;
    payerName: string | null;
    receiverName: string | null;
    receiverAccount: string | null;
    paidAt: string | null;
    note: string | null;
  } | null;
}

/** The receipt readers, replaceable in tests. */
export interface Fetchers {
  telebirr: (reference: string) => Promise<FetchResult>;
  cbe: (ref: CbeReference) => Promise<FetchResult>;
}

export const liveFetchers: Fetchers = {
  telebirr: fetchTelebirrReceipt,
  cbe: fetchCbeReceipt,
};

export async function verifyPayment(
  appId: string,
  req: VerifyRequest,
  deps: { store: Store; fetchers?: Fetchers },
): Promise<VerifyResponse> {
  const fetchers = deps.fetchers ?? liveFetchers;
  const orderRef = req.orderRef ?? null;

  const finish = async (
    status: VerifyStatus,
    reasons: Reason[],
    receipt: Receipt | null,
  ): Promise<VerifyResponse> => {
    const checkId = await deps.store.logCheck({
      appId,
      provider: req.provider,
      reference: req.reference.trim(),
      orderRef,
      status,
      reasons,
      transactionId: receipt?.transactionId ?? null,
      amount: receipt?.amount ?? null,
      payerName: receipt?.payerName ?? null,
      receiverName: receipt?.receiverName ?? null,
      paidAt: receipt?.paidAt ?? null,
    });
    return { checkId, status, reasons, receipt: receipt ? publicReceipt(receipt) : null };
  };

  // 1. Understand the reference.
  let result: FetchResult;
  let requestedTransactionId: string | undefined;
  if (req.provider === "telebirr") {
    const ref = normalizeTelebirrReference(req.reference);
    if (!ref) return finish("rejected", [invalidReference("telebirr")], null);
    requestedTransactionId = ref;
    result = await fetchers.telebirr(ref);
  } else {
    // FT references need the last 8 digits of the receiver's account. The receiver is
    // the calling app's owner, so default to their own account instead of asking the customer.
    const ownDigits = req.expectedReceiver.account?.replace(/\D/g, "") ?? "";
    const suffix = req.accountSuffix ?? (ownDigits.length >= 8 ? ownDigits.slice(-8) : undefined);
    const ref = parseCbeReference(req.reference, suffix);
    if (!ref) return finish("rejected", [invalidReference("cbe")], null);
    if (ref.kind === "legacy") requestedTransactionId = ref.reference;
    result = await fetchers.cbe(ref);
  }

  // 2. Did we get a receipt?
  if (result.kind === "not_found") {
    return finish("rejected", [{ code: "receipt_not_found", message: "no receipt exists for this reference" }], null);
  }
  if (result.kind === "unavailable") {
    return finish("needs_manual", [{
      code: "provider_unavailable",
      message: `couldn't reach ${req.provider} to check the receipt (${result.detail})`,
    }], null);
  }
  if (result.kind === "unreadable") {
    return finish("needs_manual", [{
      code: "receipt_unreadable",
      message: `couldn't read the receipt (${result.detail})`,
    }], null);
  }
  const receipt = result.receipt;

  // 3. Used before by this app for another order? That rules it out whatever else holds.
  const previous = await deps.store.findClaim(appId, receipt.provider, receipt.transactionId);
  if (previous && !(orderRef !== null && previous.orderRef === orderRef)) {
    return finish("rejected", [alreadyUsed(previous.orderRef)], receipt);
  }

  // 4. The payment rules.
  const { rejections, doubts } = checkReceipt(receipt, {
    requestedTransactionId,
    expectedReceiver: req.expectedReceiver,
    minAmount: req.minAmount,
    paidAfter: req.paidAfter,
  });
  const status = decide(rejections, doubts);
  if (status !== "verified") return finish(status, [...rejections, ...doubts], receipt);

  // 5. Claim it atomically, in case another request for a different order raced us.
  const claim = await deps.store.claimTransaction(appId, receipt.provider, receipt.transactionId, orderRef);
  if (!claim.claimed) return finish("rejected", [alreadyUsed(claim.orderRef)], receipt);

  return finish("verified", [], receipt);
}

function invalidReference(provider: Provider): Reason {
  return {
    code: "invalid_reference",
    message:
      provider === "telebirr"
        ? "not a valid Telebirr transaction number or receipt link"
        : "not a valid CBE receipt link, or an FT reference without the 8-digit account suffix",
  };
}

function alreadyUsed(orderRef: string | null): Reason {
  return {
    code: "already_used",
    message: orderRef
      ? `this payment was already used for order ${orderRef}`
      : "this payment was already used",
  };
}

function publicReceipt(r: Receipt): NonNullable<VerifyResponse["receipt"]> {
  return {
    transactionId: r.transactionId,
    amount: r.amount,
    payerName: r.payerName,
    receiverName: r.receiverName,
    receiverAccount: r.receiverAccount,
    paidAt: r.paidAt?.toISOString() ?? null,
    note: r.note,
  };
}
