import { describe, expect, it } from "vitest";
import { formatAmountInput, parseAmountInput, terminalFormat } from "./amount";

describe("amount input", () => {
  it("reads plain digits as minor units, like a card terminal", () => {
    expect(parseAmountInput("34444", "PLN")).toBe(34444);
    expect(parseAmountInput("-4000", "PLN")).toBe(-4000);
    expect(parseAmountInput("7", "PLN")).toBe(7);
  });

  it("reads separators, grouping and expressions normally", () => {
    expect(parseAmountInput("344,44", "PLN")).toBe(34444);
    expect(parseAmountInput("5 000", "PLN")).toBe(500000);
    expect(parseAmountInput("200+50", "PLN")).toBe(25000);
    expect(parseAmountInput("", "PLN")).toBeNull();
    expect(parseAmountInput("abc", "PLN")).toBeNaN();
  });

  it("formats typed digits from the right", () => {
    expect(terminalFormat("3", 2, ",")).toBe("0,03");
    expect(terminalFormat("0,034", 2, ",")).toBe("0,34");
    expect(terminalFormat("344,444", 2, ",")).toBe("3444,44");
    expect(terminalFormat("0,3", 2, ",")).toBe("0,03");
    expect(terminalFormat("-", 2, ",")).toBe("-");
    expect(terminalFormat("-4000", 2, ".")).toBe("-40.00");
    expect(terminalFormat("", 2, ",")).toBe("");
    expect(terminalFormat("1500", 0, ",")).toBe("1500");
  });

  it("shows stored amounts with all decimals so edits stay unambiguous", () => {
    expect(formatAmountInput(25000, "PLN", "pl-PL")).toBe("250,00");
    expect(formatAmountInput(-1050, "PLN", "pl-PL")).toBe("-10,50");
  });
});
