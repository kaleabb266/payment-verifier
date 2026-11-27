import { Agent, fetch } from "undici";

export const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";

/**
 * CBE's older receipt server (apps.cbe.com.et:100) has a broken certificate chain,
 * so certificate checks are relaxed for that one host only. Every other request,
 * including CBE's newer API, uses normal certificate checking.
 */
const RELAXED_TLS_HOSTS = new Set(["apps.cbe.com.et"]);
const relaxedAgent = new Agent({ connect: { rejectUnauthorized: false } });

export type HttpResult =
  | { ok: true; status: number; body: Buffer; contentType: string }
  | { ok: false; error: string };

/** GET a URL with a timeout. Never throws. */
export async function httpGet(
  url: string,
  options: { headers?: Record<string, string>; timeoutMs?: number } = {},
): Promise<HttpResult> {
  const host = new URL(url).hostname;
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": USER_AGENT, ...options.headers },
      signal: AbortSignal.timeout(options.timeoutMs ?? 20_000),
      dispatcher: RELAXED_TLS_HOSTS.has(host) ? relaxedAgent : undefined,
    });
    const body = Buffer.from(await res.arrayBuffer());
    return {
      ok: true,
      status: res.status,
      body,
      contentType: res.headers.get("content-type") ?? "",
    };
  } catch (err) {
    return { ok: false, error: describeError(err) };
  }
}

function describeError(err: unknown): string {
  if (err instanceof Error) {
    const cause = (err as Error & { cause?: { code?: string } }).cause;
    if (err.name === "TimeoutError") return "timeout";
    return cause?.code ?? err.name ?? err.message;
  }
  return String(err);
}
