import { beforeEach, describe, expect, it } from "vitest";
import type { FetchResult, Receipt } from "../src/providers/types.ts";
import { MemoryStore } from "../src/store/memory.ts";
import { verifyPayment, type Fetchers, type VerifyRequest } from "../src/verify/service.ts";

const receipt = (over: Partial<Receipt> = {}): Receipt => ({
  provider: "telebirr",
  transactionId: "CHQ0FJ403O",
  status: "Completed",
  amount: 1375,
  payerName: "Abebe Kebede",
  payerAccount: "2519****4321",
  receiverName: "Selam Tesfaye Alemu",
  receiverAccount: "2519****5678",
  paidAt: new Date("2026-11-26T11:05:09Z"),
  note: "ST-7KQ4PX",
  ...over,
});

const fetchersReturning = (result: FetchResult): Fetchers => ({
  telebirr: async () => result,
  cbe: async () => result,
});

const request = (over: Partial<VerifyRequest> = {}): VerifyRequest => ({
  provider: "telebirr",
  reference: "CHQ0FJ403O",
  expectedReceiver: { name: "Selam Tesfaye", account: "0912345678" },
  minAmount: 1375,
  paidAfter: new Date("2026-11-26T10:00:00Z"),
  orderRef: "ST-7KQ4PX",
  ...over,
});

let store: MemoryStore;
beforeEach(() => {
  store = new MemoryStore();
});

const run = (req: VerifyRequest, result: FetchResult, appId = "app-1") =>
  verifyPayment(appId, req, { store, fetchers: fetchersReturning(result) });

const codes = (r: { reasons: { code: string }[] }) => r.reasons.map((x) => x.code);

