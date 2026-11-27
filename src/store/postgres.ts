import postgres from "postgres";
import type { Provider } from "../providers/types.ts";
import { resolveLocation, type TableLocation } from "./schema-sql.ts";
import type { App, CheckRecord, ClaimResult, Store } from "./types.ts";

export const DEFAULT_SCHEMA = "payment_verifier";

export type PostgresStoreOptions = TableLocation &
  (
    | {
        /** Reuse the host app's postgres.js client (recommended inside an app). */
        sql: postgres.Sql;
        url?: never;
      }
    | {
        /** Or open a small pool of our own. */
        url: string;
        maxConnections?: number;
        sql?: never;
      }
  );

/** Postgres store. Tables are created by `schemaSql()` (see schema-sql.ts). */
export class PostgresStore implements Store {
  private sql: postgres.Sql;
  private ownsClient: boolean;
  private t: (table: string) => postgres.Helper<string>;

  constructor(options: PostgresStoreOptions) {
    const { schema, prefix } = resolveLocation(options);
    if (options.sql) {
      this.sql = options.sql;
      this.ownsClient = false;
    } else {
      // A small pool: shared databases (e.g. AletCloud free tier) have tight connection limits.
      this.sql = postgres(options.url, {
        max: options.maxConnections ?? 2,
        idle_timeout: 30,
        connect_timeout: 10,
      });
      this.ownsClient = true;
    }
    this.t = (table) => this.sql.identifier(schema, prefix + table) as postgres.Helper<string>;
  }

  async findAppByKeyHash(keyHash: string): Promise<App | null> {
    const rows = await this.sql<App[]>`
      select id::text as id, name from ${this.t("apps")}
      where key_hash = ${keyHash} and not disabled`;
    return rows[0] ?? null;
  }

  async createApp(name: string, keyHash: string): Promise<App> {
    const rows = await this.sql<App[]>`
      insert into ${this.t("apps")} (name, key_hash) values (${name}, ${keyHash})
      returning id::text as id, name`;
    return rows[0]!;
  }

  // Values are passed as text with explicit casts, and timestamps are read back as text. A host
  // app's client may have its own type handling: drizzle-orm, for one, makes json and timestamp
  // values pass through untouched, which breaks postgres.js's own conversions.

  async findClaim(appId: string, provider: Provider, transactionId: string) {
    const rows = await this.sql<{ orderRef: string | null; claimedAt: string }[]>`
      select order_ref as "orderRef", claimed_at::text as "claimedAt" from ${this.t("used_transactions")}
      where app_id = ${appId} and provider = ${provider} and transaction_id = ${transactionId}`;
    const row = rows[0];
    return row ? { orderRef: row.orderRef, claimedAt: new Date(row.claimedAt) } : null;
  }

  async claimTransaction(
    appId: string,
    provider: Provider,
    transactionId: string,
    orderRef: string | null,
  ): Promise<ClaimResult> {
    const inserted = await this.sql`
      insert into ${this.t("used_transactions")} (app_id, provider, transaction_id, order_ref)
      values (${appId}, ${provider}, ${transactionId}, ${orderRef})
      on conflict do nothing
      returning 1`;
    if (inserted.length > 0) return { claimed: true };

    const existing = await this.findClaim(appId, provider, transactionId);
    if (!existing) return { claimed: false, orderRef: null, claimedAt: new Date() };
    if (orderRef !== null && existing.orderRef === orderRef) return { claimed: true };
    return { claimed: false, ...existing };
  }

  async logCheck(r: CheckRecord): Promise<string> {
    const rows = await this.sql<{ id: string }[]>`
      insert into ${this.t("checks")}
        (app_id, provider, reference, order_ref, status, reasons,
         transaction_id, amount, payer_name, receiver_name, paid_at)
      values
        (${r.appId}, ${r.provider}, ${r.reference}, ${r.orderRef}, ${r.status},
         ${JSON.stringify(r.reasons)}::text::jsonb,
         ${r.transactionId}, ${r.amount}, ${r.payerName}, ${r.receiverName},
         ${r.paidAt ? r.paidAt.toISOString() : null}::text::timestamptz)
      returning id::text as id`;
    return rows[0]!.id;
  }

  /** Closes the pool only if this store opened it. */
  async close(): Promise<void> {
    if (this.ownsClient) await this.sql.end({ timeout: 5 });
  }
}
