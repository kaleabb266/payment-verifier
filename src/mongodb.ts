// "payment-verifier/mongodb": the verifier with the MongoDB store. Doesn't load `postgres`.
//
//   import { verifyPayment, MongoStore } from "payment-verifier/mongodb";
//   const store = new MongoStore({ db: client.db("my_app"), collectionPrefix: "pv_" });
//   await store.ensureIndexes();
//   const result = await verifyPayment("my-app", { provider, reference, ... }, { store });

export * from "./core.ts";
export { MongoStore } from "./store/mongo.ts";
export type { MongoStoreOptions, MongoDbLike, MongoCollectionLike } from "./store/mongo.ts";
