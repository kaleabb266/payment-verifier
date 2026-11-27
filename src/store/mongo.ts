import { randomUUID } from "node:crypto";
import type { Provider } from "../providers/types.ts";
import type { App, CheckRecord, ClaimResult, Store } from "./types.ts";

// MongoDB store. It takes the host app's own `Db` (from the official `mongodb` driver, or
// `mongoose.connection.db`), so this package needs no MongoDB dependency of its own.
//
//   const store = new MongoStore({ db: client.db("my_app"), collectionPrefix: "pv_" });
//   await store.ensureIndexes(); // once, e.g. at startup or in a migration script

/** The few driver methods we use, so any recent `mongodb` Db fits without importing its types. */
export interface MongoCollectionLike {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  insertOne(doc: any): Promise<unknown>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  findOne(filter: any): Promise<any>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  createIndex(spec: any, options?: any): Promise<string>;
}
export interface MongoDbLike {
  collection(name: string): MongoCollectionLike;
}

export interface MongoStoreOptions {
  db: MongoDbLike;
  /** Prefix for collection names. Default "pv_". */
  collectionPrefix?: string;
}

interface UsedTransactionDoc {
  /** `${appId}|${provider}|${transactionId}`: the unique _id is what makes claims atomic. */
  _id: string;
  appId: string;
  provider: Provider;
  transactionId: string;
  orderRef: string | null;
  claimedAt: Date;
}

interface CheckDoc extends CheckRecord {
  _id: string;
  createdAt: Date;
}

interface AppDoc {
  _id: string;
  name: string;
  keyHash: string;
  disabled: boolean;
  createdAt: Date;
}

const DUPLICATE_KEY = 11000;

export class MongoStore implements Store {
  private used: MongoCollectionLike;
  private checks: MongoCollectionLike;
  private apps: MongoCollectionLike;

  constructor(options: MongoStoreOptions) {
    const prefix = options.collectionPrefix ?? "pv_";
    if (!/^[A-Za-z0-9_]*$/.test(prefix)) throw new Error(`invalid collection prefix "${prefix}"`);
    this.used = options.db.collection(`${prefix}used_transactions`);
    this.checks = options.db.collection(`${prefix}checks`);
    this.apps = options.db.collection(`${prefix}apps`);
  }

  /**
   * Create the indexes (safe to re-run). Duplicate protection doesn't depend on these: it
   * uses each document's unique _id. They make lookups and the app-key check fast and unique.
   */
  async ensureIndexes(): Promise<void> {
    await this.checks.createIndex({ appId: 1, createdAt: -1 });
    await this.checks.createIndex({ appId: 1, orderRef: 1 });
    await this.apps.createIndex({ keyHash: 1 }, { unique: true });
  }

  async findAppByKeyHash(keyHash: string): Promise<App | null> {
    const doc = (await this.apps.findOne({ keyHash, disabled: false })) as AppDoc | null;
    return doc ? { id: doc._id, name: doc.name } : null;
  }

  async createApp(name: string, keyHash: string): Promise<App> {
    const doc: AppDoc = { _id: randomUUID(), name, keyHash, disabled: false, createdAt: new Date() };
    await this.apps.insertOne(doc);
    return { id: doc._id, name };
  }

  async findClaim(appId: string, provider: Provider, transactionId: string) {
    const doc = (await this.used.findOne({ _id: claimId(appId, provider, transactionId) })) as
      | UsedTransactionDoc
      | null;
    return doc ? { orderRef: doc.orderRef, claimedAt: new Date(doc.claimedAt) } : null;
  }

  async claimTransaction(
    appId: string,
    provider: Provider,
    transactionId: string,
    orderRef: string | null,
  ): Promise<ClaimResult> {
    const doc: UsedTransactionDoc = {
      _id: claimId(appId, provider, transactionId),
      appId,
      provider,
      transactionId,
      orderRef,
      claimedAt: new Date(),
    };
    try {
      await this.used.insertOne(doc);
      return { claimed: true };
    } catch (err) {
      if ((err as { code?: number }).code !== DUPLICATE_KEY) throw err;
    }
    const existing = await this.findClaim(appId, provider, transactionId);
    if (!existing) return { claimed: false, orderRef: null, claimedAt: new Date() };
    if (orderRef !== null && existing.orderRef === orderRef) return { claimed: true };
    return { claimed: false, ...existing };
  }

  async logCheck(record: CheckRecord): Promise<string> {
    const doc: CheckDoc = { _id: randomUUID(), ...record, createdAt: new Date() };
    await this.checks.insertOne(doc);
    return doc._id;
  }

  /** The host app owns the connection, so there's nothing to close here. */
  async close(): Promise<void> {}
}

function claimId(appId: string, provider: Provider, transactionId: string): string {
  return `${appId}|${provider}|${transactionId}`;
}
