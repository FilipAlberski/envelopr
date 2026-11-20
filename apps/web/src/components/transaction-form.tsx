import {
  type ClearedStatus,
  type CreateTransactionInput,
  formatMoney,
  type TransactionDto,
  todayIso,
} from "@envelopr/shared";
import { useSuspenseQuery } from "@tanstack/react-query";
import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight, Plus, Split, Trash2, X } from "lucide-react";
import { type FormEvent, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Combobox, type ComboboxOption } from "@/components/combobox";
import { formatAmountInput, MoneyInput, parseAmountInput } from "@/components/money-input";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { currentLocale } from "@/i18n";
import { errorMessage } from "@/lib/api";
import { lastUsedAccount, rememberAccount, useLedgerLookups } from "@/lib/ledger";
import { isConnectionError } from "@/lib/outbox";
import {
  budgetQuery,
  useCreateTransaction,
  useDeleteTransaction,
  useUpdateTransaction,
} from "@/lib/queries";
import { cn } from "@/lib/utils";

type Kind = "outflow" | "inflow" | "transfer";

interface SplitLine {
  key: number;
  categoryId: string | null;
  amountText: string;
  memo: string;
}

export interface TransactionFormProps {
  budgetId: string;
  /** Edit mode when present. */
  transaction?: TransactionDto;
  /** Preselected account for new transactions. */
  accountId?: string;
  onDone: () => void;
}

/** Re-creates a deleted transaction (used by the "Undo" toast). */
export function transactionToInput(tx: TransactionDto): CreateTransactionInput {
  return {
    accountId: tx.accountId,
    date: tx.date,
    amount: tx.amount,
    payeeId: tx.payeeId,
    categoryId: tx.categoryId,
    memo: tx.memo,
    cleared: tx.cleared === "reconciled" ? "cleared" : tx.cleared,
    transferAccountId: tx.transferAccountId,
    subtransactions: tx.subtransactions.map((s) => ({
      categoryId: s.categoryId,
      amount: s.amount,
      memo: s.memo,
    })),
  };
}

let splitKey = 0;

