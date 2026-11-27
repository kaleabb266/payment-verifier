// Pure comparison helpers: does a receipt's (often masked) receiver match what the
// calling app expects? Each returns true / false, or null when it can't tell.

/**
 * Compare a receipt account (maybe masked, like "1000****1234" or "2519****5678")
 * with the full expected account or phone number.
 * - true: every visible digit agrees, and at least 4 digits were visible.
 * - false: a visible digit disagrees.
 * - null: no account on the receipt, or too few visible digits to tell.
 */
export function accountMatches(receiptAccount: string | null, expected: string): boolean | null {
  if (!receiptAccount) return null;
  const shown = receiptAccount.replace(/[^\d*]/g, "");
  const candidates = phoneForms(expected.replace(/\D/g, ""));
  if (!shown || candidates.length === 0) return null;

  const star = shown.indexOf("*");
  if (star === -1) {
    // Unmasked: must be the same number (allowing 09… vs 2519… phone forms).
    const shownForms = phoneForms(shown);
    return candidates.some((c) => shownForms.includes(c));
  }

  // Masked: masks don't always keep the length, so compare the visible start and end.
  const prefix = shown.slice(0, star);
  const suffix = shown.slice(shown.lastIndexOf("*") + 1);
  if (prefix.length + suffix.length < 4) return null;
  return candidates.some((c) => c.startsWith(prefix) && c.endsWith(suffix));
}

/** An Ethiopian mobile number in both forms (0912345678 and 251912345678); others as-is. */
function phoneForms(digits: string): string[] {
  if (!digits) return [];
  if (/^0[79]\d{8}$/.test(digits)) return [digits, "251" + digits.slice(1)];
  if (/^251[79]\d{8}$/.test(digits)) return [digits, "0" + digits.slice(3)];
  return [digits];
}

/**
 * Compare a receipt name with the expected receiver name.
 * Every word of the expected name must appear in the receipt name. A masked or
 * initial word on the receipt ("T***", "T.") matches by its visible letters.
 * - null: the receipt shows no name.
 */
export function nameMatches(receiptName: string | null, expected: string): boolean | null {
  if (!receiptName) return null;
  const want = words(expected);
  const have = words(receiptName, true);
  if (want.length === 0 || have.length === 0) return null;
  return want.every((w) =>
    have.some((h) => {
      if (h === w) return true;
      const visible = h.replace(/[*.]+$/, "");
      const masked = visible !== h;
      return masked && visible.length > 0 && w.startsWith(visible);
    }),
  );
}

function words(name: string, keepMask = false): string[] {
  const allowed = keepMask ? /[^\p{L}\p{N}*.\s]/gu : /[^\p{L}\p{N}\s]/gu;
  return name
    .toLowerCase()
    .replace(allowed, " ")
    .split(/\s+/)
    .filter((w) => w.length > 0 && w !== ".");
}
