import { currencyDecimals } from "@envelopr/shared";
import { useQuery } from "@tanstack/react-query";
import { useParams } from "@tanstack/react-router";
import { type ChangeEvent, type ComponentProps, useRef } from "react";
import { Input } from "@/components/ui/input";
import { currentLocale } from "@/i18n";
import { decimalSeparator, terminalFormat } from "@/lib/amount";
import { budgetQuery } from "@/lib/queries";
import { cn } from "@/lib/utils";

export { formatAmountInput, parseAmountInput } from "@/lib/amount";

/**
 * Text input for amounts with a decimal keypad on phones. Typing digits fills the amount
 * from the right like a card terminal (3 → 0,03 → 0,34 → 3,44); typing a separator, an
 * operator ("200+50") or pasting switches to normal, calculator-style input.
 */
export function MoneyInput({
  className,
  onChange,
  onFocus,
  ...props
}: ComponentProps<typeof Input>) {
  const { budgetId } = useParams({ strict: false }) as { budgetId?: string };
  const currency = useQuery({ ...budgetQuery(budgetId ?? ""), enabled: false }).data?.currency;
  const decimals = currency ? currencyDecimals(currency) : 2;
  const manual = useRef(false);

  function change(event: ChangeEvent<HTMLInputElement>) {
    const input = event.target;
    const native = event.nativeEvent as InputEvent;
    const typed = native.data ?? "";
    if (input.value.trim() === "") manual.current = false;
    else if (
      native.inputType?.startsWith("insertFromPaste") ||
      native.inputType?.startsWith("insertFromDrop") ||
      /[^\d-]/.test(typed) ||
      /(?<=.)[+-]/.test(input.value.trim())
    ) {
      manual.current = true;
    }
    if (!manual.current) {
      input.value = terminalFormat(input.value, decimals, decimalSeparator(currentLocale()));
    }
    onChange?.(event);
  }

  return (
    <Input
      inputMode="decimal"
      autoComplete="off"
      className={cn("money text-right", className)}
      onChange={change}
      onFocus={(event) => {
        manual.current = false;
        onFocus?.(event);
      }}
      {...props}
    />
  );
}
