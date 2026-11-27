import { createHash, randomBytes } from "node:crypto";

/** A new API key. It's shown once; only its hash is stored. */
export function generateApiKey(): string {
  return "pv_" + randomBytes(32).toString("base64url");
}

export function hashApiKey(key: string): string {
  return createHash("sha256").update(key, "utf8").digest("hex");
}

/** Pull the key from "Authorization: Bearer <key>" or "X-Api-Key: <key>". */
export function readApiKey(headers: { authorization?: string; xApiKey?: string }): string | null {
  const bearer = headers.authorization?.match(/^Bearer\s+(\S+)$/i)?.[1];
  const key = bearer ?? headers.xApiKey?.trim();
  return key && key.length > 0 ? key : null;
}
