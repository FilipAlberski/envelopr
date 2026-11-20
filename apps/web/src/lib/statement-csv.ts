import { isIsoDate, parseMoney, type StatementImportInput } from "@envelopr/shared";

export const presets = ["generic", "mbank", "ipko"] as const;
export type Preset = (typeof presets)[number];
export const fields = ["date", "amount", "payee", "memo", "externalId", "currency"] as const;
type Field = (typeof fields)[number];
export type Mapping = Partial<Record<Field, number>>;

const common: Record<Field, string[]> = {
  date: ["date", "data", "data operacji", "data transakcji", "data ksiegowania", "data waluty"],
  amount: ["amount", "kwota", "kwota operacji", "kwota transakcji"],
  payee: ["payee", "odbiorca", "nadawca/odbiorca", "nazwa odbiorcy", "nazwa nadawcy", "kontrahent"],
  memo: ["memo", "tytul", "tytul operacji", "opis operacji", "opis", "description"],
  externalId: [
    "external id",
    "import id",
    "id transakcji",
    "identyfikator transakcji",
    "numer referencyjny",
  ],
  currency: ["currency", "waluta", "waluta operacji"],
};
const preferences: Record<Preset, Partial<Record<Field, string[]>>> = {
  generic: {},
  mbank: {
    date: ["data operacji", "data"],
    payee: ["nadawca/odbiorca"],
    memo: ["tytul", "opis operacji"],
  },
  ipko: {
    date: ["data operacji", "data waluty"],
    memo: ["tytul", "opis transakcji", "opis"],
    payee: ["nazwa kontrahenta"],
  },
};

function normalized(value: string) {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replaceAll("ł", "l")
    .replace(/^\s*#\s*/, "")
    .trim();
}

export function matchColumns(headers: string[], preset: Preset): Mapping {
  const names = headers.map(normalized);
  const mapping: Mapping = {};
  for (const field of fields) {
    for (const alias of [...(preferences[preset][field] ?? []), ...common[field]]) {
      const index = names.indexOf(alias);
      if (index < 0) continue;
      mapping[field] = index;
      break;
    }
  }
  return mapping;
}

function records(text: string, delimiter: string) {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  let closed = false;
  const finishCell = () => {
    row.push(cell.trim());
    cell = "";
    closed = false;
  };
  const finishRow = () => {
    finishCell();
    if (row.some(Boolean)) rows.push(row);
    row = [];
  };
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') {
        cell += '"';
        index++;
      } else if (char === '"') {
        quoted = false;
        closed = true;
      } else {
        cell += char;
      }
    } else if (char === delimiter) {
      finishCell();
    } else if (char === "\r" || char === "\n") {
      if (char === "\r" && text[index + 1] === "\n") index++;
      finishRow();
    } else if (char === '"' && !closed && !cell.trim()) {
      quoted = true;
      cell = "";
    } else {
      if (closed && char?.trim()) throw new Error("invalid_csv");
      cell += char;
    }
  }
  if (quoted) throw new Error("invalid_csv");
  finishRow();
  return rows;
}

export function decodeStatement(buffer: ArrayBuffer) {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  } catch {
    return new TextDecoder("windows-1250").decode(buffer);
  }
}

export function readStatement(text: string, preset: Preset) {
  let selected: { rows: string[][]; header: number; score: number } | undefined;
  for (const delimiter of [",", ";", "\t"]) {
    try {
      const rows = records(text.replace(/^\uFEFF/, ""), delimiter);
      const knownHeader = rows.findIndex((row) => {
        const map = matchColumns(row, preset);
        return map.amount !== undefined && map.date !== undefined;
      });
      const header = knownHeader >= 0 ? knownHeader : rows.findIndex((row) => row.length > 1);
      if (header < 0) continue;
      const columns = rows[header]?.length ?? 0;
      const sample = rows.slice(header + 1, header + 21);
      const consistent = sample.filter((row) => row.length === columns).length;
      const score = (knownHeader >= 0 ? 1_000_000 : 0) + consistent * 100 + Math.min(columns, 99);
      if (!selected || score > selected.score) selected = { rows, header, score };
    } catch {
      // A separator followed by a quote may be syntactically invalid for another delimiter.
    }
  }
  if (!selected) throw new Error("invalid_csv");
  return { records: selected.rows, header: selected.header };
}

function readDate(input: string) {
  const standard = input.match(/^(\d{4})[-./](\d{2})[-./](\d{2})$/);
  const local = input.match(/^(\d{1,2})[-./](\d{1,2})[-./](\d{4})$/);
  const value = standard
    ? `${standard[1]}-${standard[2]}-${standard[3]}`
    : local
      ? `${local[3]}-${local[2]?.padStart(2, "0")}-${local[1]?.padStart(2, "0")}`
      : "";
  return isIsoDate(value) ? value : null;
}

export function previewStatement(
  source: string[][],
  rowOffset: number,
  mapping: Mapping,
  currency: string,
) {
  const rows: StatementImportInput["rows"] = [];
  const errors: { row: number; issue: "date" | "amount" | "currency" | "text" }[] = [];
  if (mapping.date === undefined || mapping.amount === undefined) return { rows, errors };
  for (const [index, cells] of source.entries()) {
    function value(field: Field) {
      const column = mapping[field];
      return column === undefined ? "" : (cells[column] ?? "");
    }
    const row = rowOffset + index + 1;
    const date = readDate(value("date"));
    if (!date) {
      errors.push({ row, issue: "date" });
      continue;
    }
    const amountText = value("amount").replace("−", "-");
    const currencySuffix = amountText.match(/\s*(\p{L}{3}|zł)$/iu);
    const suffix = currencySuffix?.[1]?.toUpperCase();
    const rowCurrency = value("currency").toUpperCase() || suffix;
    if (
      (rowCurrency && rowCurrency !== currency && !(rowCurrency === "ZŁ" && currency === "PLN")) ||
      (suffix && suffix !== currency && !(suffix === "ZŁ" && currency === "PLN"))
    ) {
      errors.push({ row, issue: "currency" });
      continue;
    }
    let amount: number;
    try {
      amount = parseMoney(
        currencySuffix ? amountText.slice(0, currencySuffix.index) : amountText,
        currency,
      );
    } catch {
      errors.push({ row, issue: "amount" });
      continue;
    }
    const payeeName = value("payee");
    const memo = value("memo");
    const externalId = value("externalId");
    if (
      payeeName.length > 100 ||
      memo.length > 500 ||
      externalId.length > 256 ||
      [payeeName, memo, externalId].some((text) => text.includes(String.fromCharCode(0)))
    ) {
      errors.push({ row, issue: "text" });
      continue;
    }
    rows.push({
      date,
      amount,
      payeeName: payeeName || null,
      memo: memo || null,
      externalId: externalId || undefined,
    });
  }
  return { rows, errors };
}
