// Register a calling app and print its API key once.
//   npm run app:create -- "My Shop"
// Needs DATABASE_URL; keys made against the in-memory store vanish on restart.
import { generateApiKey, hashApiKey } from "../src/auth.ts";
import { createStore } from "../src/config.ts";

const name = process.argv.slice(2).join(" ").trim();
if (!name) {
  console.error('usage: npm run app:create -- "<app name>"');
  process.exit(1);
}
if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL isn't set. For local testing use DEV_API_KEY in .env.local instead.");
  process.exit(1);
}

const { store } = await createStore();
const key = generateApiKey();
const app = await store.createApp(name, hashApiKey(key));
await store.close();

console.log(`Created app "${app.name}" (${app.id}).`);
console.log("API key (shown only once; store it in the calling app's env as PAYMENT_VERIFIER_KEY):");
console.log(key);
