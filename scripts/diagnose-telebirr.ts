// Try several ways of requesting one Telebirr receipt and report which ones work.
//   npm run diagnose:telebirr -- <transaction number>
// Prints only timings, status, size and whether the receipt labels are present (no names).
import https from "node:https";
import { fetch as undiciFetch } from "undici";
import { TELEBIRR_RECEIPT_URL, normalizeTelebirrReference } from "../src/providers/telebirr.ts";

const ref = normalizeTelebirrReference(process.argv[2] ?? "");
if (!ref) {
  console.error("usage: npm run diagnose:telebirr -- <transaction number or receipt link>");
  process.exit(1);
}
const url = TELEBIRR_RECEIPT_URL + ref;
const CHROME_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";
const TIMEOUT = 15_000;

type Outcome = { status: number; body: string };

function viaHttps(headers: Record<string, string>, family?: 4 | 6): Promise<Outcome> {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers, family, timeout: TIMEOUT }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf8") }));
      res.on("error", reject);
    });
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", reject);
  });
}

async function viaFetch(f: typeof undiciFetch | typeof fetch, headers: Record<string, string>): Promise<Outcome> {
  const res = await f(url, { headers, signal: AbortSignal.timeout(TIMEOUT) });
  return { status: res.status, body: await res.text() };
}

const variants: [string, () => Promise<Outcome>][] = [
  ["undici fetch, Chrome UA (current)", () => viaFetch(undiciFetch, { "User-Agent": CHROME_UA })],
  ["undici fetch, curl UA", () => viaFetch(undiciFetch, { "User-Agent": "curl/8.9.1", Accept: "*/*" })],
  ["node built-in fetch, no headers", () => viaFetch(fetch, {})],
  ["node https, curl UA", () => viaHttps({ "User-Agent": "curl/8.9.1", Accept: "*/*" })],
  ["node https, Chrome UA", () => viaHttps({ "User-Agent": CHROME_UA })],
  ["node https, curl UA, IPv4 only", () => viaHttps({ "User-Agent": "curl/8.9.1", Accept: "*/*" }, 4)],
];

for (const [name, run] of variants) {
  const started = Date.now();
  try {
    const { status, body } = await run();
    const labels = /Payer Name/i.test(body) && /Settled Amount/i.test(body);
    console.log(`OK   ${name}: HTTP ${status}, ${body.length} bytes, receipt labels: ${labels ? "yes" : "no"}, ${Date.now() - started} ms`);
  } catch (err) {
    const e = err as Error & { cause?: { code?: string } };
    console.log(`FAIL ${name}: ${e.cause?.code ?? e.name}: ${e.message}, ${Date.now() - started} ms`);
  }
}
