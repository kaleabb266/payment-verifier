// Library entry point: use the verifier inside an app, with no HTTP service.
//
//   import { verifyPayment, PostgresStore } from "payment-verifier";
//   const store = new PostgresStore({ sql, schema: "my_shop", tablePrefix: "pv_" });
//   const result = await verifyPayment("my-shop", { provider, reference, ... }, { store });
//
// This entry loads the `postgres` driver. MongoDB apps should import from
// "payment-verifier/mongodb" instead, which doesn't need it.
// The HTTP service lives at "payment-verifier/server".

export * from "./core.ts";
export { PostgresStore } from "./store/postgres.ts";
export type { PostgresStoreOptions } from "./store/postgres.ts";
export { schemaSql } from "./store/schema-sql.ts";
export type { TableLocation } from "./store/schema-sql.ts";
export { MongoStore } from "./store/mongo.ts";
export type { MongoStoreOptions, MongoDbLike, MongoCollectionLike } from "./store/mongo.ts";
