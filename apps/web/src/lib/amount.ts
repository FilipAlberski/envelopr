import { currencyDecimals, MoneyParseError, parseMoneyExpression } from "@envelopr/shared";

/** Digits only, optionally negative: typed like on a card terminal, "34444" = 344,44. */
const CENTS_FIRST = /^\s*-?\d+\s*$/;

/**
 * Parses a user-typed amount into minor units. Plain digits are minor units ("34444" is
 * 344,44 zł); anything with a separator or operator is read normally ("12,50", "1 200",
 * "100+20,5"). Returns null for an empty field and NaN for invalid input.
 */
export function parseAmountInput(text: string, currency: string): number | null {
  if (text.trim() === "") return null;
  if (CENTS_FIRST.test(text)) {
    const minor = Number(text.trim());
    return Number.isSafeInteger(minor) ? minor : Number.NaN;
  }
  try {
    return parseMoneyExpression(text, currency);
  } catch (err) {
    if (err instanceof MoneyParseError) return Number.NaN;
    throw err;
  }
}

export function decimalSeparator(locale: string) {
  return (
    new Intl.NumberFormat(locale).formatToParts(1.5).find((part) => part.type === "decimal")
      ?.value ?? ","
  );
}

/** Shows minor units as an editable string ("1234,56") without currency symbols or grouping. */
export function formatAmountInput(minor: number, currency: string, locale: string) {
  const digits = currencyDecimals(currency);
  return new Intl.NumberFormat(locale, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
    useGrouping: false,
  }).format(minor / 10 ** digits);
}

/** "-03444" with 2 decimals → "-34,44"; the digits are minor units. */
export function terminalFormat(text: string, decimals: number, separator: string) {
  const negative = text.trimStart().startsWith("-");
  const digits = text.replace(/\D/g, "").replace(/^0+/, "").slice(0, 15);
  if (!digits) return negative ? "-" : "";
  if (decimals === 0) return `${negative ? "-" : ""}${digits}`;
  const padded = digits.padStart(decimals + 1, "0");
  return `${negative ? "-" : ""}${padded.slice(0, -decimals)}${separator}${padded.slice(-decimals)}`;
}
