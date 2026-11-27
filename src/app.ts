import { Hono } from "hono";
import { z } from "zod";
import { hashApiKey, readApiKey } from "./auth.ts";
import { RateLimiter } from "./rate-limit.ts";
import type { App, Store } from "./store/types.ts";
import { verifyPayment, type Fetchers } from "./verify/service.ts";

const VerifyBody = z
  .object({
    provider: z.enum(["telebirr", "cbe"]),
    reference: z.string().trim().min(1).max(300),
    accountSuffix: z.string().trim().regex(/^\d{8}$/, "must be 8 digits").optional(),
    expectedReceiver: z
      .object({
        name: z.string().trim().min(2).max(120).optional(),
        account: z.string().trim().regex(/^\+?[\d\s-]{6,25}$/, "digits only").optional(),
      })
      .refine((r) => r.name || r.account, "give the receiver's name, account or both"),
    minAmount: z.number().positive().max(10_000_000),
    paidAfter: z.iso.datetime({ offset: true }).optional(),
    orderRef: z.string().trim().min(1).max(100).optional(),
  })
  .strict();

export interface AppDeps {
  store: Store;
  fetchers?: Fetchers;
  rateLimitPerMinute?: number;
}

type Env = { Variables: { app: App } };

export function createApp(deps: AppDeps) {
  const limiter = new RateLimiter(deps.rateLimitPerMinute ?? 60);
  const api = new Hono<Env>();

  api.get("/health", (c) => c.json({ ok: true }));

  api.use("/v1/*", async (c, next) => {
    const key = readApiKey({
      authorization: c.req.header("authorization"),
      xApiKey: c.req.header("x-api-key"),
    });
    const app = key ? await deps.store.findAppByKeyHash(hashApiKey(key)) : null;
    if (!app) return c.json({ error: "unauthorized", message: "missing or invalid API key" }, 401);

    const wait = limiter.hit(app.id);
    if (wait > 0) {
      c.header("Retry-After", String(wait));
      return c.json({ error: "rate_limited", message: `try again in ${wait}s` }, 429);
    }
    c.set("app", app);
    await next();
  });

  api.post("/v1/verify", async (c) => {
    const json = await c.req.json().catch(() => undefined);
    const parsed = VerifyBody.safeParse(json);
    if (!parsed.success) {
      return c.json(
        {
          error: "invalid_request",
          issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
        },
        400,
      );
    }
    const body = parsed.data;
    const result = await verifyPayment(
      c.get("app").id,
      { ...body, paidAfter: body.paidAfter ? new Date(body.paidAfter) : undefined },
      { store: deps.store, fetchers: deps.fetchers },
    );
    return c.json(result);
  });

  api.notFound((c) => c.json({ error: "not_found" }, 404));
  api.onError((err, c) => {
    console.error("unhandled error", err);
    return c.json({ error: "internal_error" }, 500);
  });

  return api;
}
