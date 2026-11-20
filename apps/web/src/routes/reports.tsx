import { addMonths, currentMonth } from "@envelopr/shared";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Money } from "@/components/money";
import { MonthSwitcher } from "@/components/month-switcher";
import { PageHeader } from "@/components/page-header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useIsDesktop } from "@/hooks/use-media-query";
import { errorMessage } from "@/lib/api";
import { formatMonthLabel } from "@/lib/ledger";
import { budgetReportsQuery } from "@/lib/queries";
import { cn } from "@/lib/utils";

export function ReportsPage({ budgetId }: { budgetId: string }) {
  const { t } = useTranslation();
  const [last, setLast] = useState<string>(currentMonth());
  const [months, setMonths] = useState(6);
  const report = useQuery(budgetReportsQuery(budgetId, last, months));
  const maximum = report.data?.spending[0]?.amount ?? 1;
  const isDesktop = useIsDesktop();
  return (
    <>
      <PageHeader title={t("nav.reports")} />
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <fieldset className="grid gap-1.5">
          <legend className="text-sm font-medium">{t("reports.lastMonth")}</legend>
          <MonthSwitcher
            month={last}
            previousDisabled={last <= addMonths("0001-01", months - 1)}
            nextDisabled={last >= "9999-12"}
            onChange={(delta) => setLast((month) => addMonths(month, delta))}
          />
        </fieldset>
        <fieldset className="grid gap-1.5">
          <legend className="text-sm font-medium">{t("reports.period")}</legend>
          <div className="flex rounded-lg bg-muted p-0.5">
            {[1, 3, 6, 12, 24].map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={months === value}
                aria-label={t("reports.months", { count: value })}
                className={cn(
                  "h-8 min-w-10 rounded-md px-2.5 text-sm font-medium text-muted-foreground",
                  months === value && "bg-background text-foreground shadow-xs",
                )}
                onClick={() => {
                  const earliest = addMonths("0001-01", value - 1);
                  if (last < earliest) setLast(earliest);
                  setMonths(value);
                }}
              >
                {value}
              </button>
            ))}
          </div>
        </fieldset>
      </div>
      {report.isPending && <p role="status">{t("common.loading")}</p>}
      {report.isError && !report.data && (
        <p role="alert">{errorMessage(report.error, t("common.error"))}</p>
      )}
      {report.data && (
        <div className="flat-cards-mobile grid gap-3 md:gap-4">
          <Card>
            <CardHeader>
              <CardTitle>{t("reports.spending")}</CardTitle>
            </CardHeader>
            <CardContent>
              {report.data.spending.length === 0 ? (
                <p>{t("reports.noSpending")}</p>
              ) : (
                <ul className="grid gap-3">
                  {report.data.spending.map(({ categoryId, name, amount }) => (
                    <li key={categoryId}>
                      <div className="flex items-center justify-between gap-2 text-sm">
                        <span>{name}</span>
                        <Money budgetId={budgetId} value={amount} colored={false} />
                      </div>
                      <div
                        aria-hidden="true"
                        className="mt-1 h-2 overflow-hidden rounded-full bg-muted"
                      >
                        <div
                          className="h-full rounded-full bg-primary"
                          style={{ width: `${(amount / maximum) * 100}%` }}
                        />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>{t("reports.cashFlow")}</CardTitle>
            </CardHeader>
            {isDesktop ? (
              <CardContent className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-right">
                      <th scope="col" className="pr-2 text-left">
                        {t("reports.month")}
                      </th>
                      <th scope="col" className="px-2">
                        {t("reports.income")}
                      </th>
                      <th scope="col" className="px-2">
                        {t("reports.expense")}
                      </th>
                      <th scope="col" className="pl-2">
                        {t("reports.netWorth")}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.data.months.map((row) => (
                      <tr key={row.month} className="border-t text-right">
                        <th scope="row" className="py-2 pr-2 text-left font-normal capitalize">
                          {formatMonthLabel(row.month)}
                        </th>
                        <td className="px-2">
                          <Money budgetId={budgetId} value={row.income} />
                        </td>
                        <td className="px-2">
                          <Money budgetId={budgetId} value={row.expense} colored={false} />
                        </td>
                        <td className="pl-2">
                          <Money budgetId={budgetId} value={row.netWorth} colored={false} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </CardContent>
            ) : (
              <CardContent>
                <ul className="divide-y">
                  {report.data.months
                    // Months before there was any money in the budget only add noise.
                    .filter((_, index, rows) =>
                      rows
                        .slice(0, index + 1)
                        .some((r) => r.income !== 0 || r.expense !== 0 || r.netWorth !== 0),
                    )
                    .map((row) => (
                      <li key={row.month} className="flex items-center gap-3 py-2 text-sm">
                        <span className="w-20 shrink-0 capitalize">
                          {formatMonthLabel(row.month, "short")}
                        </span>
                        <span className="grid min-w-0 flex-1 justify-items-end text-xs">
                          <Money budgetId={budgetId} value={row.income} />
                          <Money budgetId={budgetId} value={row.expense === 0 ? 0 : -row.expense} />
                        </span>
                        <span className="grid w-28 shrink-0 justify-items-end">
                          <span className="text-[11px] text-muted-foreground">
                            {t("reports.netWorth")}
                          </span>
                          <Money
                            budgetId={budgetId}
                            value={row.netWorth}
                            colored={false}
                            className="font-medium"
                          />
                        </span>
                      </li>
                    ))}
                </ul>
              </CardContent>
            )}
          </Card>
        </div>
      )}
    </>
  );
}