function shiftDate(iso: string, days: number) {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function TransactionForm({
  budgetId,
  transaction,
  accountId,
  onDone,
}: TransactionFormProps) {
  const { t } = useTranslation();
  const { data: budget } = useSuspenseQuery(budgetQuery(budgetId));
  const lookups = useLedgerLookups(budgetId);
  const createTx = useCreateTransaction(budgetId);
  const updateTx = useUpdateTransaction(budgetId);
  const deleteTx = useDeleteTransaction(budgetId);
  const amountRef = useRef<HTMLInputElement>(null);
  const locale = currentLocale();
  const currency = budget.currency;
  const fmt = (minor: number) => formatMoney(minor, currency, { locale });

  const openAccounts = lookups.accounts.filter(
    (a) => !a.closed || a.id === transaction?.accountId || a.id === transaction?.transferAccountId,
  );
  const defaultAccount =
    accountId ??
    openAccounts.find((a) => a.id === lastUsedAccount(budgetId))?.id ??
    openAccounts[0]?.id ??
    "";

  // --- Initial state (from the edited transaction) --------------------------
  const incomingTransfer = Boolean(transaction?.transferAccountId && transaction.amount > 0);
  const initialKind: Kind = transaction?.transferAccountId
    ? "transfer"
    : (transaction?.amount ?? -1) > 0
      ? "inflow"
      : "outflow";
  const direction = (kind: Kind) => (kind === "inflow" ? 1 : -1);

  const [kind, setKind] = useState<Kind>(initialKind);
  const [amountText, setAmountText] = useState(
    transaction ? formatAmountInput(Math.abs(transaction.amount), currency, locale) : "",
  );
  const [fromId, setFromId] = useState(
    transaction
      ? incomingTransfer
        ? (transaction.transferAccountId ?? "")
        : transaction.accountId
      : defaultAccount,
  );
  const [toId, setToId] = useState(
    transaction?.transferAccountId
      ? incomingTransfer
        ? transaction.accountId
        : transaction.transferAccountId
      : "",
  );
  const [payeeId, setPayeeId] = useState<string | null>(transaction?.payeeId ?? null);
  const [newPayee, setNewPayee] = useState<string | null>(null);
  const [categoryId, setCategoryId] = useState<string | null>(transaction?.categoryId ?? null);
  const [date, setDate] = useState(transaction?.date ?? todayIso());
  const [memo, setMemo] = useState(transaction?.memo ?? "");
  const [customDate, setCustomDate] = useState(false);
  // New entries hide the rarely used fields; edits show everything.
  const [showMore, setShowMore] = useState(Boolean(transaction));
  const today = todayIso();
  const quickDates = [
    { label: t("transactions.today"), date: today },
    { label: t("transactions.yesterday"), date: shiftDate(today, -1) },
  ];
  const [cleared, setCleared] = useState(transaction ? transaction.cleared !== "uncleared" : false);
  const [splits, setSplits] = useState<SplitLine[] | null>(
    transaction && transaction.subtransactions.length > 0
      ? transaction.subtransactions.map((s) => ({
          key: ++splitKey,
          categoryId: s.categoryId,
          amountText: formatAmountInput(s.amount * direction(initialKind), currency, locale),
          memo: s.memo ?? "",
        }))
      : null,
  );
  const [errors, setErrors] = useState<Record<string, string>>({});

  // --- Derived ---------------------------------------------------------------
  const from = lookups.accountById.get(fromId);
  const to = lookups.accountById.get(toId);
  const isTransfer = kind === "transfer";
  const showCategory = isTransfer
    ? Boolean(from && to && from.onBudget !== to.onBudget)
    : from?.onBudget !== false;
  const canSplit = !isTransfer && from?.onBudget !== false;

  const categoryOptions = useMemo<ComboboxOption[]>(() => {
    const options = lookups.categoryOptions
      .filter((c) => !c.paymentAccountId && (!c.hidden || c.id === categoryId))
      .map((c) => ({
        value: c.id,
        label: lookups.categoryName(c),
        group: c.isSystemGroup ? t("categories.received") : c.groupName,
        keywords: [c.groupName],
      }));
    // Income usually goes to Ready to Assign: show the system group first for inflows only.
    return kind === "inflow"
      ? options
      : [
          ...options.filter((o) => !lookups.categoryById.get(o.value)?.systemKind),
          ...options.filter((o) => lookups.categoryById.get(o.value)?.systemKind),
        ];
  }, [lookups, categoryId, kind, t]);

  const payeeOptions = useMemo<ComboboxOption[]>(
    () =>
      lookups.payees
        .filter((p) => !p.systemKind || p.id === payeeId)
        .map((p) => ({
          value: p.id,
          label: p.systemKind ? t(`ledger.systemPayee.${p.systemKind}`) : p.name,
        })),
    [lookups.payees, payeeId, t],
  );

  const amount = parseAmountInput(amountText, currency);
  const splitTotal = (splits ?? []).reduce(
    (sum, line) => sum + (parseAmountInput(line.amountText, currency) || 0),
    0,
  );
  const splitRemaining = (amount && Number.isFinite(amount) ? amount : 0) - splitTotal;

  // --- Handlers --------------------------------------------------------------
  const selectPayee = (id: string | null) => {
    setPayeeId(id);
    setNewPayee(null);
    const suggestion = id ? lookups.payeeById.get(id)?.lastCategoryId : null;
    if (suggestion && !categoryId && !splits) setCategoryId(suggestion);
  };

  const startSplit = () => {
    const first = amount && Number.isFinite(amount) ? amount : 0;
    setSplits([
      {
        key: ++splitKey,
        categoryId,
        amountText: first ? formatAmountInput(first, currency, locale) : "",
        memo: "",
      },
      { key: ++splitKey, categoryId: null, amountText: "", memo: "" },
    ]);
    setCategoryId(null);
  };

  const updateSplit = (key: number, patch: Partial<SplitLine>) =>
    setSplits((lines) => lines?.map((l) => (l.key === key ? { ...l, ...patch } : l)) ?? null);

  function buildInput(): CreateTransactionInput | null {
    const next: Record<string, string> = {};
    if (amount === null || Number.isNaN(amount) || amount <= 0) {
      next.amount = Number.isNaN(amount)
        ? t("transactions.amountInvalid")
        : t("transactions.amountRequired");
    }
    if (!fromId) next.account = t("transactions.accountRequired");
    if (isTransfer && (!toId || toId === fromId)) next.to = t("transactions.toAccountRequired");
    if (splits && splitRemaining !== 0) {
      next.split = t("transactions.splitRemaining", { amount: fmt(splitRemaining) });
    }
    if (splits?.some((l) => Number.isNaN(parseAmountInput(l.amountText, currency)))) {
      next.split = t("transactions.amountInvalid");
    }
    setErrors(next);
    if (Object.keys(next).length > 0 || amount === null) return null;

    const status: ClearedStatus = cleared
      ? transaction?.cleared === "reconciled"
        ? "reconciled"
        : "cleared"
      : "uncleared";
    const common = { date, memo: memo.trim() || null, cleared: status };

    if (isTransfer) {
      // Editing the receiving side of a transfer keeps that row as the edited one.
      const incoming = incomingTransfer;
      return {
        ...common,
        accountId: incoming ? toId : fromId,
        transferAccountId: incoming ? fromId : toId,
        amount: incoming ? amount : -amount,
        payeeId: null,
        payeeName: null,
        categoryId: showCategory ? categoryId : null,
        subtransactions: [],
      };
    }
    const dir = direction(kind);
    return {
      ...common,
      accountId: fromId,
      transferAccountId: null,
      amount: dir * amount,
      payeeId: newPayee ? null : payeeId,
      payeeName: newPayee,
      categoryId: splits || !showCategory ? null : categoryId,
      subtransactions:
        splits?.map((l) => ({
          categoryId: l.categoryId,
          amount: dir * (parseAmountInput(l.amountText, currency) ?? 0),
          memo: l.memo.trim() || null,
        })) ?? [],
    };
  }

  async function submit(event: FormEvent, addAnother = false) {
    event.preventDefault();
    const input = buildInput();
    if (!input) return;
    try {
      let queued = false;
      if (transaction) await updateTx.mutateAsync({ id: transaction.id, ...input });
      else ({ queued } = await createTx.mutateAsync(input));
      rememberAccount(budgetId, fromId);
      toast.success(t(queued ? "offline.queued" : "transactions.saved"));
      if (addAnother) {
        setAmountText("");
        setPayeeId(null);
        setNewPayee(null);
        setCategoryId(null);
        setMemo("");
        setSplits(null);
        amountRef.current?.focus();
      } else {
        onDone();
      }
    } catch (err) {
      toast.error(
        isConnectionError(err) ? t("offline.unavailable") : errorMessage(err, t("common.error")),
      );
    }
  }

  async function remove() {
    if (!transaction) return;
    try {
      await deleteTx.mutateAsync(transaction.id);
      onDone();
      toast(t("transactions.deleted"), {
        action: {
          label: t("transactions.undo"),
          onClick: () =>
            createTx
              .mutateAsync(transactionToInput(transaction))
              .then(({ queued }) =>
                toast.success(t(queued ? "offline.queued" : "transactions.restored")),
              )
              .catch((err) => toast.error(errorMessage(err, t("common.error")))),
        },
      });
    } catch (err) {
      toast.error(
        isConnectionError(err) ? t("offline.unavailable") : errorMessage(err, t("common.error")),
      );
    }
  }

  const pending = createTx.isPending || updateTx.isPending || deleteTx.isPending;
  const kinds: { value: Kind; label: string; icon: typeof ArrowUpRight }[] = [
    { value: "outflow", label: t("transactions.outflow"), icon: ArrowUpRight },
    { value: "inflow", label: t("transactions.inflow"), icon: ArrowDownLeft },
    { value: "transfer", label: t("transactions.transfer"), icon: ArrowLeftRight },
  ];

  const accountSelect = (
    id: string,
    value: string,
    onChange: (v: string) => void,
    exclude?: string,
  ) => (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger id={id} className="w-full">
        <SelectValue placeholder={t("transactions.accountRequired")} />
      </SelectTrigger>
      <SelectContent>
        {openAccounts
          .filter((a) => a.id !== exclude)
          .map((a) => (
            <SelectItem key={a.id} value={a.id}>
              {a.name}
            </SelectItem>
          ))}
      </SelectContent>
    </Select>
  );

  return (
    <form onSubmit={(e) => submit(e)} className="grid gap-3 pb-2" noValidate>
      {/* Kind */}
      <fieldset className="grid grid-cols-3 gap-1 rounded-lg bg-muted p-1">
        <legend className="sr-only">{t("transactions.title")}</legend>
        {kinds.map((k) => (
          <button
            key={k.value}
            type="button"
            aria-pressed={kind === k.value}
            onClick={() => {
              setKind(k.value);
              if (k.value === "transfer") setSplits(null);
            }}
            className={cn(
              "flex items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-sm font-medium text-muted-foreground transition-colors",
              kind === k.value && "bg-background text-foreground shadow-sm",
            )}
          >
            <k.icon className="size-4" aria-hidden="true" />
            {k.label}
          </button>
        ))}
      </fieldset>

      {/* Amount */}
      <div className="grid gap-1.5">
        <Label htmlFor="tx-amount">{t("transactions.amount")}</Label>
        <div className="relative">
          <MoneyInput
            id="tx-amount"
            ref={amountRef}
            autoFocus
            value={amountText}
            onChange={(e) => setAmountText(e.target.value)}
            onBlur={() => {
              if (amount !== null && Number.isFinite(amount)) {
                setAmountText(formatAmountInput(amount, currency, locale));
              }
            }}
            placeholder="0"
            aria-invalid={Boolean(errors.amount)}
            className="h-12 pr-14 text-2xl font-semibold"
          />
          <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-muted-foreground">
            {currency}
          </span>
        </div>
        <p className={cn("text-sm", errors.amount ? "text-destructive" : "text-muted-foreground")}>
          {errors.amount ?? t("transactions.amountHint")}
        </p>
      </div>

      {/* Accounts */}
      <div className={cn("grid gap-4", isTransfer && "sm:grid-cols-2")}>
        <div className="grid gap-1.5">
          <Label htmlFor="tx-account">
            {isTransfer ? t("transactions.fromAccount") : t("transactions.account")}
          </Label>
          {accountSelect("tx-account", fromId, setFromId)}
          {errors.account && <p className="text-sm text-destructive">{errors.account}</p>}
        </div>
        {isTransfer && (
          <div className="grid gap-1.5">
            <Label htmlFor="tx-to">{t("transactions.toAccount")}</Label>
            {accountSelect("tx-to", toId, setToId, fromId)}
            {errors.to && <p className="text-sm text-destructive">{errors.to}</p>}
          </div>
        )}
      </div>

      {/* Payee */}
      {!isTransfer && (
        <div className="grid gap-1.5">
          <Label htmlFor="tx-payee">
            {kind === "inflow" ? t("transactions.payeeInflow") : t("transactions.payee")}
          </Label>
          <Combobox
            id="tx-payee"
            value={payeeId}
            createdLabel={newPayee}
            options={payeeOptions}
            onChange={selectPayee}
            onCreate={(name) => {
              setPayeeId(null);
              setNewPayee(name);
            }}
            placeholder={t("transactions.payeePlaceholder")}
          />
        </div>
      )}

      {/* Category / split */}
      {showCategory && !splits && (
        <div className="grid gap-1.5">
          <div className="flex items-center justify-between">
            <Label htmlFor="tx-category">{t("transactions.category")}</Label>
            {canSplit && (
              <Button type="button" variant="ghost" size="sm" className="h-7" onClick={startSplit}>
                <Split /> {t("transactions.split")}
              </Button>
            )}
          </div>
          <Combobox
            id="tx-category"
            value={categoryId}
            options={categoryOptions}
            onChange={setCategoryId}
            placeholder={t("transactions.categoryPlaceholder")}
          />
        </div>
      )}
      {isTransfer && !showCategory && from && to && (
        <p className="text-sm text-muted-foreground">{t("transactions.categoryNotNeeded")}</p>
      )}
      {splits && (
        <fieldset className="grid gap-2 rounded-lg border p-3">
          <legend className="px-1 text-sm font-medium">{t("transactions.split")}</legend>
          {splits.map((line, index) => (
            <div key={line.key} className="grid grid-cols-[1fr_7rem_auto] items-start gap-2">
              <Combobox
                value={line.categoryId}
                options={categoryOptions}
                onChange={(v) => updateSplit(line.key, { categoryId: v })}
                placeholder={t("transactions.categoryPlaceholder")}
              />
              <MoneyInput
                aria-label={`${t("transactions.amount")} ${index + 1}`}
                value={line.amountText}
                onChange={(e) => updateSplit(line.key, { amountText: e.target.value })}
                placeholder="0"
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={t("common.delete")}
                disabled={splits.length <= 2}
                onClick={() => setSplits(splits.filter((l) => l.key !== line.key))}
              >
                <X />
              </Button>
            </div>
          ))}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() =>
                setSplits([
                  ...splits,
                  {
                    key: ++splitKey,
                    categoryId: null,
                    amountText:
                      splitRemaining > 0 ? formatAmountInput(splitRemaining, currency, locale) : "",
                    memo: "",
                  },
                ])
              }
            >
              <Plus /> {t("transactions.splitAddLine")}
            </Button>
            <span
              className={cn(
                "text-sm",
                splitRemaining === 0 ? "text-muted-foreground" : "font-medium text-destructive",
              )}
            >
              {t("transactions.splitRemaining", { amount: fmt(splitRemaining) })}
            </span>
          </div>
          {errors.split && <p className="text-sm text-destructive">{errors.split}</p>}
          <Button
            type="button"
            variant="link"
            size="sm"
            className="justify-self-start px-0"
            onClick={() => {
              setCategoryId(splits[0]?.categoryId ?? null);
              setSplits(null);
            }}
          >
            {t("transactions.removeSplit")}
          </Button>
        </fieldset>
      )}

      {/* Date: one tap for today or yesterday */}
      <fieldset>
        <legend className="mb-1.5 text-sm font-medium">{t("transactions.date")}</legend>
        <div className="flex flex-wrap items-center gap-1.5">
          {quickDates.map((option) => (
            <Button
              key={option.label}
              type="button"
              size="sm"
              variant={date === option.date && !customDate ? "default" : "outline"}
              aria-pressed={date === option.date && !customDate}
              onClick={() => {
                setCustomDate(false);
                setDate(option.date);
              }}
            >
              {option.label}
            </Button>
          ))}
          {customDate || !quickDates.some((option) => option.date === date) ? (
            <Input
              id="tx-date"
              type="date"
              aria-label={t("transactions.date")}
              className="h-8 w-auto"
              value={date}
              required
              onChange={(e) => e.target.value && setDate(e.target.value)}
            />
          ) : (
            <Button type="button" size="sm" variant="ghost" onClick={() => setCustomDate(true)}>
              {t("transactions.otherDate")}
            </Button>
          )}
        </div>
      </fieldset>

      {showMore ? (
        <>
          <div className="grid gap-1.5">
            <Label htmlFor="tx-memo">{t("transactions.memo")}</Label>
            <Input
              id="tx-memo"
              value={memo}
              maxLength={500}
              onChange={(e) => setMemo(e.target.value)}
            />
          </div>
          <div className="flex items-start gap-2">
            <Checkbox
              id="tx-cleared"
              checked={cleared}
              onCheckedChange={(v) => setCleared(v === true)}
            />
            <div className="grid gap-0.5 leading-none">
              <Label htmlFor="tx-cleared">{t("transactions.cleared")}</Label>
              <p className="text-xs text-muted-foreground">{t("transactions.clearedHint")}</p>
            </div>
          </div>
        </>
      ) : (
        <Button
          type="button"
          variant="link"
          size="sm"
          className="justify-self-start px-0 text-muted-foreground"
          onClick={() => setShowMore(true)}
        >
          {t("transactions.more")}
        </Button>
      )}

      <div className="sticky bottom-0 -mx-1 grid grid-cols-2 gap-2 bg-background px-1 pt-2 pb-1 sm:static sm:flex sm:items-center">
        {transaction && (
          <Button
            type="button"
            variant="ghost"
            className="text-destructive hover:text-destructive"
            onClick={remove}
            disabled={pending}
          >
            <Trash2 /> {t("common.delete")}
          </Button>
        )}
        {!transaction && (
          <Button
            type="button"
            variant="outline"
            size="lg"
            className="sm:h-9"
            disabled={pending}
            onClick={(e) => submit(e, true)}
          >
            {t("transactions.saveAndNew")}
          </Button>
        )}
        <Button type="submit" disabled={pending} size="lg" className="sm:ml-auto sm:h-9">
          {t("transactions.save")}
        </Button>
      </div>
    </form>
  );
}
