import { ChevronLeft, ChevronRight } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { formatMonthLabel } from "@/lib/ledger";

export function MonthSwitcher({
  month,
  onChange,
  previousDisabled,
  nextDisabled,
}: {
  month: string;
  onChange: (delta: -1 | 1) => void;
  previousDisabled?: boolean;
  nextDisabled?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex items-center gap-1">
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={t("categories.prevMonth")}
        disabled={previousDisabled}
        onClick={() => onChange(-1)}
      >
        <ChevronLeft />
      </Button>
      <span className="min-w-28 text-center text-sm font-medium first-letter:uppercase sm:min-w-36 sm:text-base">
        {formatMonthLabel(month)}
      </span>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={t("categories.nextMonth")}
        disabled={nextDisabled}
        onClick={() => onChange(1)}
      >
        <ChevronRight />
      </Button>
    </div>
  );
}
