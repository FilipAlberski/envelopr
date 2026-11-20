import { describe, expect, it } from "vitest";
import { matchColumns, previewStatement, readStatement } from "./statement-csv";

describe("statement mapping", () => {
  it("finds an mBank-style header below metadata and reads quoted and multiline fields", () => {
    const sheet = readStatement(
      '\uFEFF#Numer rachunku;001122\r\n#Data operacji;#Tytuł;#Nadawca/Odbiorca;#Kwota\r\n2026-11-15;"Zakup; ""promocja""\nparagon";Sklep;-12,34 PLN',
      "mbank",
    );
    expect(sheet.header).toBe(1);
    const map = matchColumns(sheet.records[sheet.header] ?? [], "mbank");
    expect(previewStatement(sheet.records.slice(2), 2, map, "PLN")).toEqual({
      rows: [
        {
          date: "2026-11-15",
          amount: -1234,
          memo: 'Zakup; "promocja"\nparagon',
          payeeName: "Sklep",
        },
      ],
      errors: [],
    });
  });

  it("matches iPKO aliases and prevents a foreign-currency import", () => {
    const sheet = readStatement(
      "Data operacji,Opis transakcji,Kwota,Waluta\n15.11.2026,Rachunek,35.25,EUR",
      "ipko",
    );
    const map = matchColumns(sheet.records[0] ?? [], "ipko");
    expect(map).toEqual({ date: 0, memo: 1, amount: 2, currency: 3 });
    expect(previewStatement(sheet.records.slice(1), 1, map, "PLN")).toEqual({
      rows: [],
      errors: [{ row: 2, issue: "currency" }],
    });
  });

  it("allows custom header mapping and reports invalid dates or amounts", () => {
    const sheet = readStatement(
      "when\tvalue\n31.02.2026\t1\n15.11.2026\tn/a\n16.11.2026\t-0,07",
      "generic",
    );
    const preview = previewStatement(sheet.records.slice(1), 1, { date: 0, amount: 1 }, "PLN");
    expect(preview.errors).toEqual([
      { row: 2, issue: "date" },
      { row: 3, issue: "amount" },
    ]);
    expect(preview.rows).toMatchObject([{ date: "2026-11-16", amount: -7 }]);
  });
});
