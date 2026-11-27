import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { classifyLegacyError, mapCbeApiReceipt, parseCbePdfText, parseCbeReference } from "../src/providers/cbe.ts";
import { parseCbeApiDate, parseCbePdfDate, parseTelebirrDate } from "../src/providers/parse.ts";
import { normalizeTelebirrReference, parseTelebirrHtml } from "../src/providers/telebirr.ts";

const telebirrHtml = readFileSync(new URL("./fixtures/telebirr-receipt.html", import.meta.url), "utf8");

describe("telebirr reference", () => {
  it("accepts a bare ID, lower case and a receipt link", () => {
    expect(normalizeTelebirrReference(" chq0fj403o ")).toBe("CHQ0FJ403O");
    expect(
      normalizeTelebirrReference("https://transactioninfo.ethiotelecom.et/receipt/CHQ0FJ403O"),
    ).toBe("CHQ0FJ403O");
  });
  it("rejects junk", () => {
    expect(normalizeTelebirrReference("abc")).toBeNull();
    expect(normalizeTelebirrReference("CHQ0FJ403O; drop table")).toBeNull();
    expect(normalizeTelebirrReference("../../etc/passwd")).toBeNull();
  });
});

describe("telebirr receipt page", () => {
  it("reads every field", () => {
    const result = parseTelebirrHtml(telebirrHtml);
    expect(result.kind).toBe("found");
    if (result.kind !== "found") return;
    expect(result.receipt).toEqual({
      provider: "telebirr",
      transactionId: "CHQ0FJ403O",
      status: "Completed",
      amount: 65, // settled amount; the payer's total (66) includes service fees
      payerName: "Abebe Kebede Tadesse",
      payerAccount: "2519****4321",
      receiverName: "Selam Tesfaye Alemu",
      receiverAccount: "2519****5678",
      paidAt: new Date("2026-11-26T11:05:09.000Z"), // 14:05:09 Addis = 11:05:09 UTC
      note: null,
    });
  });

  it("reads the customer note when there is one", () => {
    const html = telebirrHtml.replace(
      /(Customer Note\s*<\/td>\s*<td[^>]*>)\s*(<\/td>)/,
      "$1 ST-7KQ4PX $2",
    );
    expect(html).not.toBe(telebirrHtml);
    const result = parseTelebirrHtml(html);
    if (result.kind !== "found") throw new Error(result.kind);
    expect(result.receipt.note).toBe("ST-7KQ4PX");
  });

  it("reads a Telebirr-to-bank transfer's real account holder", () => {
    const html = telebirrHtml.replace(
      "</table>",
      `<tr><td>የባንክ አካውንት ቁጥር/Bank account number</td><td>1000****9876 Selam Tesfaye</td></tr></table>`,
    );
    const result = parseTelebirrHtml(html);
    if (result.kind !== "found") throw new Error(result.kind);
    expect(result.receipt.receiverAccount).toBe("1000****9876");
    expect(result.receipt.receiverName).toBe("Selam Tesfaye");
  });

  it("calls an empty template unreadable, not verified", () => {
    const empty = telebirrHtml.replace(/(<td class="receipttableTd receipttableTd2">)[^<]*/g, "$1");
    expect(parseTelebirrHtml(empty).kind).toBe("unreadable");
  });

  it("recognises Telebirr's page for an unknown ID", () => {
    const html = readFileSync(new URL("./fixtures/telebirr-not-found.html", import.meta.url), "utf8");
    expect(parseTelebirrHtml(html).kind).toBe("not_found");
  });

  it("calls an unrelated page unreadable", () => {
    expect(parseTelebirrHtml("<html><body>Service unavailable</body></html>").kind).toBe("unreadable");
  });
});

