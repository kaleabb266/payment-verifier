import { extractText, getDocumentProxy } from "unpdf";
import { httpGet } from "./http.ts";
import { clean, parseAmount, parseCbeApiDate, parseCbePdfDate } from "./parse.ts";
import type { FetchResult, Receipt } from "./types.ts";

// Reads CBE receipts. Two kinds exist (layout knowledge from Vixen878/verifier-api, MIT):
//  - New mobile-banking receipts: link "https://mbreciept.cbe.com.et/<token>". The
//    receipt page loads its data as JSON from mb.cbe.com.et.
//  - Older receipts: an "FT…" reference plus the last 8 digits of the receiver's
//    account, served as a PDF from apps.cbe.com.et:100.

export type CbeReference =
  | { kind: "new"; token: string }
  | { kind: "legacy"; reference: string; accountSuffix: string };

const NEW_LINK = /^https?:\/\/mbreciept\.cbe\.com\.et\/([A-Za-z0-9-]+)\/?$/i;
const NEW_TOKEN = /^[A-Za-z0-9-]{15,40}$/;
const FT_REF = /^FT[A-Z0-9]{10}$/i;
const FT_COMBINED = /^(FT[A-Z0-9]{10})(\d{8})$/i;
const SUFFIX = /^\d{8}$/;

/**
 * Work out which kind of CBE receipt the customer gave us.
 * `accountSuffix` is the last 8 digits of the receiver's account (needed only for
 * FT references). Returns null if the input isn't a valid CBE reference.
 */
export function parseCbeReference(input: string, accountSuffix?: string): CbeReference | null {
  const value = input.trim();

  const link = value.match(NEW_LINK);
  if (link) return { kind: "new", token: link[1]! };

  try {
    const url = new URL(value);
    if (url.hostname.toLowerCase() === "apps.cbe.com.et") {
      const m = url.searchParams.get("id")?.trim().match(FT_COMBINED);
      return m ? { kind: "legacy", reference: m[1]!.toUpperCase(), accountSuffix: m[2]! } : null;
    }
    return null; // some other URL
  } catch {
    // not a URL, carry on
  }

  const combined = value.match(FT_COMBINED);
  if (combined) {
    return { kind: "legacy", reference: combined[1]!.toUpperCase(), accountSuffix: combined[2]! };
  }
  if (FT_REF.test(value)) {
    const suffix = accountSuffix?.trim();
    return suffix && SUFFIX.test(suffix)
      ? { kind: "legacy", reference: value.toUpperCase(), accountSuffix: suffix }
      : null;
  }
  if (!/^FT/i.test(value) && NEW_TOKEN.test(value)) return { kind: "new", token: value };
  return null;
}

export async function fetchCbeReceipt(ref: CbeReference): Promise<FetchResult> {
  return ref.kind === "new" ? fetchNew(ref.token) : fetchLegacy(ref.reference, ref.accountSuffix);
}

// ---- New receipts (JSON) ----

const CBE_API = "https://mb.cbe.com.et/api/v1/transactions/public/transaction-detail/";

interface CbeApiReceipt {
  id?: string;
  debitAccountHolder?: string;
  debitAccountNo?: string;
  creditAccountHolder?: string;
  creditAccountNo?: string;
  amountCredited?: string | number;
  dateTimes?: string[];
  paymentDetails?: string[];
  /** Seen on a real receipt (2026-11-27): "COMPLETED". */
  status?: string;
}

/** Map CBE's JSON to a Receipt. Exported for tests. */
export function mapCbeApiReceipt(data: CbeApiReceipt): FetchResult {
  const amount = parseAmount(data.amountCredited == null ? null : String(data.amountCredited));
  const transactionId = clean(data.id);
  if (!transactionId || amount == null) {
    return { kind: "unreadable", detail: "cbe: JSON is missing the transaction ID or amount" };
  }
  const receipt: Receipt = {
    provider: "cbe",
    transactionId: transactionId.toUpperCase(),
    // A real receipt carries status "COMPLETED". If CBE ever omits it, null means
    // "not shown" and the status check is skipped.
    status: clean(data.status),
    amount,
    payerName: clean(data.debitAccountHolder),
    payerAccount: clean(data.debitAccountNo),
    receiverName: clean(data.creditAccountHolder),
    receiverAccount: clean(data.creditAccountNo),
    paidAt: parseCbeApiDate(data.dateTimes?.[0]),
    note: clean(data.paymentDetails?.join(" ")),
  };
  return { kind: "found", receipt };
}

