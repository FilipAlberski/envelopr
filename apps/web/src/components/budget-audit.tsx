import { useInfiniteQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { currentLocale } from "@/i18n";
import { errorMessage } from "@/lib/api";
import { budgetAuditQuery } from "@/lib/queries";

const actions = {
  "account.create": "accountCreated",
  "account.delete": "accountDeleted",
  "account.reconcile": "accountReconciled",
  "account.update": "accountUpdated",
  "assignment.move": "moneyMoved",
  "assignment.update": "assignmentUpdated",
  "assignment.bulk": "assignmentsBulk",
  "budget.create": "budgetCreated",
  "budget.update": "budgetUpdated",
  "category.create": "categoryCreated",
  "category.delete": "categoryDeleted",
  "category.reorder": "categoryReordered",
  "category.update": "categoryUpdated",
  "category_group.create": "groupCreated",
  "category_group.delete": "groupDeleted",
  "category_group.update": "groupUpdated",
  "member.add": "memberAdded",
  "member.leave": "memberLeft",
  "member.remove": "memberRemoved",
  "member.update": "memberUpdated",
  "transaction.bulk_cleared": "transactionsCleared",
  "transaction.create": "transactionCreated",
  "transaction.import": "transactionsImported",
  "transaction.scheduled": "transactionScheduled",
  "schedule.create": "scheduleCreated",
  "schedule.update": "scheduleUpdated",
  "schedule.delete": "scheduleDeleted",
  "transaction.delete": "transactionDeleted",
  "transaction.update": "transactionUpdated",
} as const;

export function BudgetAudit({ budgetId }: { budgetId: string }) {
  const { t } = useTranslation();
  const query = useInfiniteQuery(budgetAuditQuery(budgetId));
  const date = new Intl.DateTimeFormat(currentLocale(), {
    dateStyle: "medium",
    timeStyle: "short",
  });
  const entries = query.data?.pages.flatMap((page) => page.entries) ?? [];
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("audit.title")}</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-3">
        {query.isPending && <p role="status">{t("common.loading")}</p>}
        {query.isError && !query.data && (
          <p role="alert">{errorMessage(query.error, t("common.error"))}</p>
        )}
        {query.isSuccess && entries.length === 0 && <p>{t("audit.empty")}</p>}
        <ul className="divide-y">
          {entries.map((entry) => {
            const action = actions[entry.action as keyof typeof actions];
            return (
              <li
                key={entry.id}
                className="flex flex-wrap items-baseline justify-between gap-x-4 py-2 text-sm"
              >
                <div>
                  <span className="font-medium">
                    {action ? t(`audit.${action}`) : t("audit.changed")}
                  </span>
                  <span className="ml-2 text-muted-foreground">
                    {entry.author ??
                      t(
                        entry.action === "transaction.scheduled"
                          ? "audit.automation"
                          : "audit.unknown",
                      )}
                  </span>
                </div>
                <time className="text-muted-foreground" dateTime={entry.createdAt}>
                  {date.format(new Date(entry.createdAt))}
                </time>
              </li>
            );
          })}
        </ul>
        {query.hasNextPage && (
          <Button
            variant="outline"
            className="w-fit"
            disabled={query.isFetchingNextPage}
            onClick={() => void query.fetchNextPage()}
          >
            {t("transactions.loadMore")}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