describe("verifyPayment", () => {
  it("verifies a good payment and logs it", async () => {
    const r = await run(request(), { kind: "found", receipt: receipt() });
    expect(r.status).toBe("verified");
    expect(r.reasons).toEqual([]);
    expect(r.receipt?.amount).toBe(1375);
    expect(store.checks).toHaveLength(1);
    expect(store.checks[0]).toMatchObject({ status: "verified", transactionId: "CHQ0FJ403O" });
  });

  it("rejects a payment already used for another order, in the same app", async () => {
    await run(request(), { kind: "found", receipt: receipt() });
    const again = await run(request({ orderRef: "ST-OTHER1" }), { kind: "found", receipt: receipt() });
    expect(again.status).toBe("rejected");
    expect(codes(again)).toEqual(["already_used"]);
  });

  it("lets the same order re-check its own payment", async () => {
    await run(request(), { kind: "found", receipt: receipt() });
    const retry = await run(request(), { kind: "found", receipt: receipt() });
    expect(retry.status).toBe("verified");
  });

  it("treats a missing orderRef as a new use", async () => {
    await run(request({ orderRef: undefined }), { kind: "found", receipt: receipt() });
    const again = await run(request({ orderRef: undefined }), { kind: "found", receipt: receipt() });
    expect(codes(again)).toEqual(["already_used"]);
  });

  it("keeps apps separate", async () => {
    await run(request(), { kind: "found", receipt: receipt() }, "app-1");
    const other = await run(request({ orderRef: "X-1" }), { kind: "found", receipt: receipt() }, "app-2");
    expect(other.status).toBe("verified");
  });

  it("rejects too little, the wrong receiver, an unfinished or an old payment", async () => {
    const low = await run(request(), { kind: "found", receipt: receipt({ amount: 1000 }) });
    expect(codes(low)).toEqual(["amount_too_low"]);

    const wrong = await run(request(), { kind: "found", receipt: receipt({ receiverAccount: "2519****0000" }) });
    expect(codes(wrong)).toEqual(["receiver_mismatch"]);

    const pending = await run(request(), { kind: "found", receipt: receipt({ status: "Pending" }) });
    expect(codes(pending)).toEqual(["not_completed"]);

    const old = await run(request(), {
      kind: "found",
      receipt: receipt({ paidAt: new Date("2026-11-20T10:00:00Z") }),
    });
    expect(codes(old)).toEqual(["paid_before_order"]);
    // None of these claimed the transaction.
    const good = await run(request(), { kind: "found", receipt: receipt() });
    expect(good.status).toBe("verified");
  });

  it("allows a few minutes of clock difference around the order time", async () => {
    const r = await run(request(), {
      kind: "found",
      receipt: receipt({ paidAt: new Date("2026-11-26T09:55:00Z") }),
    });
    expect(r.status).toBe("verified");
  });

  it("falls back to the name when the account can't be read", async () => {
    const byName = await run(request(), { kind: "found", receipt: receipt({ receiverAccount: null }) });
    expect(byName.status).toBe("verified");
    const wrongName = await run(request({ reference: "DET1111111", orderRef: "B" }), {
      kind: "found",
      receipt: receipt({ transactionId: "DET1111111", receiverAccount: null, receiverName: "Someone Else" }),
    });
    expect(codes(wrongName)).toEqual(["receiver_mismatch"]);
  });

  it("asks for a manual check when the receiver can't be confirmed", async () => {
    const r = await run(request({ expectedReceiver: { account: "0912345678" } }), {
      kind: "found",
      receipt: receipt({ receiverAccount: null }),
    });
    expect(r.status).toBe("needs_manual");
    expect(codes(r)).toEqual(["receiver_unconfirmed"]);
  });

  it("asks for a manual check when the receipt shows a different ID", async () => {
    const r = await run(request(), { kind: "found", receipt: receipt({ transactionId: "DET9ZZZZZZ" }) });
    expect(r.status).toBe("needs_manual");
    expect(codes(r)).toEqual(["reference_mismatch"]);
  });

  it("asks for a manual check when the provider is down or the page is unreadable", async () => {
    const down = await run(request(), { kind: "unavailable", detail: "telebirr: timeout" });
    expect(down.status).toBe("needs_manual");
    expect(codes(down)).toEqual(["provider_unavailable"]);
    const odd = await run(request(), { kind: "unreadable", detail: "layout changed" });
    expect(codes(odd)).toEqual(["receipt_unreadable"]);
  });

  it("rejects a receipt that doesn't exist, or an invalid reference without fetching", async () => {
    const missing = await run(request(), { kind: "not_found", detail: "404" });
    expect(codes(missing)).toEqual(["receipt_not_found"]);

    let fetched = false;
    const r = await verifyPayment("app-1", request({ reference: "nope" }), {
      store,
      fetchers: { telebirr: async () => ((fetched = true), { kind: "not_found", detail: "" }), cbe: async () => ({ kind: "not_found", detail: "" }) },
    });
    expect(codes(r)).toEqual(["invalid_reference"]);
    expect(fetched).toBe(false);
  });

  it("accepts CBE's upper-case COMPLETED and rejects a failed CBE transfer", async () => {
    const cbeReq = request({
      provider: "cbe",
      reference: "https://mbreciept.cbe.com.et/v2-AbC123def456GHI7",
      expectedReceiver: { account: "1000123455678" },
    });
    const cbeReceipt = (status: string) =>
      receipt({ provider: "cbe", transactionId: "FT26322ABCDE", status, receiverAccount: "1****5678" });
    const failed = await run(cbeReq, { kind: "found", receipt: cbeReceipt("FAILED") });
    expect(codes(failed)).toEqual(["not_completed"]);
    const ok = await run(cbeReq, { kind: "found", receipt: cbeReceipt("COMPLETED") });
    expect(ok.status).toBe("verified");
  });

  it("fills a CBE FT reference's account suffix from the expected receiver account", async () => {
    let asked: unknown = null;
    const r = await verifyPayment(
      "app-1",
      request({
        provider: "cbe",
        reference: "FT26319ABCDE",
        expectedReceiver: { account: "1000 1234 55678" },
      }),
      {
        store,
        fetchers: {
          telebirr: async () => ({ kind: "not_found", detail: "" }),
          cbe: async (ref) => {
            asked = ref;
            return { kind: "not_found", detail: "" };
          },
        },
      },
    );
    expect(asked).toEqual({ kind: "legacy", reference: "FT26319ABCDE", accountSuffix: "23455678" });
    expect(codes(r)).toEqual(["receipt_not_found"]);
  });

  it("handles CBE receipts that show no status", async () => {
    const r = await run(
      request({
        provider: "cbe",
        reference: "https://mbreciept.cbe.com.et/AbC123def456GHI789",
        expectedReceiver: { account: "1000123455678" },
      }),
      {
        kind: "found",
        receipt: receipt({ provider: "cbe", transactionId: "FT24123ABC12", status: null, receiverAccount: "1****5678" }),
      },
    );
    expect(r.status).toBe("verified");
  });
});
