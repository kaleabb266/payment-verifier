import { describe, expect, it } from "vitest";
import { accountMatches, nameMatches } from "../src/verify/match.ts";

describe("accountMatches", () => {
  it("matches masked phone numbers in either form", () => {
    expect(accountMatches("2519****5678", "0912345678")).toBe(true);
    expect(accountMatches("2519****5678", "+251 912 345 678")).toBe(true);
    expect(accountMatches("09****5678", "251912345678")).toBe(true);
  });
  it("rejects a different number", () => {
    expect(accountMatches("2519****5679", "0912345678")).toBe(false);
    expect(accountMatches("2517****5678", "0912345678")).toBe(false);
  });
  it("matches masked bank accounts even when the mask changes the length", () => {
    expect(accountMatches("1000****5678", "1000123455678")).toBe(true);
    expect(accountMatches("1****5678", "1000123455678")).toBe(true);
    expect(accountMatches("1****5679", "1000123455678")).toBe(false);
  });
  it("compares unmasked numbers exactly", () => {
    expect(accountMatches("251912345678", "0912345678")).toBe(true);
    expect(accountMatches("1000123455678", "1000123455679")).toBe(false);
  });
  it("can't tell from too few digits or no account", () => {
    expect(accountMatches("1****8", "1000123455678")).toBeNull();
    expect(accountMatches(null, "1000123455678")).toBeNull();
  });
});

describe("nameMatches", () => {
  it("needs every expected word, in any case or order", () => {
    expect(nameMatches("SELAM TESFAYE ALEMU", "Selam Tesfaye")).toBe(true);
    expect(nameMatches("Tesfaye Selam", "selam tesfaye")).toBe(true);
    expect(nameMatches("Selam Alemu", "Selam Tesfaye")).toBe(false);
  });
  it("accepts masked words and initials by their visible letters", () => {
    expect(nameMatches("Selam T***", "Selam Tesfaye")).toBe(true);
    expect(nameMatches("Selam T.", "Selam Tesfaye")).toBe(true);
    expect(nameMatches("Selam K***", "Selam Tesfaye")).toBe(false);
  });
  it("doesn't let a bare mask match anything", () => {
    expect(nameMatches("Selam ***", "Selam Tesfaye")).toBe(false);
  });
  it("works with Amharic names", () => {
    expect(nameMatches("ሰላም ተስፋዬ", "ሰላም ተስፋዬ")).toBe(true);
  });
  it("can't tell without a name", () => {
    expect(nameMatches(null, "Selam")).toBeNull();
  });
});
