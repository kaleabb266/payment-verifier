import { hashApiKey } from "./auth.ts";
import { MemoryStore } from "./store/memory.ts";
import { DEFAULT_SCHEMA, PostgresStore } from "./store/postgres.ts";
import type { Store } from "./store/types.ts";

export const config = {
  port: Number(process.env.PORT ?? 8787),
  rateLimitPerMinute: Number(process.env.RATE_LIMIT_PER_MINUTE ?? 60),
};

/** Postgres when DATABASE_URL is set; otherwise an in-memory store for local use. */
export async function createStore(): Promise<{ store: Store; description: string }> {
  const url = process.env.DATABASE_URL;
  if (url) {
    const schema = process.env.DATABASE_SCHEMA ?? DEFAULT_SCHEMA;
    return { store: new PostgresStore({ url, schema }), description: `postgres (schema ${schema})` };
  }

  const store = new MemoryStore();
  const devKey = process.env.DEV_API_KEY;
  if (devKey) await store.createApp("dev", hashApiKey(devKey));
  return {
    store,
    description: devKey ? "in-memory (DEV_API_KEY accepted)" : "in-memory (no API keys yet)",
  };
}
