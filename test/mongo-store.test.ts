import { MongoClient } from "mongodb";
import { describe, expect, it } from "vitest";
import { hashApiKey } from "../src/auth.ts";
import { MongoStore, type MongoCollectionLike, type MongoDbLike } from "../src/mongodb.ts";
import type { Receipt } from "../src/providers/types.ts";
import { verifyPayment, type Fetchers } from "../src/verify/service.ts";

// A stand-in for a MongoDB database that behaves like the real one where the store relies on
// it: a duplicate _id (or a duplicate in a unique index) fails with error code 11000, and
// findOne matches on field equality.
class FakeCollection implements MongoCollectionLike {
  docs = new Map<string, Record<string, unknown>>();
  unique: string[] = [];
  indexes: unknown[] = [];

  async insertOne(doc: Record<string, unknown>) {
    const id = String(doc._id);
    const clash =
      this.docs.has(id) || this.unique.some((f) => [...this.docs.values()].some((d) => d[f] === doc[f]));
    if (clash) throw Object.assign(new Error("E11000 duplicate key error"), { code: 11000 });
    this.docs.set(id, structuredClone(doc));
    return { acknowledged: true, insertedId: doc._id };
  }
  async findOne(filter: Record<string, unknown>) {
    for (const d of this.docs.values()) {
      if (Object.entries(filter).every(([k, v]) => d[k] === v)) return structuredClone(d);
    }
    return null;
  }
  async createIndex(spec: Record<string, number>, options?: { unique?: boolean }) {
    this.indexes.push(spec);
    if (options?.unique) this.unique.push(...Object.keys(spec));
    return Object.keys(spec).join("_");
  }
}
class FakeDb implements MongoDbLike {
  cols = new Map<string, FakeCollection>();
  collection(name: string) {
    if (!this.cols.has(name)) this.cols.set(name, new FakeCollection());
    return this.cols.get(name)!;
  }
}

const receipt: Receipt = {
  provider: "telebirr",
  transactionId: "CHQ0FJ403O",
  status: "Completed",
  amount: 100,
  payerName: "Abebe Kebede",
  payerAccount: "2519****4321",
  receiverName: "Selam Tesfaye Alemu",
  receiverAccount: "2519****5678",
  paidAt: new Date("2026-11-27T12:30:00Z"),
  note: null,
};
const fetchers: Fetchers = {
  telebirr: async () => ({ kind: "found", receipt }),
  cbe: async () => ({ kind: "not_found", detail: "" }),
};
const req = (orderRef: string) => ({
  provider: "telebirr" as const,
  reference: "CHQ0FJ403O",
  expectedReceiver: { name: "Selam Tesfaye", account: "0912345678" },
  minAmount: 100,
  paidAfter: new Date("2026-11-27T12:00:00Z"),
  orderRef,
});

describe("MongoStore", () => {
  it("uses prefixed collections and creates indexes", async () => {
    const db = new FakeDb();
    const store = new MongoStore({ db, collectionPrefix: "pv_" });
    await store.ensureIndexes();
    expect([...db.cols.keys()].sort()).toEqual(["pv_apps", "pv_checks", "pv_used_transactions"]);
    expect(db.collection("pv_checks").indexes).toHaveLength(2);
    expect(db.collection("pv_apps").unique).toEqual(["keyHash"]);
  });

  it("verifies, allows a re-check for the same order, and blocks reuse", async () => {
    const db = new FakeDb();
    const store = new MongoStore({ db });
    expect((await verifyPayment("my-app", req("A-1"), { store, fetchers })).status).toBe("verified");
    expect((await verifyPayment("my-app", req("A-1"), { store, fetchers })).status).toBe("verified");
    const reuse = await verifyPayment("my-app", req("A-2"), { store, fetchers });
    expect(reuse.status).toBe("rejected");
    expect(reuse.reasons[0]).toMatchObject({ code: "already_used" });
    expect(reuse.reasons[0]!.message).toContain("A-1");
    // Another app keeps its own record.
    expect((await verifyPayment("other-app", req("B-1"), { store, fetchers })).status).toBe("verified");
  });

  it("stores claims under a unique _id and logs checks as plain documents", async () => {
    const db = new FakeDb();
    const store = new MongoStore({ db });
    await verifyPayment("my-app", req("A-1"), { store, fetchers });
    const claim = await db.collection("pv_used_transactions").findOne({ _id: "my-app|telebirr|CHQ0FJ403O" });
    expect(claim).toMatchObject({ appId: "my-app", orderRef: "A-1", transactionId: "CHQ0FJ403O" });
    expect(claim!.claimedAt).toBeInstanceOf(Date);
    const check = await db.collection("pv_checks").findOne({ orderRef: "A-1" });
    expect(check).toMatchObject({ status: "verified", amount: 100, reasons: [] });
    expect(check!.paidAt).toEqual(new Date("2026-11-27T12:30:00Z"));
  });

  it("lets only one of several racing orders claim a payment", async () => {
    const store = new MongoStore({ db: new FakeDb() });
    const results = await Promise.all(
      ["R-1", "R-2", "R-3"].map((o) => verifyPayment("my-app", req(o), { store, fetchers })),
    );
    expect(results.filter((r) => r.status === "verified")).toHaveLength(1);
  });

  it("passes on errors other than duplicates", async () => {
    const db = new FakeDb();
    db.collection("pv_used_transactions").insertOne = async () => {
      throw Object.assign(new Error("network"), { code: 6 });
    };
    const store = new MongoStore({ db });
    await expect(store.claimTransaction("my-app", "telebirr", "X", "A-1")).rejects.toThrow("network");
  });

  it("stores app keys for the HTTP service, unique by hash", async () => {
    const store = new MongoStore({ db: new FakeDb() });
    await store.ensureIndexes();
    const app = await store.createApp("My App", hashApiKey("pv_abc"));
    expect(await store.findAppByKeyHash(hashApiKey("pv_abc"))).toEqual(app);
    expect(await store.findAppByKeyHash(hashApiKey("pv_x"))).toBeNull();
    await expect(store.createApp("Copy", hashApiKey("pv_abc"))).rejects.toMatchObject({ code: 11000 });
  });

  it("accepts a real mongodb driver Db (type check; no server needed)", () => {
    const client = new MongoClient("mongodb://127.0.0.1:1/never-connects");
    const store = new MongoStore({ db: client.db("my_app") });
    expect(store).toBeInstanceOf(MongoStore);
  });

  it("rejects an unsafe collection prefix", () => {
    expect(() => new MongoStore({ db: new FakeDb(), collectionPrefix: "pv.$x" })).toThrow();
  });
});
