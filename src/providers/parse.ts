// Small parsing helpers shared by the provider readers.

/** "1,375.00 Birr" / "1,375.00 ETB" / "1375" → 1375. Returns null if no number. */
export function parseAmount(text: string | null | undefined): number | null {
  if (!text) return null;
  const match = text.replace(/,/g, "").match(/-?\d+(?:\.\d+)?/);
  if (!match) return null;
  const value = Number.parseFloat(match[0]);
  return Number.isFinite(value) ? value : null;
}

/** Collapse whitespace and trim; empty → null. */
export function clean(text: string | null | undefined): string | null {
  if (text == null) return null;
  const value = text.replace(/\s+/g, " ").trim();
  return value === "" ? null : value;
}

const EAT_OFFSET = "+03:00"; // Ethiopia is UTC+3 all year (no daylight saving).

/**
 * Telebirr shows "DD-MM-YYYY HH:MM:SS" in Ethiopian local time.
 * Returns null if the text doesn't match.
 */
export function parseTelebirrDate(text: string | null | undefined): Date | null {
  const m = text?.match(/(\d{2})-(\d{2})-(\d{4})\s+(\d{2}):(\d{2}):(\d{2})/);
  if (!m) return null;
  const [, dd, mm, yyyy, hh, mi, ss] = m;
  return validDate(`${yyyy}-${mm}-${dd}T${hh}:${mi}:${ss}${EAT_OFFSET}`);
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/**
 * CBE PDF receipts, in Ethiopian time. Two formats:
 *  - "Nov 15, 2026, 1:43 PM" (seen on a real receipt, 2026-11-27)
 *  - "11/26/2026, 3:04:05 PM" (month first; what verifier-api expects)
 * Returns null if the text matches neither.
 */
export function parseCbePdfDate(text: string | null | undefined): Date | null {
  if (!text) return null;
  const TIME = /,?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AP]M)/.source;

  const named = text.match(new RegExp(/([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4})/.source + TIME, "i"));
  const numeric = text.match(new RegExp(/(\d{1,2})\/(\d{1,2})\/(\d{4})/.source + TIME, "i"));
  const m = named ?? numeric;
  if (!m) return null;

  const month = named ? MONTHS.indexOf(named[1]!.toLowerCase()) + 1 : Number(m[1]);
  if (month < 1 || month > 12) return null;
  const [day, year, h, mi, s = "00", ampm] = m.slice(2) as
    [string, string, string, string, string | undefined, string];
  const hour = (Number(h) % 12) + (ampm.toUpperCase() === "PM" ? 12 : 0);
  return validDate(`${year}-${pad(String(month))}-${pad(day)}T${pad(String(hour))}:${mi}:${pad(s)}${EAT_OFFSET}`);
}

/**
 * CBE's JSON API dates. If the string carries no timezone, treat it as Ethiopian time
 * rather than the server's local time.
 */
export function parseCbeApiDate(text: string | null | undefined): Date | null {
  if (!text) return null;
  const value = text.trim();
  const hasZone = /([zZ]|[+-]\d{2}:?\d{2})$/.test(value);
  if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(value) && !hasZone) {
    return validDate(value.replace(" ", "T") + EAT_OFFSET);
  }
  return validDate(value);
}

function pad(v: string): string {
  return v.padStart(2, "0");
}

function validDate(iso: string): Date | null {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date;
}
