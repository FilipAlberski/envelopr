import {
  isIsoDate,
  occurrencesUntil,
  recurrenceIntervals,
  type ScheduleDto,
  scheduleSchema,
  todayIso,
} from "@envelopr/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Money } from "@/components/money";
import { formatAmountInput, MoneyInput, parseAmountInput } from "@/components/money-input";
import { ResponsiveModal } from "@/components/responsive-modal";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { currentLocale } from "@/i18n";
import { api, errorMessage } from "@/lib/api";
import { formatDate, useLedgerLookups } from "@/lib/ledger";
import { auditKey, schedulesKey } from "@/lib/queries";

const controlClass = "h-9 min-w-0 rounded-md border bg-background px-2 text-sm";

function ScheduleForm({
  budgetId,
  currency,
  existing,
  onClose,
  onSaved,
}: {
  budgetId: string;
  currency: string;
  existing: ScheduleDto | null;
  onClose: () => void;
  onSaved: () => Promise<unknown>;
}) {
  const { t } = useTranslation();
  const lookups = useLedgerLookups(budgetId);
  const openAccounts = lookups.accounts.filter(
    (account) => !account.closed || account.id === existing?.accountId,
  );
  const [accountId, setAccountId] = useState(existing?.accountId ?? openAccounts[0]?.id ?? "");
  const [categoryId, setCategoryId] = useState(existing?.categoryId ?? "");
  const [amount, setAmount] = useState(
    existing ? formatAmountInput(existing.amount, currency, currentLocale()) : "",
  );
  const [startDate, setStartDate] = useState(existing?.startDate ?? todayIso());
  const [interval, setInterval] = useState(existing?.interval ?? "monthly");
  const [payeeName, setPayee] = useState(existing?.payeeName ?? "");
  const [memo, setMemo] = useState(existing?.memo ?? "");
  const [enabled, setEnabled] = useState(existing?.enabled ?? true);
  const [error, setError] = useState("");
  const onBudget = lookups.accountById.get(accountId)?.onBudget;
  // A new or moved start date in the past posts the missed occurrences on save.
  const backfill =
    enabled && startDate !== existing?.startDate && isIsoDate(startDate)
      ? occurrencesUntil(startDate, interval, todayIso())
      : 0;
  const mutation = useMutation({
    mutationFn: (body: ReturnType<typeof scheduleSchema.parse>) =>
      api<ScheduleDto>(`/api/budgets/${budgetId}/schedules${existing ? `/${existing.id}` : ""}`, {
        method: existing ? "PUT" : "POST",
        body,
      }),
    onSuccess: onSaved,
  });

  async function submit(event: FormEvent) {
    event.preventDefault();
    const parsed = scheduleSchema.safeParse({
      accountId,
      amount: parseAmountInput(amount, currency),
      categoryId: onBudget && categoryId ? categoryId : null,
      startDate,
      interval,
      payeeName: payeeName.trim() || null,
      memo: memo.trim() || null,
      enabled,
    });
    if (!parsed.success) {
      setError(t("schedules.invalid"));
      return;
    }
    try {
      await mutation.mutateAsync(parsed.data);
      onClose();
    } catch (err) {
      setError(errorMessage(err, t("common.error")));
    }
  }

  return (
    <ResponsiveModal
      open
      onOpenChange={(open) => !open && onClose()}
      title={t(existing ? "schedules.edit" : "schedules.add")}
    >
      <form className="grid gap-4 pb-2" onSubmit={submit}>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="grid gap-1">
            <Label htmlFor="schedule-account">{t("transactions.account")}</Label>
            <select
              id="schedule-account"
              className={controlClass}
              value={accountId}
              onChange={(e) => setAccountId(e.target.value)}
            >
              <option value="">{t("data.chooseAccount")}</option>
              {openAccounts.map((account) => (
                <option key={account.id} value={account.id}>
                  {account.name}
                </option>
              ))}
            </select>
          </div>
          <div className="grid gap-1">
            <Label htmlFor="schedule-amount">{t("transactions.amount")}</Label>
            <MoneyInput
              id="schedule-amount"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              aria-describedby="schedule-amount-hint"
            />
            <p id="schedule-amount-hint" className="text-xs text-muted-foreground">
              {t("schedules.amountHint")}
            </p>
          </div>
          <div className="grid gap-1">
            <Label htmlFor="schedule-date">{t("schedules.firstDate")}</Label>
            <Input
              id="schedule-date"
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              required
              aria-describedby={backfill ? "schedule-date-warning" : undefined}
            />
            {backfill > 0 && (
              <p id="schedule-date-warning" className="text-xs text-amber-700 dark:text-amber-400">
                {t("schedules.pastStart", { count: backfill, date: formatDate(startDate) })}
              </p>
            )}
          </div>
          <div className="grid gap-1">
            <Label htmlFor="schedule-repeat">{t("schedules.repeat")}</Label>
            <select
              id="schedule-repeat"
              className={controlClass}
              value={interval}
              onChange={(e) => setInterval(e.target.value as ScheduleDto["interval"])}
            >
              {recurrenceIntervals.map((value) => (
                <option key={value} value={value}>
                  {t(`schedules.interval.${value}`)}
                </option>
              ))}
            </select>
          </div>
          <div className="grid gap-1">
            <Label htmlFor="schedule-payee">{t("transactions.payee")}</Label>
            <Input
              id="schedule-payee"
              maxLength={100}
              value={payeeName}
              onChange={(e) => setPayee(e.target.value)}
            />
          </div>
          {onBudget && (
            <div className="grid gap-1">
              <Label htmlFor="schedule-category">{t("transactions.category")}</Label>
              <select
                id="schedule-category"
                className={controlClass}
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
              >
                <option value="">{t("ledger.uncategorized")}</option>
                {lookups.categoryOptions
                  .filter((c) => !c.paymentAccountId && (!c.hidden || c.id === categoryId))
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {lookups.categoryName(c)}
                    </option>
                  ))}
              </select>
            </div>
          )}
        </div>
        <div className="grid gap-1">
          <Label htmlFor="schedule-memo">{t("transactions.columns.memo")}</Label>
          <Input
            id="schedule-memo"
            maxLength={500}
            value={memo}
            onChange={(e) => setMemo(e.target.value)}
          />
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => setEnabled(e.target.checked)}
            className="accent-primary"
          />
          {t("schedules.enabled")}
        </label>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" disabled={mutation.isPending || !accountId}>
            {t("common.save")}
          </Button>
        </div>
      </form>
    </ResponsiveModal>
  );
}

