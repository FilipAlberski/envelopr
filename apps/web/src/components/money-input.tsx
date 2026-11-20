import { MoneyParseError, parseMoneyExpression } from "@envelopr/shared";
import type { ComponentProps } from "react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

/**
 * Parses a user-typed amount ("12,50", "1 200", "100+20,5") into minor units.
 * Returns null for an empty field and NaN for invalid input.
 */
export function parseAmountInput(text: string, currency: string): number | null {
  if (text.trim() === "") return null;
  try {
    return parseMoneyExpression(text, currency);
  } catch (err) {
    if (err instanceof MoneyParseError) return Number.NaN;
    throw err;
  }
}

/** Shows minor units as an editable string ("1234,56") without currency symbols or grouping. */
export function formatAmountInput(minor: number, currency: string, locale: string) {
  const digits =
    new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions()
      .maximumFractionDigits ?? 2;
  return new Intl.NumberFormat(locale, {
    minimumFractionDigits: minor % 10 ** digits === 0 ? 0 : digits,
    maximumFractionDigits: digits,
    useGrouping: false,
  }).format(minor / 10 ** digits);
}

/** Text input for amounts: decimal keypad on phones, calculator-style expressions. */
export function MoneyInput({ className, ...props }: ComponentProps<typeof Input>) {
  return (
    <Input
      inputMode="decimal"
      autoComplete="off"
      className={cn("money text-right", className)}
      {...props}
    />
  );
}
