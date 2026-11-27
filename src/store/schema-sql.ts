// The verifier's tables as SQL, so each host app can put them where it's allowed to:
//  - standalone service: its own schema, e.g. payment_verifier.checks
//  - inside an app: the app's schema with a prefix, e.g. my_shop.pv_checks

export interface TableLocation {
  /** Postgres schema. Default "payment_verifier". */
  schema?: string;
  /** Prefix for table names, e.g. "pv_". Default "". */
  tablePrefix?: string;
}

const IDENT = /^[a-z_][a-z0-9_]*$/;

export function resolveLocation(loc: TableLocation = {}): { schema: string; prefix: string } {
  const schema = loc.schema ?? "payment_verifier";
  const prefix = loc.tablePrefix ?? "";
  if (!IDENT.test(schema)) throw new Error(`invalid schema name "${schema}"`);
  if (prefix && !/^[a-z0-9_]*$/.test(prefix)) throw new Error(`invalid table prefix "${prefix}"`);
  return { schema, prefix };
}

/**
 * SQL that creates the tables (safe to re-run).
 * - `createSchema`: also run CREATE SCHEMA IF NOT EXISTS. Leave it off when the login
 *   may only use an existing schema (e.g. a shared AletCloud database).
 * - `includeApps`: the API-key table, needed only by the standalone HTTP service.
 */
export function schemaSql(
  options: TableLocation & { createSchema?: boolean; includeApps?: boolean } = {},
): string {
  const { schema, prefix } = resolveLocation(options);
  const t = (name: string) => `"${schema}"."${prefix}${name}"`;
  const parts: string[] = [];

  if (options.createSchema) parts.push(`CREATE SCHEMA IF NOT EXISTS "${schema}";`);

  if (options.includeApps) {
    parts.push(`-- Each calling app of the HTTP service. Only a SHA-256 hash of its key is kept.
CREATE TABLE IF NOT EXISTS ${t("apps")} (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL,
  key_hash    text NOT NULL UNIQUE,
  disabled    boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now()
);`);
  }

  parts.push(`-- A transaction that has paid for an order. The primary key stops one payment
-- from paying for two orders in the same app.
CREATE TABLE IF NOT EXISTS ${t("used_transactions")} (
  app_id          text NOT NULL,
  provider        text NOT NULL CHECK (provider IN ('telebirr', 'cbe')),
  transaction_id  text NOT NULL,
  order_ref       text,
  claimed_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (app_id, provider, transaction_id)
);`);

  parts.push(`-- Every check, for the log. Holds only the receipt fields we need.
CREATE TABLE IF NOT EXISTS ${t("checks")} (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  app_id          text NOT NULL,
  provider        text NOT NULL,
  reference       text NOT NULL,
  order_ref       text,
  status          text NOT NULL CHECK (status IN ('verified', 'rejected', 'needs_manual')),
  reasons         jsonb NOT NULL DEFAULT '[]',
  transaction_id  text,
  amount          numeric(14, 2),
  payer_name      text,
  receiver_name   text,
  paid_at         timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now()
);`);

  parts.push(
    `CREATE INDEX IF NOT EXISTS "${prefix}checks_app_created_idx" ON ${t("checks")} (app_id, created_at DESC);`,
  );
  parts.push(
    `CREATE INDEX IF NOT EXISTS "${prefix}checks_order_idx" ON ${t("checks")} (app_id, order_ref);`,
  );

  return parts.join("\n\n") + "\n";
}
