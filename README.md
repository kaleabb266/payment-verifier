# Payment Verifier

An in-house service that checks Ethiopian payments (Telebirr and CBE) from the transaction ID or receipt link a customer gives. Each calling app sends one request and gets back **verified**, **rejected** or **needs_manual**.

It works the way the open-source [verifier-api](https://github.com/Vixen878/verifier-api) and `tx-verify` do: it opens the provider's own public receipt page and reads it. Screenshots are never trusted. These pages aren't official APIs and can change without notice, so every calling app must keep a manual confirm/reject fallback.

> **Telebirr only answers requests from inside Ethiopia.** It timed out from every Vercel region we tried, so run this service in Ethiopia (e.g. AletCloud).

## Use it inside an app (library)
This is the recommended way while you have one or two apps hosted in Ethiopia. There's no extra hosting, no HTTP and no API key.

```ts
import { verifyPayment, PostgresStore } from "payment-verifier";

// Reuse the app's own postgres.js client; tables go in the app's schema with a prefix.
const store = new PostgresStore({ sql, schema: "my_shop", tablePrefix: "pv_" });

const result = await verifyPayment("my-shop", {
  provider: "telebirr",
  reference: customerInput,                       // transaction number or receipt link
  expectedReceiver: { name: "…", account: "09…" }, // the shop's own details
  minAmount: depositEtb,
  paidAfter: order.createdAt,
  orderRef: order.ref,
}, { store });
// result.status: "verified" | "rejected" | "needs_manual"
```

Create the tables from the app's own migrations. This is safe to re-run, and it doesn't need permission to create schemas:
```ts
import { schemaSql } from "payment-verifier";
schemaSql({ schema: "my_shop", tablePrefix: "pv_" }); // → SQL text for a migration file
```
The app must run **in Ethiopia** (e.g. AletCloud), because Telebirr blocks other countries. `postgres` (v4) is an optional peer dependency, so it comes from the app.

### With MongoDB
Import from `payment-verifier/mongodb`, which doesn't load the Postgres driver, and pass your app's own `Db`. That's the official `mongodb` driver's `client.db(...)`, or `mongoose.connection.db` with Mongoose.

```ts
import { verifyPayment, MongoStore } from "payment-verifier/mongodb";

const store = new MongoStore({ db: client.db("my_app"), collectionPrefix: "pv_" });
await store.ensureIndexes(); // once, e.g. at startup; safe to re-run

const result = await verifyPayment("my-app", { provider, reference, /* … as above */ }, { store });
```
It uses collections `pv_used_transactions`, `pv_checks` and, for the HTTP service only, `pv_apps`. Each used transaction is stored under a unique `_id`, which is what makes the "one payment, one order" rule safe, even when two orders try to claim the same payment at once.

### Installing
```bash
npm i "github:kaleabb266/payment-verifier#v0.2.1"
npm approve-scripts payment-verifier   # npm 11+: let it build on install
```
In Next.js, add `serverExternalPackages: ["payment-verifier"]` to `next.config`.

## Run the HTTP service locally
```bash
npm install
cp .env.example .env.local     # then set DEV_API_KEY=pv_dev_local_only
npm run dev                    # http://localhost:8787
npm test                       # unit + HTTP tests, no network
```
Without `DATABASE_URL` it uses an in-memory store, which forgets everything on restart.

Read a single real receipt without the API, to check the readers:
```bash
npm run receipt -- telebirr CHQ0FJ403O
npm run receipt -- cbe https://mbreciept.cbe.com.et/<token>
npm run receipt -- cbe FT24123ABC12 12345678     # FT ref + last 8 digits of receiver account
```

With Postgres, set `DATABASE_URL` (and optionally `DATABASE_SCHEMA`, default `payment_verifier`), then run:
```bash
npm run db:migrate
npm run app:create -- "My Shop"    # prints the app's API key once
```

## API

### `POST /v1/verify`
Send `Authorization: Bearer <api key>` (or `X-Api-Key`).

```json
{
  "provider": "telebirr",
  "reference": "CHQ0FJ403O",
  "expectedReceiver": { "name": "Selam Tesfaye", "account": "0912345678" },
  "minAmount": 1375,
  "paidAfter": "2026-11-26T13:00:00+03:00",
  "orderRef": "ST-7KQ4PX"
}
```

| Field | Notes |
|---|---|
| `provider` | `telebirr` or `cbe` |
| `reference` | Telebirr transaction number or receipt link; CBE `mbreciept.cbe.com.et` link/token, `FT…` reference, or old `apps.cbe.com.et:100` link |
| `accountSuffix` | CBE `FT…` references only: last 8 digits of the receiver's account. Usually leave it out: it's taken from `expectedReceiver.account` (your own account), so customers never need to type it. |
| `expectedReceiver` | Your Telebirr number or bank account, and/or the account name. At least one is required. The account is checked first; the name is used when the receipt hides too much of the account. |
| `minAmount` | ETB. The payment must be at least this much. |
| `paidAfter` | Optional. Usually when the order was placed. Payments before it are rejected (10 minutes of clock difference allowed). |
| `orderRef` | Optional but recommended. Your order ID. Re-checking the same order is allowed; using the payment for a different order is not. |

Response:
```json
{
  "checkId": "3ecc831b-…",
  "status": "verified",
  "reasons": [],
  "receipt": {
    "transactionId": "CHQ0FJ403O", "amount": 1375,
    "payerName": "…", "receiverName": "…", "receiverAccount": "2519****5678",
    "paidAt": "2026-11-26T11:05:09.000Z", "note": "ST-7KQ4PX"
  }
}
```

| `status` | Meaning | What the app should do |
|---|---|---|
| `verified` | Every check passed, and the transaction is now tied to this order | Mark the deposit paid |
| `rejected` | Definitely not acceptable (see `reasons`) | Tell the customer why; the owner can still override |
| `needs_manual` | Couldn't confirm: provider down, page unreadable, receiver hidden… | Queue for the owner to check in their banking app |

Reason codes:
- `invalid_reference`, `receipt_not_found`: the reference is wrong or no receipt exists for it.
- `not_completed`, `receiver_mismatch`, `amount_too_low`, `paid_before_order`: the payment fails one of the checks.
- `already_used`: this transaction was already accepted for another order (tracked per app).
- `provider_unavailable`, `receipt_unreadable`, `receiver_unconfirmed`, `payment_date_unknown`, `reference_mismatch`: the service couldn't confirm something, so a person should check.

Errors: `400 invalid_request` (with `issues`), `401 unauthorized`, `429 rate_limited` (with `Retry-After`).

### `GET /health`
Returns `{ "ok": true }` and needs no key.

## What's stored
- **`apps`:** each app's name and a SHA-256 hash of its key. The key itself is never stored.
- **`used_transactions`:** which transaction paid for which order.
- **`checks`:** one log row per check: status, reasons, transaction ID, amount, payer and receiver names, payment time.

No raw receipt pages are kept.