async function fetchNew(token: string): Promise<FetchResult> {
  // The receipt web app sends these headers. The default IDs are the public values its
  // own JavaScript uses (as in verifier-api) and can be overridden if CBE changes them.
  const headers = {
    Accept: "application/json, text/plain, */*",
    Origin: "https://mbreciept.cbe.com.et",
    Referer: "https://mbreciept.cbe.com.et/",
    "x-app-id": process.env.CBE_APP_ID ?? "d1292e42-7400-49de-a2d3-9731caa4c819",
    "x-app-version": process.env.CBE_APP_VERSION ?? "0a01980b-9859-1369-8198-59f403820000",
  };

  let last = "";
  for (let attempt = 1; attempt <= 3; attempt++) {
    const res = await httpGet(CBE_API + encodeURIComponent(token), { headers, timeoutMs: 15_000 });
    if (res.ok && res.status === 404) return { kind: "not_found", detail: "cbe: 404" };
    if (res.ok && res.status < 400) {
      try {
        return mapCbeApiReceipt(JSON.parse(res.body.toString("utf8")) as CbeApiReceipt);
      } catch {
        return { kind: "unreadable", detail: "cbe: response was not JSON" };
      }
    }
    last = res.ok ? `HTTP ${res.status}` : res.error;
    const retryable = !res.ok || [429, 502, 503, 504].includes(res.status);
    if (!retryable) break;
    if (attempt < 3) await new Promise((r) => setTimeout(r, 1500));
  }
  return { kind: "unavailable", detail: `cbe: ${last}` };
}

// ---- Older receipts (PDF) ----

/** Read the text of a CBE PDF receipt. Exported for tests. */
export function parseCbePdfText(rawText: string): FetchResult {
  const text = rawText.replace(/\s+/g, " ").trim();
  const payerName = clean(text.match(/Payer\s*:?\s*(.*?)\s+Account/i)?.[1]);
  const receiverName = clean(text.match(/Receiver\s*:?\s*(.*?)\s+Account/i)?.[1]);
  const accounts = [...text.matchAll(/Account\s*:?\s*([A-Z0-9]?\*{2,}\d{2,})/gi)].map((m) => m[1]!);
  const note = clean(text.match(/Reason\s*\/\s*Type of service\s*:?\s*(.*?)\s+Transferred Amount/i)?.[1]);
  const amount = parseAmount(text.match(/Transferred Amount\s*:?\s*([\d,]+\.\d{2})\s*ETB/i)?.[1]);
  const reference = clean(text.match(/Reference No\.?\s*\(VAT Invoice No\)\s*:?\s*([A-Z0-9]+)/i)?.[1]);
  const paidAt = parseCbePdfDate(text.match(/Payment Date & Time\s*:?\s*(.{6,40}?[AP]M)/i)?.[1]);
  // Real receipts open with "Customer Receipt Status: COMPLETED".
  const status = clean(text.match(/Receipt\s+Status\s*:?\s*([A-Z_]+)/i)?.[1]);

  if (!reference || amount == null || !receiverName) {
    return { kind: "unreadable", detail: "cbe: PDF is missing the reference, amount or receiver" };
  }
  const receipt: Receipt = {
    provider: "cbe",
    transactionId: reference.toUpperCase(),
    status,
    amount,
    payerName,
    payerAccount: accounts[0] ?? null,
    receiverName,
    receiverAccount: accounts[1] ?? null,
    paidAt,
    note,
  };
  return { kind: "found", receipt };
}

/**
 * The PDF server answers errors with JSON (seen 2026-11-27, both as HTTP 500):
 *  - a real FT ref + correct suffix while the service is down: "receipt is under maintenance"
 *  - a wrong reference or suffix: "Receipt link is not correct. Please Check Your Link."
 * Exported for tests.
 */
export function classifyLegacyError(status: number, body: string): FetchResult {
  let message = "";
  try {
    message = String((JSON.parse(body) as { message?: unknown }).message ?? "");
  } catch {
    // not JSON
  }
  if (/not correct/i.test(message)) {
    return { kind: "not_found", detail: "cbe-pdf: reference or account suffix not recognised" };
  }
  if (/maintenance/i.test(message)) {
    return { kind: "unavailable", detail: "cbe-pdf: CBE's receipt service is under maintenance" };
  }
  return { kind: "unavailable", detail: `cbe-pdf: HTTP ${status}${message ? ` (${message})` : ""}` };
}

async function fetchLegacy(reference: string, accountSuffix: string): Promise<FetchResult> {
  const url = `https://apps.cbe.com.et:100/?id=${reference}${accountSuffix}`;
  const res = await httpGet(url, { headers: { Accept: "application/pdf" }, timeoutMs: 30_000 });
  if (!res.ok) return { kind: "unavailable", detail: `cbe-pdf: ${res.error}` };
  if (res.status === 404) return { kind: "not_found", detail: "cbe-pdf: 404" };
  if (res.status >= 400) return classifyLegacyError(res.status, res.body.toString("utf8"));
  if (!res.body.subarray(0, 5).toString("latin1").startsWith("%PDF")) {
    // Either an unknown reference or a page that loads the PDF with JavaScript
    // (verifier-api falls back to a headless browser here). Not certain, so leave it
    // for a manual check.
    return { kind: "unreadable", detail: "cbe-pdf: no PDF returned" };
  }
  try {
    const pdf = await getDocumentProxy(new Uint8Array(res.body));
    const { text } = await extractText(pdf, { mergePages: true });
    return parseCbePdfText(text);
  } catch {
    return { kind: "unreadable", detail: "cbe-pdf: could not read the PDF" };
  }
}
