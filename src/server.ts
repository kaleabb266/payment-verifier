import { serve } from "@hono/node-server";
import { createApp } from "./app.ts";
import { config, createStore } from "./config.ts";

const { store, description } = await createStore();
const app = createApp({ store, rateLimitPerMinute: config.rateLimitPerMinute });

const server = serve({ fetch: app.fetch, port: config.port }, (info) => {
  console.log(`payment-verifier listening on http://localhost:${info.port} (store: ${description})`);
});

const shutdown = async () => {
  server.close();
  await store.close();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