describe("cbe reference", () => {
  it("recognises new receipt links and tokens", () => {
    expect(parseCbeReference("https://mbreciept.cbe.com.et/AbC123def456GHI789")).toEqual({
      kind: "new",
      token: "AbC123def456GHI789",
    });
    expect(parseCbeReference("AbC123def456GHI789")).toEqual({ kind: "new", token: "AbC123def456GHI789" });
  });
  it("recognises FT references with a suffix, combined, or as an old link", () => {
    const want = { kind: "legacy", reference: "FT24123ABC12", accountSuffix: "12345678" };
    expect(parseCbeReference("ft24123abc12", "12345678")).toEqual(want);
    expect(parseCbeReference("FT24123ABC1212345678")).toEqual(want);
    expect(parseCbeReference("https://apps.cbe.com.et:100/?id=FT24123ABC1212345678")).toEqual(want);
  });
  it("rejects an FT reference without a suffix, and other sites", () => {
    expect(parseCbeReference("FT24123ABC12")).toBeNull();
    expect(parseCbeReference("FT24123ABC12", "123")).toBeNull();
    expect(parseCbeReference("https://evil.example/AbC123def456GHI789")).toBeNull();
  });
});

describe("cbe PDF server errors", () => {
  it("tells maintenance (try later) from a wrong reference (no such receipt)", () => {
    expect(classifyLegacyError(500, '{"status":"failed","message":"receipt is under maintenance"}').kind).toBe(
      "unavailable",
    );
    expect(
      classifyLegacyError(500, '{"status":"failed","message":"Receipt link is not correct. Please Check Your Link."}')
        .kind,
    ).toBe("not_found");
    expect(classifyLegacyError(502, "<html>Bad gateway</html>").kind).toBe("unavailable");
  });
});

describe("cbe JSON receipt", () => {
  it("reads a real receipt's shape (anonymised, 2026-11-27)", () => {
    // Field values as CBE returned them, with names and account digits replaced.
    const result = mapCbeApiReceipt({
      id: "FT26322ABCDE",
      debitAccountHolder: "Abebe Kebede W/michael",
      debitAccountNo: "1********1111",
      creditAccountHolder: "Selam Tesfaye Alemu",
      creditAccountNo: "1********5678",
      amountCredited: "700.00",
      dateTimes: ["2026-11-18T06:07:00Z"],
      paymentDetails: ["ST-7KQ4PX"],
      status: "COMPLETED",
    });
    if (result.kind !== "found") throw new Error(result.kind);
    expect(result.receipt).toMatchObject({
      transactionId: "FT26322ABCDE",
      status: "COMPLETED",
      amount: 700, // amountCredited; the payer was debited 712 including fees
      paidAt: new Date("2026-11-18T06:07:00.000Z"), // CBE sends UTC with "Z"
    });
  });

  it("maps the API fields", () => {
    const result = mapCbeApiReceipt({
      id: "FT24123ABC12",
      debitAccountHolder: "ABEBE KEBEDE",
      debitAccountNo: "1000****1111",
      creditAccountHolder: "SELAM TESFAYE ALEMU",
      creditAccountNo: "1000****5678",
      amountCredited: "1375.00",
      dateTimes: ["2026-11-26T14:05:09"],
      paymentDetails: ["ST-7KQ4PX"],
    });
    if (result.kind !== "found") throw new Error(result.kind);
    expect(result.receipt).toMatchObject({
      transactionId: "FT24123ABC12",
      status: null,
      amount: 1375,
      receiverName: "SELAM TESFAYE ALEMU",
      receiverAccount: "1000****5678",
      paidAt: new Date("2026-11-26T11:05:09.000Z"),
      note: "ST-7KQ4PX",
    });
  });
  it("is unreadable without an amount", () => {
    expect(mapCbeApiReceipt({ id: "FT24123ABC12" }).kind).toBe("unreadable");
  });
});

