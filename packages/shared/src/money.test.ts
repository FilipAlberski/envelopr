import { describe, expect, it } from "vitest";
import {
  currencyDecimals,
  formatMoney,
  isValidCurrency,
  MoneyParseError,
  parseMoney,
  parseMoneyExpression,
} from "./money.ts";

describe("currencyDecimals", () => {
  it("knows minor units", () => {
    expect(currencyDecimals("PLN")).toBe(2);
    expect(currencyDecimals("JPY")).toBe(0);
    expect(currencyDecimals("KWD")).toBe(3);
  });
});

describe("isValidCurrency", () => {
  it("accepts ISO codes and rejects junk", () => {
    expect(isValidCurrency("PLN")).toBe(true);
    expect(isValidCurrency("EUR")).toBe(true);
    expect(isValidCurrency("pln")).toBe(false);
    expect(isValidCurrency("XYZ")).toBe(false);
    expect(isValidCurrency("ZLOTY")).toBe(false);
  });
});

describe("parseMoney", () => {
  it.each([
    ["87,40", 8740],
    ["87,4", 8740],
    ["87.4", 8740],
    ["1 234,56", 123456],
    ["1 234,56", 123456],
    ["1.234,56", 123456],
    ["1,234.56", 123456],
    ["1,234,567", 123456700],
    ["-12,5", -1250],
    ["+12", 1200],
    ["0,01", 1],
    [",5", 50],
    ["1000", 100000],
  ])("%s → %i", (input, expected) => {
    expect(parseMoney(input, "PLN")).toBe(expected);
  });

  it("avoids float rounding", () => {
    expect(parseMoney("0,29", "PLN")).toBe(29);
    expect(parseMoney("1,15", "PLN")).toBe(115);
  });

  it("respects currency decimals", () => {
    expect(parseMoney("1500", "JPY")).toBe(1500);
    expect(() => parseMoney("1,5", "JPY")).toThrow(MoneyParseError);
  });

  it.each(["", "abc", "12zł", "--5", "1,2,3.4.5", "12.34.5", "1.2,5"])("rejects %s", (input) => {
    expect(() => parseMoney(input, "PLN")).toThrow(MoneyParseError);
  });

  it("rejects too many decimals", () => {
    expect(() => parseMoney("1,234", "PLN")).toThrow(MoneyParseError);
  });
});

describe("parseMoneyExpression", () => {
  it("adds and subtracts", () => {
    expect(parseMoneyExpression("200+50", "PLN")).toBe(25000);
    expect(parseMoneyExpression("1 500,00 - 120,5", "PLN")).toBe(137950);
    expect(parseMoneyExpression("-10+2,5", "PLN")).toBe(-750);
    expect(parseMoneyExpression("42", "PLN")).toBe(4200);
  });
});

describe("formatMoney", () => {
  it("formats in Polish by default", () => {
    // Intl uses narrow no-break spaces; normalise for the assertion.
    const out = formatMoney(123456, "PLN").replace(/[  ]/g, " ");
    expect(out).toBe("1234,56 zł");
    expect(formatMoney(-8740, "PLN").replace(/[  ]/g, " ")).toBe("-87,40 zł");
  });

  it("formats other locales", () => {
    expect(formatMoney(123456, "USD", { locale: "en-US" })).toBe("$1,234.56");
  });
});
