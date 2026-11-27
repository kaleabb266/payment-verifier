// Library entry point: use the verifier inside an app, with no HTTP service.
//
//   import { verifyPayment, PostgresStore } from "payment-verifier";
//   const store = new PostgresStore({ sql, schema: "my_shop", tablePrefix: "pv_" });
//   const result = await verifyPayment("my-shop", { provider, reference, ... }, { store });
//
// The HTTP service lives at "payment-verifier/server".

export { verifyPayment, liveFetchers } from "./verify/service.ts";
export type { VerifyRequest, VerifyResponse, Fetchers } from "./verify/service.ts";
export type { Reason, ReasonCode, VerifyStatus } from "./verify/checks.ts";
export { accountMatches, nameMatches } from "./verify/match.ts";

export { PostgresStore } from "./store/postgres.ts";
export type { PostgresStoreOptions } from "./store/postgres.ts";
export { MemoryStore } from "./store/memory.ts";
export { schemaSql } from "./store/schema-sql.ts";
export type { TableLocation } from "./store/schema-sql.ts";
export type { Store, CheckRecord, ClaimResult } from "./store/types.ts";

export { normalizeTelebirrReference, fetchTelebirrReceipt } from "./providers/telebirr.ts";
export { parseCbeReference, fetchCbeReceipt } from "./providers/cbe.ts";
export type { CbeReference } from "./providers/cbe.ts";
export type { Provider, Receipt, FetchResult } from "./providers/types.ts";
