import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.ts";
import { hashApiKey } from "../src/auth.ts";
import { MemoryStore } from "../src/store/memory.ts";
import type { Fetchers } from "../src/verify/service.ts";

const KEY = "pv_test_key";
const fetchers: Fetchers = {
  telebirr: async () => ({
    kind: "found",
    receipt: {
      provider: "telebirr",
      transactionId: "CHQ0FJ403O",
      status: "Completed",
      amount: 1375,
      payerName: "Abebe Kebede",
      payerAccount: null,
      receiverName: "Selam Tesfaye",
      receiverAccount: "2519****5678",
      paidAt: new Date("2026-11-26T11:05:09Z"),
      note: null,
    },
  }),
  cbe: async () => ({ kind: "not_found", detail: "" }),
};

const body = {
  provider: "telebirr",
  reference: "CHQ0FJ403O",
  expectedReceiver: { account: "0912345678" },
  minAmount: 1375,
  paidAfter: "2026-11-26T13:00:00+03:00",
  orderRef: "ST-7KQ4PX",
};

let api: ReturnType<typeof createApp>;
const makeApi = async (rateLimitPerMinute: number) => {
  const store = new MemoryStore();
  await store.createApp("test", hashApiKey(KEY));
  return createApp({ store, fetchers, rateLimitPerMinute });
};
beforeEach(async () => {
  api = await makeApi(100);
});

const post = (payload: unknown, headers: Record<string, string> = { authorization: `Bearer ${KEY}` }) =>
  api.request("/v1/verify", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof payload === "string" ? payload : JSON.stringify(payload),
  });

describe("HTTP API", () => {
  it("has an open health check", async () => {
    const res = await api.request("/health");
    expect(res.status).toBe(200);
  });

  it("needs a valid API key", async () => {
    expect((await post(body, {})).status).toBe(401);
    expect((await post(body, { authorization: "Bearer wrong" })).status).toBe(401);
    expect((await post(body, { "x-api-key": KEY })).status).toBe(200);
  });

  it("verifies a payment", async () => {
    const res = await post(body);
    expect(res.status).toBe(200);
    const json = (await res.json()) as { status: string; checkId: string };
    expect(json.status).toBe("verified");
    expect(json.checkId).toMatch(/[0-9a-f-]{36}/);
  });

  it("explains a bad request", async () => {
    const res = await post({ ...body, minAmount: -5, expectedReceiver: {} });
    expect(res.status).toBe(400);
    const json = (await res.json()) as { issues: { path: string }[] };
    expect(json.issues.map((i) => i.path).sort()).toEqual(["expectedReceiver", "minAmount"]);
    expect((await post("not json")).status).toBe(400);
    expect((await post({ ...body, extra: 1 })).status).toBe(400);
    expect((await post({ ...body, paidAfter: "yesterday" })).status).toBe(400);
  });

  it("rate-limits each app", async () => {
    api = await makeApi(3);
    for (let i = 0; i < 3; i++) expect((await post(body)).status).toBe(200);
    const res = await post(body);
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBeTruthy();
  });
});