export function ScheduledTransactions({
  budgetId,
  currency,
  canEdit,
}: {
  budgetId: string;
  currency: string;
  canEdit: boolean;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const lookups = useLedgerLookups(budgetId);
  const key = schedulesKey(budgetId);
  const base = `/api/budgets/${budgetId}/schedules`;
  const query = useQuery({
    queryKey: key,
    queryFn: () => api<ScheduleDto[]>(base),
    refetchInterval: 60_000,
  });
  const refresh = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: key }),
      qc.invalidateQueries({ queryKey: auditKey(budgetId) }),
    ]);
  const [editing, setEditing] = useState<ScheduleDto | null | undefined>();
  const [deleting, setDeleting] = useState<ScheduleDto | null>(null);
  const remove = useMutation({
    mutationFn: (scheduleId: string) => api<void>(`${base}/${scheduleId}`, { method: "DELETE" }),
    onSuccess: async () => {
      await refresh();
      setDeleting(null);
    },
    onError: (err) => toast.error(errorMessage(err, t("common.error"))),
  });
  const items = query.data ?? [];
  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>{t("schedules.title")}</CardTitle>
          <CardDescription>{t("schedules.hint")}</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3">
          {query.isError && !query.data && (
            <p role="alert">{errorMessage(query.error, t("common.error"))}</p>
          )}
          {query.isPending && <p role="status">{t("common.loading")}</p>}
          {query.isSuccess && items.length === 0 && (
            <p className="text-sm text-muted-foreground">{t("schedules.empty")}</p>
          )}
          {items.length > 0 && (
            <ul className="divide-y">
              {items.map((schedule) => {
                const account = lookups.accountById.get(schedule.accountId);
                return (
                  <li
                    key={schedule.id}
                    className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 py-2 sm:flex"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="break-words font-medium">
                        {schedule.payeeName || schedule.memo || account?.name}
                      </p>
                      <p className="text-sm text-muted-foreground">
                        {t(`schedules.interval.${schedule.interval}`)} ·{" "}
                        {t(
                          account?.closed
                            ? "schedules.accountClosed"
                            : schedule.enabled
                              ? "schedules.next"
                              : "schedules.paused",
                          { date: formatDate(schedule.nextDate) },
                        )}
                      </p>
                    </div>
                    <Money budgetId={budgetId} value={schedule.amount} />
                    {canEdit && (
                      <div className="col-span-2 flex flex-wrap gap-2">
                        <Button size="sm" variant="outline" onClick={() => setEditing(schedule)}>
                          {t("schedules.edit")}
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setDeleting(schedule)}>
                          {t("common.delete")}
                        </Button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {canEdit && (
            <Button
              className="w-fit"
              variant="outline"
              disabled={!lookups.accounts.some((a) => !a.closed)}
              onClick={() => setEditing(null)}
            >
              {t("schedules.add")}
            </Button>
          )}
        </CardContent>
      </Card>
      {editing !== undefined && (
        <ScheduleForm
          key={editing?.id ?? "new"}
          budgetId={budgetId}
          currency={currency}
          existing={editing}
          onClose={() => setEditing(undefined)}
          onSaved={refresh}
        />
      )}
      {deleting && (
        <ResponsiveModal
          open
          onOpenChange={(open) => !open && setDeleting(null)}
          title={t("schedules.deleteTitle")}
        >
          <div className="grid gap-4 pb-2">
            <p className="text-sm">{t("schedules.deleteHint")}</p>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setDeleting(null)}>
                {t("common.cancel")}
              </Button>
              <Button
                variant="destructive"
                disabled={remove.isPending}
                onClick={() => remove.mutate(deleting.id)}
              >
                {t("common.delete")}
              </Button>
            </div>
          </div>
        </ResponsiveModal>
      )}
    </>
  );
}
