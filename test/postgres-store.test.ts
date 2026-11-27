// Runs the Postgres store against a real (embedded) Postgres: PGlite behind a local
// socket, so postgres.js talks to it exactly as it would to AletCloud.
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hashApiKey } from "../src/auth.ts";
import type { Receipt } from "../src/providers/types.ts";
import { PostgresStore } from "../src/store/postgres.ts";
import { schemaSql } from "../src/store/schema-sql.ts";
import { verifyPayment, type Fetchers } from "../src/verify/service.ts";

const PORT = 54000 + Math.floor(Math.random() * 1000);
let db: PGlite;
let server: PGLiteSocketServer;
let sql: postgres.Sql;
let store: PostgresStore;

beforeAll(async () => {
  db = await PGlite.create();
  server = new PGLiteSocketServer({ db, port: PORT, host: "127.0.0.1" });
  await server.start();
  sql = postgres(`postgres://postgres@127.0.0.1:${PORT}/postgres`, { max: 1, onnotice: () => {} });
  // The library-in-an-app layout: the host's schema, prefixed tables.
  await sql.unsafe(
    schemaSql({ schema: "my_shop", tablePrefix: "pv_", createSchema: true, includeApps: true }),
  ).simple();
  store = new PostgresStore({ sql, schema: "my_shop", tablePrefix: "pv_" });
}, 30_000);

afterAll(async () => {
  await store?.close(); // must not close the host's client
  await sql?.end();
  await server?.stop();
  await db?.close();
});

const receipt: Receipt = {
  provider: "cbe",
  transactionId: "FT26316ABCDE",
  status: "COMPLETED",
  amount: 10000,
  payerName: "Abebe Kebede",
  payerAccount: "1********1111",
  receiverName: "Selam Tesfaye Alemu",
  receiverAccount: "1********5678",
  paidAt: new Date("2026-11-11T17:02:00Z"),
  note: null,
};
const fetchers: Fetchers = {
  telebirr: async () => ({ kind: "not_found", detail: "" }),
  cbe: async () => ({ kind: "found", receipt }),
};
const req = (orderRef: string) => ({
  provider: "cbe" as const,
  reference: "https://mbreciept.cbe.com.et/v2-AbC123def456GHI7",
  expectedReceiver: { name: "Selam Tesfaye", account: "1000123455678" },
  minAmount: 10000,
  paidAfter: new Date("2026-11-11T16:00:00Z"),
  orderRef,
});

describe("PostgresStore on real Postgres", () => {
  it("creates prefixed tables in the host schema, and re-running is safe", async () => {
    await sql.unsafe(schemaSql({ schema: "my_shop", tablePrefix: "pv_", includeApps: true })).simple();
    const tables = await sql<{ table_name: string }[]>`
      select table_name from information_schema.tables where table_schema = 'my_shop' order by 1`;
    expect(tables.map((t) => t.table_name)).toEqual(["pv_apps", "pv_checks", "pv_used_transactions"]);
  });

  it("verifies, allows a re-check for the same order and blocks reuse", async () => {
    const first = await verifyPayment("my-shop", req("ST-1"), { store, fetchers });
    expect(first.status).toBe("verified");
    expect(first.checkId).toMatch(/^[0-9a-f-]{36}$/);

    expect((await verifyPayment("my-shop", req("ST-1"), { store, fetchers })).status).toBe("verified");

    const reuse = await verifyPayment("my-shop", req("ST-2"), { store, fetchers });
    expect(reuse.status).toBe("rejected");
    expect(reuse.reasons[0]?.message).toContain("ST-1");

    // A different app has its own record.
    expect((await verifyPayment("other-app", req("X-1"), { store, fetchers })).status).toBe("verified");
  });

  it("logs every check with only the needed receipt fields", async () => {
    const rows = await sql`
      select status, order_ref, transaction_id, amount::float as amount, reasons
      from my_shop.pv_checks where app_id = 'my-shop' order by created_at`;
    expect(rows.map((r) => [r.status, r.order_ref])).toEqual([
      ["verified", "ST-1"],
      ["verified", "ST-1"],
      ["rejected", "ST-2"],
    ]);
    expect(rows[0]).toMatchObject({ transaction_id: "FT26316ABCDE", amount: 10000 });
    expect(rows[2]!.reasons).toEqual([expect.objectContaining({ code: "already_used" })]);
  });

  it("only lets one of two racing orders claim a payment", async () => {
    const r = { ...receipt, transactionId: "FT26316RACE1" };
    const racers: Fetchers = { ...fetchers, cbe: async () => ({ kind: "found", receipt: r }) };
    const results = await Promise.all(
      ["RACE-A", "RACE-B", "RACE-C"].map((o) => verifyPayment("my-shop", req(o), { store, fetchers: racers })),
    );
    expect(results.filter((x) => x.status === "verified")).toHaveLength(1);
  });

  it("works on a client configured the way drizzle-orm configures it", async () => {
    // drizzle-orm/postgres-js makes these types pass through untouched (seen in a real app,
    // where it broke json and timestamp parameters). PGlite takes one connection, so apply
    // the same settings to the test client for this test and restore them afterwards.
    const pass = (v: unknown) => v;
    const opts = sql.options as unknown as {
      parsers: Record<string, unknown>;
      serializers: Record<string, unknown>;
    };
    const saved = { parsers: { ...opts.parsers }, serializers: { ...opts.serializers } };
    for (const type of ["1184", "1082", "1083", "1114", "1182", "1185", "1115", "1231"]) {
      opts.parsers[type] = pass;
      opts.serializers[type] = pass;
    }
    opts.serializers["114"] = pass;
    opts.serializers["3802"] = pass;
    try {
      const s2 = new PostgresStore({ sql, schema: "my_shop", tablePrefix: "pv_" });
      const r = { ...receipt, transactionId: "FT26316DRZL1" };
      const f: Fetchers = { ...fetchers, cbe: async () => ({ kind: "found", receipt: r }) };
      const ok = await verifyPayment("drizzle-app", req("D-1"), { store: s2, fetchers: f });
      expect(ok.status).toBe("verified");
      const reuse = await verifyPayment("drizzle-app", req("D-2"), { store: s2, fetchers: f });
      expect(reuse.reasons.map((x) => x.code)).toEqual(["already_used"]);
      const claim = await s2.findClaim("drizzle-app", "cbe", "FT26316DRZL1");
      expect(claim?.claimedAt).toBeInstanceOf(Date);
      expect(Number.isNaN(claim!.claimedAt.getTime())).toBe(false);
      const [row] = await sql`
        select paid_at::text as paid_at, jsonb_typeof(reasons) as kind, reasons->0->>'code' as code
        from my_shop.pv_checks where order_ref = 'D-2'`;
      expect(new Date(row!.paid_at).toISOString()).toBe("2026-11-11T17:02:00.000Z");
      expect(row!.kind).toBe("array"); // stored as JSON, not a JSON-encoded string
      expect(row!.code).toBe("already_used");
    } finally {
      Object.assign(opts.parsers, saved.parsers);
      Object.assign(opts.serializers, saved.serializers);
    }
  });

  it("stores app keys for the HTTP service", async () => {
    const app = await store.createApp("My Shop", hashApiKey("pv_abc"));
    expect(await store.findAppByKeyHash(hashApiKey("pv_abc"))).toEqual(app);
    expect(await store.findAppByKeyHash(hashApiKey("pv_other"))).toBeNull();
  });
});
