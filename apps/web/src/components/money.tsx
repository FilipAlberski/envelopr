import { amountClass, useMoney } from "@/lib/ledger";
import { cn } from "@/lib/utils";

/** An amount in minor units, formatted and coloured (green inflow, plain outflow). */
export function Money({
  budgetId,
  value,
  colored = true,
  signed = false,
  className,
}: {
  budgetId: string;
  value: number;
  colored?: boolean;
  signed?: boolean;
  className?: string;
}) {
  const format = useMoney(budgetId);
  return (
    <span className={cn("money whitespace-nowrap", colored && amountClass(value), className)}>
      {format(value, signed ? "exceptZero" : "auto")}
    </span>
  );
}
