import { useInfiniteQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { UserAvatar } from "@/components/user-avatar";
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
  "assistant.undo": "assistantUndone",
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

const dayKey = (date: Date) => `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;

/** Budget change log: one compact line per change, grouped by day. */
export function BudgetAudit({ budgetId }: { budgetId: string }) {
  const { t } = useTranslation();
  const query = useInfiniteQuery(budgetAuditQuery(budgetId));
  const locale = currentLocale();
  const time = new Intl.DateTimeFormat(locale, { timeStyle: "short" });
  const day = new Intl.DateTimeFormat(locale, { weekday: "long", day: "numeric", month: "long" });
  const now = new Date();
  const today = dayKey(now);
  const yesterday = dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1));
  const dayLabel = (date: Date) => {
    const key = dayKey(date);
    if (key === today) return t("audit.today");
    if (key === yesterday) return t("audit.yesterday");
    return day.format(date);
  };

  const entries = query.data?.pages.flatMap((page) => page.entries) ?? [];
  const days: { key: string; label: string; entries: typeof entries }[] = [];
  for (const entry of entries) {
    const date = new Date(entry.createdAt);
    const key = dayKey(date);
    const last = days.at(-1);
    if (last?.key === key) last.entries.push(entry);
    else days.push({ key, label: dayLabel(date), entries: [entry] });
  }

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
        {days.map((group) => (
          <section key={group.key} aria-label={group.label}>
            <h3 className="mb-0.5 text-xs font-semibold text-muted-foreground first-letter:uppercase">
              {group.label}
            </h3>
            <ul className="divide-y">
              {group.entries.map((entry) => {
                const action = actions[entry.action as keyof typeof actions];
                const author =
                  entry.author ??
                  t(
                    entry.action === "transaction.scheduled" ? "audit.automation" : "audit.unknown",
                  );
                return (
                  <li key={entry.id} className="flex items-center gap-2.5 py-1.5 text-sm">
                    <span title={author} className="shrink-0">
                      <UserAvatar name={author} className="size-6 text-[10px]" />
                      <span className="sr-only">{author}</span>
                    </span>
                    <span className="min-w-0 flex-1 truncate">
                      {action ? t(`audit.${action}`) : t("audit.changed")}
                    </span>
                    <time
                      className="shrink-0 text-xs text-muted-foreground tabular-nums"
                      dateTime={entry.createdAt}
                    >
                      {time.format(new Date(entry.createdAt))}
                    </time>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
        {query.hasNextPage && (
          <Button
            variant="outline"
            size="sm"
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
