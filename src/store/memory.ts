import { randomUUID } from "node:crypto";
import type { Provider } from "../providers/types.ts";
import type { App, CheckRecord, ClaimResult, Store } from "./types.ts";

/** In-memory store for local development and tests. Everything is lost on restart. */
export class MemoryStore implements Store {
  private apps = new Map<string, App>(); // keyHash → app
  private claims = new Map<string, { orderRef: string | null; claimedAt: Date }>();
  readonly checks: (CheckRecord & { id: string; createdAt: Date })[] = [];

  async findAppByKeyHash(keyHash: string): Promise<App | null> {
    return this.apps.get(keyHash) ?? null;
  }

  async createApp(name: string, keyHash: string): Promise<App> {
    const app = { id: randomUUID(), name };
    this.apps.set(keyHash, app);
    return app;
  }

  async findClaim(appId: string, provider: Provider, transactionId: string) {
    return this.claims.get(claimKey(appId, provider, transactionId)) ?? null;
  }

  async claimTransaction(
    appId: string,
    provider: Provider,
    transactionId: string,
    orderRef: string | null,
  ): Promise<ClaimResult> {
    const key = claimKey(appId, provider, transactionId);
    const existing = this.claims.get(key);
    if (!existing) {
      this.claims.set(key, { orderRef, claimedAt: new Date() });
      return { claimed: true };
    }
    if (orderRef !== null && existing.orderRef === orderRef) return { claimed: true };
    return { claimed: false, ...existing };
  }

  async logCheck(record: CheckRecord): Promise<string> {
    const id = randomUUID();
    this.checks.push({ ...record, id, createdAt: new Date() });
    return id;
  }

  async close(): Promise<void> {}
}

function claimKey(appId: string, provider: Provider, transactionId: string): string {
  return `${appId}|${provider}|${transactionId}`;
}
