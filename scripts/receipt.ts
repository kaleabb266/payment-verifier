// Fetch and read one receipt, and print what we found. No database, no checks.
//   npm run receipt -- telebirr CHQ0FJ403O
//   npm run receipt -- cbe https://mbreciept.cbe.com.et/<token>
//   npm run receipt -- cbe FT24123ABC12 12345678
// With no arguments it uses TEST_TELEBIRR_REF / TEST_CBE_REF from .env.local.
// The output contains real names; don't paste it anywhere public.
// Add --save to also write the raw Telebirr page to .local/ (git-ignored) for debugging.
import { mkdir, writeFile } from "node:fs/promises";
import { fetchCbeReceipt, parseCbeReference } from "../src/providers/cbe.ts";
import { httpGet } from "../src/providers/http.ts";
import {
  TELEBIRR_RECEIPT_URL,
  fetchTelebirrReceipt,
  normalizeTelebirrReference,
} from "../src/providers/telebirr.ts";

const args = process.argv.slice(2);
const save = args.includes("--save");
const [providerArg, refArg, suffixArg] = args.filter((a) => a !== "--save");

async function saveTelebirrPage(ref: string) {
  const res = await httpGet(TELEBIRR_RECEIPT_URL + ref, { timeoutMs: 20_000 });
  if (!res.ok) return console.log(`couldn't save page: ${res.error}`);
  await mkdir(".local", { recursive: true });
  const file = `.local/telebirr-${ref}.html`;
  await writeFile(file, res.body);
  console.log(`saved raw page (HTTP ${res.status}, ${res.body.length} bytes) to ${file}`);
}

async function run(provider: string, reference: string, suffix?: string) {
  const started = Date.now();
  let result;
  if (provider === "telebirr") {
    const ref = normalizeTelebirrReference(reference);
    if (!ref) return console.log("telebirr: not a valid transaction number or link");
    if (save) await saveTelebirrPage(ref);
    result = await fetchTelebirrReceipt(ref);
  } else if (provider === "cbe-pdf") {
    // Read a CBE PDF receipt from disk: npm run receipt -- cbe-pdf path/to/receipt.pdf
    const { extractText, getDocumentProxy } = await import("unpdf");
    const { readFile } = await import("node:fs/promises");
    const { parseCbePdfText } = await import("../src/providers/cbe.ts");
    const pdf = await getDocumentProxy(new Uint8Array(await readFile(reference)));
    const { text } = await extractText(pdf, { mergePages: true });
    if (save) {
      await mkdir(".local", { recursive: true });
      await writeFile(".local/cbe-pdf-text.txt", text);
      console.log("saved extracted text to .local/cbe-pdf-text.txt");
    }
    result = parseCbePdfText(text);
  } else if (provider === "cbe") {
    const ref = parseCbeReference(reference, suffix);
    if (!ref) return console.log("cbe: not a valid receipt link, or FT reference without the 8-digit suffix");
    result = await fetchCbeReceipt(ref);
  } else {
    return console.log(`unknown provider "${provider}" (use telebirr or cbe)`);
  }
  console.log(`${provider} (${Date.now() - started} ms):`);
  console.log(JSON.stringify(result, null, 2));
}

if (providerArg && refArg) {
  await run(providerArg, refArg, suffixArg);
} else {
  const tele = process.env.TEST_TELEBIRR_REF;
  const cbe = process.env.TEST_CBE_REF;
  if (!tele && !cbe) {
    console.log("usage: npm run receipt -- <telebirr|cbe> <reference> [cbeAccountSuffix]");
    console.log("   or set TEST_TELEBIRR_REF / TEST_CBE_REF in .env.local");
  }
  if (tele) await run("telebirr", tele);
  if (cbe) await run("cbe", cbe, process.env.TEST_CBE_ACCOUNT_SUFFIX);
}
