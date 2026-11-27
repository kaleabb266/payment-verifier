// Temporary reachability test: can a Vercel region reach the Telebirr and CBE
// receipt pages? Uses fixed made-up IDs only; it is not a proxy.
const TARGETS = {
  telebirr: "https://transactioninfo.ethiotelecom.et/receipt/ABC1234567",
  cbe: "https://mb.cbe.com.et/api/v1/transactions/public/transaction-detail/test",
};

async function check(url) {
  const started = Date.now();
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
    const body = await res.text();
    return { ok: true, status: res.status, ms: Date.now() - started, bytes: body.length };
  } catch (err) {
    return {
      ok: false,
      ms: Date.now() - started,
      error: String(err?.cause?.code ?? err?.name ?? err),
    };
  }
}

export async function GET() {
  const entries = await Promise.all(
    Object.entries(TARGETS).map(async ([name, url]) => [name, await check(url)]),
  );
  return Response.json({
    region: process.env.VERCEL_REGION ?? "local",
    results: Object.fromEntries(entries),
  });
}
