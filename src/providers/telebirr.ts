import * as cheerio from "cheerio";
import { httpGet } from "./http.ts";
import { clean, parseAmount, parseTelebirrDate } from "./parse.ts";
import type { FetchResult, Receipt } from "./types.ts";

// Reads Telebirr's public receipt page. Layout knowledge comes from the open-source
// Vixen878/verifier-api (MIT) and tx-verify. The page is a table of
// "<td>Amharic/English label</td><td>value</td>" cells.

export const TELEBIRR_RECEIPT_URL = "https://transactioninfo.ethiotelecom.et/receipt/";

const REF_PATTERN = /^[A-Z0-9]{8,14}$/;

/** Accepts a bare ID ("CHQ0FJ403O") or a full receipt link. Returns null if invalid. */
export function normalizeTelebirrReference(input: string): string | null {
  let value = input.trim();
  const link = value.match(/transactioninfo\.ethiotelecom\.et\/receipt\/([A-Za-z0-9]+)/i);
  if (link) value = link[1]!;
  value = value.toUpperCase();
  return REF_PATTERN.test(value) ? value : null;
}

// English halves of the bilingual labels. Matching on these alone tolerates small
// changes to the Amharic text or spacing.
const LABELS = {
  payerName: "Payer Name",
  payerAccount: "Payer telebirr no",
  receiverName: "Credited Party name",
  receiverAccount: "Credited party account no",
  bankAccount: "Bank account number",
  status: "transaction status",
  note: "Customer Note",
  settledAmount: "Settled Amount",
} as const;

/** Parse a Telebirr receipt page. Exported for tests. */
export function parseTelebirrHtml(html: string): FetchResult {
  const $ = cheerio.load(html);
  // The real page nests tables: an outer cell holds a whole inner table, so its text
  // contains every label. Only innermost cells (no table cell inside) hold one value.
  const cells = $("td").toArray().filter((c) => $(c).find("td").length === 0);
  const lower = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

  /** Text of the cell right after the first cell whose text contains `label`. */
  const valueAfter = (label: string): string | null => {
    const want = label.toLowerCase();
    for (const cell of cells) {
      if (lower($(cell).text()).includes(want)) {
        return clean($(cell).next("td").text());
      }
    }
    return null;
  };

  // Seen 2026-11-27: an unknown ID gets HTTP 200 and a ~300-byte page with just this text.
  if (/this request is not correct/i.test($.text())) {
    return { kind: "not_found", detail: "telebirr: no receipt for this ID" };
  }

  const anyLabelPresent = Object.values(LABELS).some((l) => lower($.text()).includes(l.toLowerCase()));
  if (!anyLabelPresent) {
    return { kind: "unreadable", detail: "page has none of the expected receipt labels" };
  }

  // The "Transaction details" table has a header row (Invoice No. | Payment date |
  // Settled Amount) and a value row below it.
  const details = readTransactionDetails($);

  let receiverName = valueAfter(LABELS.receiverName);
  let receiverAccount = valueAfter(LABELS.receiverAccount);
  // Transfers from Telebirr to a bank: the credited party is the bank, and the
  // "Bank account number" cell holds "<account> <account holder name>".
  const bankAccount = valueAfter(LABELS.bankAccount);
  if (bankAccount) {
    const m = bankAccount.match(/^([\d*]+)\s+(.+)$/);
    if (m) {
      receiverAccount = m[1]!;
      receiverName = m[2]!.trim();
    }
  }

  const payerName = valueAfter(LABELS.payerName);
  const status = valueAfter(LABELS.status);
  const amount = parseAmount(details.amount ?? valueAfter(LABELS.settledAmount));
  const paidAt = parseTelebirrDate(details.date ?? $.text());

  if (!details.invoiceNo || !payerName || !status || amount == null) {
    // Same template with empty values. This is probably an unknown ID, but a real
    // invalid-ID page hasn't been seen yet, so treat it as unreadable (manual check).
    return {
      kind: "unreadable",
      detail: "receipt page is missing the transaction number, payer, status or amount",
    };
  }

  const receipt: Receipt = {
    provider: "telebirr",
    transactionId: details.invoiceNo.toUpperCase(),
    status,
    amount,
    payerName,
    payerAccount: valueAfter(LABELS.payerAccount),
    receiverName,
    receiverAccount,
    paidAt,
    note: valueAfter(LABELS.note),
  };
  return { kind: "found", receipt };
}

function readTransactionDetails($: cheerio.CheerioAPI): {
  invoiceNo: string | null;
  date: string | null;
  amount: string | null;
} {
  for (const row of $("tr").toArray()) {
    if ($(row).find("table").length > 0) continue; // an outer row wrapping a nested table
    const headers = $(row).children("td,th").toArray().map((c) => $(c).text());
    const iInvoice = headers.findIndex((t) => /Invoice\s*No/i.test(t));
    const iDate = headers.findIndex((t) => /Payment\s*date/i.test(t));
    const iAmount = headers.findIndex((t) => /Settled\s*Amount/i.test(t));
    if (iInvoice === -1 || iAmount === -1) continue;

    const values = $(row).nextAll("tr").first().children("td,th").toArray().map((c) => clean($(c).text()));
    return {
      invoiceNo: values[iInvoice] ?? null,
      date: iDate === -1 ? null : (values[iDate] ?? null),
      amount: values[iAmount] ?? null,
    };
  }
  // Fallback used by verifier-api: the first value cell that looks like a receipt number.
  const invoiceNo =
    $("td.receipttableTd2")
      .toArray()
      .map((c) => clean($(c).text()))
      .find((t): t is string => !!t && REF_PATTERN.test(t)) ?? null;
  return { invoiceNo, date: null, amount: null };
}

/** Fetch and read a Telebirr receipt. Must run from inside Ethiopia (geo-blocked). */
export async function fetchTelebirrReceipt(reference: string): Promise<FetchResult> {
  // The page usually answers in 1–3 s but sometimes stalls (seen 2026-11-27: one 20 s
  // timeout, then fine moments later). So: a shorter timeout and one retry.
  const url = TELEBIRR_RECEIPT_URL + encodeURIComponent(reference);
  let res = await httpGet(url, { timeoutMs: 12_000 });
  if (!res.ok) res = await httpGet(url, { timeoutMs: 12_000 });
  if (!res.ok) return { kind: "unavailable", detail: `telebirr: ${res.error}` };
  if (res.status === 404) return { kind: "not_found", detail: "telebirr: 404" };
  if (res.status >= 400) return { kind: "unavailable", detail: `telebirr: HTTP ${res.status}` };
  return parseTelebirrHtml(res.body.toString("utf8"));
}
