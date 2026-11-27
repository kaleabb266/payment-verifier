# Payment Verifier

Checks Ethiopian payments (Telebirr, CBE) from the transaction ID or receipt link a customer gives. It's used mainly as a **library** inside each app; there's also an optional HTTP service. It's modelled on the open-source `verifier-api` and `tx-verify` and on the hosted verify.et. See `docs/research.md` and `README.md`.

**This repo is public.** Never commit:
- real names, phone or account numbers, transaction IDs or receipts;
- anything from `.local/` or `docs/*.pdf`.

Test copies of receipt pages must be anonymised. Private notes go in `CLAUDE.local.md`, which git ignores.

## Layout
- `src/providers/`: the receipt readers. `telebirr.ts` reads HTML; `cbe.ts` reads the JSON API and PDFs.
- `src/verify/`: the rules (`checks.ts`, `match.ts`) and the flow (`service.ts`).
- `src/store/`: storage.
  - In-memory, Postgres (`schemaSql()` generates the tables SQL) or MongoDB (`MongoStore`, with `ensureIndexes()`).
- Entry points:
  - `src/index.ts`: everything; loads `postgres`.
  - `src/mongodb.ts`: the core plus `MongoStore`; no `postgres`.
  - `src/postgres.ts`: the core plus `PostgresStore`.
  - `src/core.ts`: shared by the entries above; no database.
  - `src/server-entry.ts`: the HTTP service.
- `src/app.ts` is the Hono API.

## Use as a library
- `PostgresStore({ sql, schema, tablePrefix })` reuses the host app's postgres.js client.
- The host app adds `schemaSql({ schema, tablePrefix })` to its own migrations. That way it works with logins that can't create schemas.
- The host must run **in Ethiopia**, because Telebirr blocks other countries.

## Commands
- `npm test` runs everything with no network. It includes Postgres tests on embedded PGlite.
- `npm run dev` starts the HTTP service on :8787. Set `DEV_API_KEY` in `.env.local`.
- `npm run receipt -- telebirr <ref> [--save]`, `npm run receipt -- cbe <link | FT… suffix>` and `npm run receipt -- cbe-pdf <file>` read one real receipt. `--save` writes the raw page to `.local/`.
- `npm run diagnose:telebirr -- <ref>` tries several request styles against Telebirr.

## What we learned from real receipts (2026-11-27)
**Telebirr**
- The page nests tables, so the reader only uses innermost cells.
- An unknown ID returns HTTP 200 with "This request is not correct", which is treated as `not_found`.
- Requests sometimes stall: one retry, 12 s each.
- Phone numbers show masked as `2519****1234`.
- Can't be reached from Vercel (iad1, fra1, bom1 and cpt1 all timed out).

**CBE links** (`mbreciept.cbe.com.et/<token>`)
- The JSON has `status: "COMPLETED"`, which is checked.
- Dates are UTC with `Z`.
- `amountCredited` is what the receiver got.

**CBE PDFs** (`apps.cbe.com.et:100/?id=FT…<8 digits>`)
- Real PDF text has "Customer Receipt Status: COMPLETED" and dates like "Nov 15, 2026, 1:43 PM" (Addis time).
- Errors come back as HTTP 500 with JSON: "receipt is under maintenance" (`unavailable`) or "Receipt link is not correct" (`not_found`).
- A successful live download hasn't been seen yet.
- The 8-digit suffix defaults to the last 8 digits of `expectedReceiver.account`.

**Not handled yet:** CBE → Telebirr transfers. They show the receiver as "Tele Birr Settlement Account", with note `TeleB<phone>`.

## Hosting notes
- Telebirr needs an Ethiopian host.
- The HTTP service (`src/server.ts`) can be deployed later, when several apps, or apps hosted abroad, need one shared verifier.