describe("cbe PDF receipt text", () => {
  it("reads a real receipt's layout (anonymised, 2026-11-27)", () => {
    // Text as unpdf extracts it from a real CBE PDF, with names and account digits replaced.
    const real =
      "Commercial Bank of Ethiopia Customer Receipt Status: COMPLETED Company Address & Other Information " +
      "Country: Ethiopia City: Addis Ababa VAT Receipt No: FT26319ABCDE VAT Registration No: 011140 " +
      "VAT Registration Date: 01/01/2003 Customer Information Customer Name: Abebe Kebede W/michael " +
      "Amount in Word: One Thousand Six Hundred One ETB and Twenty cents Payment / Transaction Information " +
      "Payer: Abebe Kebede W/michael Account: 1****1111 Receiver: Selam Tesfaye Alemu Account: 1****5678 " +
      "Payment Type: A2A Payment Date & Time: Nov 15, 2026, 1:43 PM Reference No. (VAT Invoice No): FT26319ABCDE " +
      "Reason / Type of service: MB Transfer Transferred Amount: 1600.00 ETB Service Charge: 1.00 ETB " +
      "Total amount debited from customer's account: 1601.20 ETB";
    const result = parseCbePdfText(real);
    if (result.kind !== "found") throw new Error(result.kind);
    expect(result.receipt).toEqual({
      provider: "cbe",
      transactionId: "FT26319ABCDE",
      status: "COMPLETED",
      amount: 1600, // transferred; the payer's total (1601.20) includes fees
      payerName: "Abebe Kebede W/michael",
      payerAccount: "1****1111",
      receiverName: "Selam Tesfaye Alemu",
      receiverAccount: "1****5678",
      paidAt: new Date("2026-11-15T10:43:00.000Z"), // 1:43 PM Addis
      note: "MB Transfer",
    });
  });

  const text = `Commercial Bank of Ethiopia
    Payer ABEBE KEBEDE Account 1****1111
    Receiver SELAM TESFAYE ALEMU Account 1****5678
    Payment Date & Time 11/26/2026, 2:05:09 PM
    Reference No. (VAT Invoice No) FT24123ABC12
    Reason / Type of service ST-7KQ4PX Transferred Amount 1,375.00 ETB`;
  it("reads the fields", () => {
    const result = parseCbePdfText(text);
    if (result.kind !== "found") throw new Error(result.kind);
    expect(result.receipt).toMatchObject({
      transactionId: "FT24123ABC12",
      amount: 1375,
      payerName: "ABEBE KEBEDE",
      receiverName: "SELAM TESFAYE ALEMU",
      receiverAccount: "1****5678",
      paidAt: new Date("2026-11-26T11:05:09.000Z"),
      note: "ST-7KQ4PX",
    });
  });
});

describe("dates are read as Addis Ababa time", () => {
  it("telebirr", () => {
    expect(parseTelebirrDate("01-12-2026 00:30:00")?.toISOString()).toBe("2026-11-30T21:30:00.000Z");
  });
  it("cbe pdf with a month name", () => {
    expect(parseCbePdfDate("Nov 15, 2026, 1:43 PM")?.toISOString()).toBe("2026-11-15T10:43:00.000Z");
    expect(parseCbePdfDate("Sept 3, 2026, 9:05 AM")?.toISOString()).toBe("2026-09-03T06:05:00.000Z");
    expect(parseCbePdfDate("Foo 3, 2026, 9:05 AM")).toBeNull();
  });
  it("cbe pdf, including 12 AM / 12 PM", () => {
    expect(parseCbePdfDate("12/1/2026, 12:10:00 AM")?.toISOString()).toBe("2026-11-30T21:10:00.000Z");
    expect(parseCbePdfDate("12/1/2026, 12:10:00 PM")?.toISOString()).toBe("2026-12-01T09:10:00.000Z");
  });
  it("cbe api keeps an explicit zone", () => {
    expect(parseCbeApiDate("2026-11-26T11:05:09Z")?.toISOString()).toBe("2026-11-26T11:05:09.000Z");
  });
});
