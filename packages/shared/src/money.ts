/**
 * Money is always stored and computed as an integer number of minor units
 * (e.g. grosze for PLN). Never use floats for arithmetic on amounts.
 * JS numbers are safe up to 2^53, i.e. ~90 trillion PLN — plenty for a household.
 */

const decimalsCache = new Map<string, number>();

/** Number of minor-unit digits for an ISO 4217 currency (PLN → 2, JPY → 0). */
export function currencyDecimals(currency: string): number {
  const cached = decimalsCache.get(currency);
  if (cached !== undefined) return cached;
  const digits =
    new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions()
      .maximumFractionDigits ?? 2;
  decimalsCache.set(currency, digits);
  return digits;
}

export function isValidCurrency(code: string): boolean {
  if (!/^[A-Z]{3}$/.test(code)) return false;
  try {
    new Intl.NumberFormat("en", { style: "currency", currency: code });
    return Intl.supportedValuesOf("currency").includes(code);
  } catch {
    return false;
  }
}

export interface FormatMoneyOptions {
  locale?: string;
  /** Show "+" for positive amounts. */
  signDisplay?: "auto" | "always" | "exceptZero" | "never";
}

/** Formats minor units, e.g. formatMoney(123456, "PLN", { locale: "pl-PL" }) → "1234,56 zł". */
export function formatMoney(minor: number, currency: string, options: FormatMoneyOptions = {}) {
  const decimals = currencyDecimals(currency);
  return new Intl.NumberFormat(options.locale ?? "pl-PL", {
    style: "currency",
    currency,
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
    signDisplay: options.signDisplay ?? "auto",
  }).format(minor / 10 ** decimals);
}

/** Converts a decimal string like "1234.56" into minor units without float rounding errors. */
function decimalStringToMinor(value: string, decimals: number): number {
  const negative = value.startsWith("-");
  const unsigned = negative ? value.slice(1) : value;
  const [intPart = "0", fracPart = ""] = unsigned.split(".");
  if (fracPart.length > decimals) {
    throw new MoneyParseError(`Too many decimal places (max ${decimals})`);
  }
  const minor =
    Number.parseInt(intPart || "0", 10) * 10 ** decimals +
    Number.parseInt(fracPart.padEnd(decimals, "0") || "0", 10);
  if (!Number.isSafeInteger(minor)) throw new MoneyParseError("Amount is too large");
  return negative ? -minor : minor;
}

export class MoneyParseError extends Error {
  override name = "MoneyParseError";
}

/**
 * Normalises a single user-typed number into a canonical "1234.56" string.
 * Accepts Polish and English styles: "1 234,56", "1234.56", "1.234,56", "1,234.56", "87,4".
 */
function normaliseNumber(raw: string): string {
  let s = raw.replace(/[\s  ']/g, "");
  if (s === "") throw new MoneyParseError("Empty amount");
  const negative = s.startsWith("-");
  if (negative || s.startsWith("+")) s = s.slice(1);
  if (!/^[\d.,]+$/.test(s)) throw new MoneyParseError(`Invalid amount: ${raw}`);

  const lastComma = s.lastIndexOf(",");
  const lastDot = s.lastIndexOf(".");
  let decimalSep: "," | "." | null = null;
  if (lastComma >= 0 && lastDot >= 0) {
    decimalSep = lastComma > lastDot ? "," : ".";
  } else if (lastComma >= 0) {
    // "1,234,567" (several commas) is grouping; a single comma is the decimal separator.
    decimalSep = s.indexOf(",") === lastComma ? "," : null;
  } else if (lastDot >= 0) {
    decimalSep = s.indexOf(".") === lastDot ? "." : null;
  }

  let intPart = s;
  let fracPart = "";
  if (decimalSep) {
    const idx = s.lastIndexOf(decimalSep);
    intPart = s.slice(0, idx);
    fracPart = s.slice(idx + 1);
  }
  const groupSep = decimalSep === "," ? "." : decimalSep === "." ? "," : null;
  if (/[.,]/.test(intPart)) {
    // Remaining separators must be thousands grouping: 1.234.567 / 1,234,567.
    const sep = groupSep ?? (intPart.includes(",") ? "," : ".");
    const escaped = sep === "." ? "\\." : ",";
    if (!new RegExp(`^\\d{1,3}(${escaped}\\d{3})+$`).test(intPart)) {
      throw new MoneyParseError(`Invalid amount: ${raw}`);
    }
    intPart = intPart.split(sep).join("");
  }
  if (!/^\d*$/.test(fracPart) || (intPart === "" && fracPart === "")) {
    throw new MoneyParseError(`Invalid amount: ${raw}`);
  }
  return `${negative ? "-" : ""}${intPart || "0"}${fracPart ? `.${fracPart}` : ""}`;
}

/** Parses a single amount typed by the user into minor units. */
export function parseMoney(input: string, currency: string): number {
  return decimalStringToMinor(normaliseNumber(input), currencyDecimals(currency));
}

/**
 * Parses a simple calculator expression made of additions and subtractions,
 * e.g. "200+50", "1 500,00 - 120,5". Used by inline amount inputs.
 */
export function parseMoneyExpression(input: string, currency: string): number {
  const trimmed = input.trim();
  if (trimmed === "") throw new MoneyParseError("Empty amount");
  // Split on + or - that follow a digit (so a leading "-" stays part of the first term).
  const terms = trimmed.split(/(?<=[\d\s])(?=[+-])/);
  let total = 0;
  for (const term of terms) {
    total += parseMoney(term, currency);
  }
  if (!Number.isSafeInteger(total)) throw new MoneyParseError("Amount is too large");
  return total;
}
