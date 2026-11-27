// Create the standalone service's schema and tables. Safe to re-run.
//   npm run db:migrate
// Apps that use the verifier as a library add `schemaSql({ schema, tablePrefix })`
// to their own migrations instead.
import postgres from "postgres";
import { schemaSql } from "../src/store/schema-sql.ts";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL isn't set.");
  process.exit(1);
}
const schema = process.env.DATABASE_SCHEMA ?? "payment_verifier";

const sql = postgres(url, { max: 1, onnotice: () => {} });
try {
  await sql.unsafe(schemaSql({ schema, createSchema: true, includeApps: true })).simple();
  console.log(`Schema "${schema}" is up to date.`);
} finally {
  await sql.end();
}
