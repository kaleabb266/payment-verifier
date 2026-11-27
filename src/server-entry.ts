// "payment-verifier/server": the optional HTTP service (Hono), for when several apps,
// or apps hosted outside Ethiopia, should share one deployed verifier.
export { createApp } from "./app.ts";
export type { AppDeps } from "./app.ts";
export { generateApiKey, hashApiKey } from "./auth.ts";
