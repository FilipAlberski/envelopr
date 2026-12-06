import type { BudgetMonthDto, CategoryDto, UpdateAssignmentsInput } from "@envelopr/shared";
import { type FormEvent, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Money } from "@/components/money";
import { formatAmountInput, MoneyInput, parseAmountInput } from "@/components/money-input";
import { ResponsiveModal } from "@/components/responsive-modal";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { currentLocale } from "@/i18n";
import { useMoney } from "@/lib/ledger";
import { cn } from "@/lib/utils";

type CategoryMonth = BudgetMonthDto["categories"][string];

type AssignMode = "set" | "add" | "subtract";

/**
 * The amount assigned to a category. While it is focused, + / − / = buttons
 * switch between typing the change ("add 400") and typing the new total, so
 * nobody has to work out 2000 + 400 in their head (phone keypads have no +).
 */
export function AssignedInput({
  category,
  value,
  currency,
  save,
  className,
}: {
  category: CategoryDto;
  value: CategoryMonth;
  currency: string;
  save: (changes: UpdateAssignmentsInput) => Promise<unknown>;
  className?: string;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<{ text: string; assigned: number; version: string | null }>();
  const [mode, setMode] = useState<AssignMode>("set");
  const [focused, setFocused] = useState(false);
  const [pending, setPending] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const locale = currentLocale();
  const display = formatAmountInput(value.assigned, currency, locale);
  const base = draft?.assigned ?? value.assigned;

  /** The new assigned amount, or undefined when nothing changes; NaN when invalid. */
  function result(text: string | undefined): number | undefined {
    if (text === undefined) return undefined;
    const typed = parseAmountInput(text, currency);
    if (mode === "set") return typed ?? 0;
    if (typed === null) return undefined;
    return mode === "add" ? base + typed : base - typed;
  }

  function reset() {
    setDraft(undefined);
    setMode("set");
    setInvalid(false);
  }

  async function commit() {
    setFocused(false);
    if (!draft) {
      setMode("set");
      return;
    }
    const assigned = result(draft.text);
    if (assigned !== undefined && !Number.isSafeInteger(assigned)) {
      setInvalid(true);
      return;
    }
    const version = draft.version;
    reset();
    if (assigned === undefined || assigned === draft.assigned) return;
    setPending(true);
    try {
      await save([{ categoryId: category.id, assigned, version }]);
    } finally {
      setPending(false);
    }
  }

  function choose(next: AssignMode) {
    setInvalid(false);
    setMode(next);
    // + and − start from an empty field: you type only the change.
    setDraft({
      assigned: base,
      version: draft ? draft.version : value.version,
      text: next === "set" ? formatAmountInput(base, currency, locale) : "",
    });
    input.current?.focus();
    if (next === "set") requestAnimationFrame(() => input.current?.select());
  }

  const preview = mode === "set" ? undefined : result(draft?.text);
  const modes: { mode: AssignMode; label: string; aria: string }[] = [
    { mode: "add", label: "+", aria: t("categories.assignAdd") },
    { mode: "subtract", label: "−", aria: t("categories.assignSubtract") },
    { mode: "set", label: "=", aria: t("categories.assignSet") },
  ];

  return (
    <Popover open={focused && !pending}>
      <PopoverAnchor asChild>
        <MoneyInput
          ref={input}
          aria-label={`${category.name} · ${t("categories.assigned")}`}
          aria-invalid={invalid}
          title={invalid ? t("categories.invalidAmount") : undefined}
          data-budget-assignment=""
          className={cn("h-8 px-1.5", className)}
          readOnly={pending}
          placeholder={mode === "set" ? undefined : mode === "add" ? "+" : "−"}
          value={draft?.text ?? display}
          onFocus={(event) => {
            setFocused(true);
            if (mode === "set") event.currentTarget.select();
          }}
          onChange={(event) => {
            setInvalid(false);
            setDraft({
              assigned: base,
              version: draft ? draft.version : value.version,
              text: event.target.value,
            });
          }}
          // Moving to the + / − / = buttons keeps editing; anywhere else saves at once.
          onBlur={(event) => {
            if (event.relatedTarget?.closest("[data-assign-mode]")) return;
            void commit();
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              reset();
              event.currentTarget.blur();
            }
            if (event.key === "+" || event.key === "-") {
              // On a keyboard, + or − typed first switches the mode too.
              if (
                (draft?.text ?? display) === display ||
                event.currentTarget.selectionStart === 0
              ) {
                event.preventDefault();
                choose(event.key === "+" ? "add" : "subtract");
                return;
              }
            }
            if (event.key !== "Enter") return;
            event.preventDefault();
            const current = event.currentTarget;
            const fields = [
              ...document.querySelectorAll<HTMLInputElement>("input[data-budget-assignment]"),
            ];
            const next = fields[fields.indexOf(current) + 1];
            if (next) next.focus();
            else current.blur();
          }}
        />
      </PopoverAnchor>
      <PopoverContent
        side="bottom"
        align="end"
        sideOffset={6}
        className="flex w-auto items-center gap-1 p-1"
        onOpenAutoFocus={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => event.preventDefault()}
      >
        {modes.map((item) => (
          <Button
            key={item.mode}
            type="button"
            size="sm"
            variant={mode === item.mode ? "default" : "ghost"}
            className="money h-9 w-10 text-lg"
            aria-label={item.aria}
            aria-pressed={mode === item.mode}
            data-assign-mode=""
            // Keep the keyboard open: the field must not lose focus.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => choose(item.mode)}
          >
            {item.label}
          </Button>
        ))}
        {preview !== undefined && Number.isSafeInteger(preview) && (
          <span className="money px-2 text-sm text-muted-foreground">
            = {formatAmountInput(preview, currency, locale)}
          </span>
        )}
      </PopoverContent>
    </Popover>
  );
}

const TO_READY_TO_ASSIGN = "ready-to-assign";

export function MoveMoneyDialog({
  budgetId,
  source,
  categories,
  month,
  currency,
  save,
  onClose,
}: {
  budgetId: string;
  source: CategoryDto;
  categories: CategoryDto[];
  month: BudgetMonthDto;
  currency: string;
  save: (changes: UpdateAssignmentsInput) => Promise<unknown>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [snapshot] = useState(month);
  const [destination, setDestination] = useState("");
  const [amount, setAmount] = useState(() =>
    formatAmountInput(
      Math.max(0, month.categories[source.id]?.available ?? 0),
      currency,
      currentLocale(),
    ),
  );
  const [pending, setPending] = useState(false);
  const from = snapshot.categories[source.id];
  const toReady = destination === TO_READY_TO_ASSIGN;
  const to = toReady ? null : snapshot.categories[destination];
  const minor = parseAmountInput(amount, currency);
  const valid =
    Number.isSafeInteger(minor) &&
    minor !== null &&
    minor > 0 &&
    from &&
    (toReady || to) &&
    minor <= from.available &&
    Number.isSafeInteger(from.assigned - minor) &&
    (!to || Number.isSafeInteger(to.assigned + minor));

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!valid || pending) return;
    setPending(true);
    try {
      const lower = {
        categoryId: source.id,
        assigned: from.assigned - minor,
        version: from.version,
      };
      await save(
        to
          ? [lower, { categoryId: destination, assigned: to.assigned + minor, version: to.version }]
          : [lower],
      );
      onClose();
    } finally {
      setPending(false);
    }
  }

  return (
    <ResponsiveModal
      open
      onOpenChange={(open) => !open && onClose()}
      title={`${t("categories.move")} · ${source.name}`}
    >
      <form className="grid gap-4 pb-2" onSubmit={submit}>
        <p className="text-sm text-muted-foreground">
          {t("categories.available")} <Money budgetId={budgetId} value={from?.available ?? 0} />
        </p>
        <div className="grid gap-1.5">
          <Label htmlFor="move-destination">{t("categories.destination")}</Label>
          <Select value={destination} onValueChange={setDestination}>
            <SelectTrigger id="move-destination" className="w-full">
              <SelectValue placeholder={t("categories.chooseCategory")} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={TO_READY_TO_ASSIGN}>{t("ledger.readyToAssign")}</SelectItem>
              {categories
                .filter((category) => category.id !== source.id)
                .map((category) => (
                  <SelectItem key={category.id} value={category.id}>
                    {category.name}
                  </SelectItem>
                ))}
            </SelectContent>
          </Select>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="move-amount">{t("transactions.amount")}</Label>
          <MoneyInput
            id="move-amount"
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
          />
        </div>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" disabled={!valid || pending}>
            {t("categories.move")}
          </Button>
        </div>
      </form>
    </ResponsiveModal>
  );
}

const FROM_READY_TO_ASSIGN = "ready-to-assign";

/**
 * Covers a category's overspending with money from Ready to Assign or from another category
 * that has money available (like "Cover overspending" in YNAB).
 */
export function CoverOverspendingDialog({
  budgetId,
  target,
  categories,
  month,
  currency,
  save,
  onClose,
}: {
  budgetId: string;
  target: CategoryDto;
  categories: CategoryDto[];
  month: BudgetMonthDto;
  currency: string;
  save: (changes: UpdateAssignmentsInput) => Promise<unknown>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const format = useMoney(budgetId);
  const [snapshot] = useState(month);
  const to = snapshot.categories[target.id];
  const missing = Math.max(0, -(to?.available ?? 0));
  const sources = categories.filter(
    (category) =>
      category.id !== target.id && (snapshot.categories[category.id]?.available ?? 0) > 0,
  );
  const [sourceId, setSourceId] = useState(FROM_READY_TO_ASSIGN);
  const [amount, setAmount] = useState(formatAmountInput(missing, currency, currentLocale()));
  const [pending, setPending] = useState(false);
  const from = sourceId === FROM_READY_TO_ASSIGN ? null : snapshot.categories[sourceId];
  const minor = parseAmountInput(amount, currency);
  const tooMuch = from !== null && minor !== null && minor > (from?.available ?? 0);
  const valid =
    to !== undefined &&
    minor !== null &&
    Number.isSafeInteger(minor) &&
    minor > 0 &&
    !tooMuch &&
    (sourceId === FROM_READY_TO_ASSIGN || from !== undefined);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!valid || pending || !to || minor === null) return;
    setPending(true);
    try {
      const raise = { categoryId: target.id, assigned: to.assigned + minor, version: to.version };
      await save(
        from
          ? [
              { categoryId: sourceId, assigned: from.assigned - minor, version: from.version },
              raise,
            ]
          : [raise],
      );
      onClose();
    } finally {
      setPending(false);
    }
  }

  return (
    <ResponsiveModal
      open
      onOpenChange={(open) => !open && onClose()}
      title={`${t("assign.coverTitle")} · ${target.name}`}
    >
      <form className="grid gap-4 pb-2" onSubmit={submit}>
        <p className="text-sm text-muted-foreground">
          {t("assign.overspentBy")}{" "}
          <Money budgetId={budgetId} value={-missing} className="font-semibold" />
        </p>
        <div className="grid gap-1.5">
          <Label htmlFor="cover-source">{t("assign.coverFrom")}</Label>
          <Select value={sourceId} onValueChange={setSourceId}>
            <SelectTrigger id="cover-source" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={FROM_READY_TO_ASSIGN}>
                {t("ledger.readyToAssign")} · {format(snapshot.readyToAssign)}
              </SelectItem>
              {sources.map((category) => (
                <SelectItem key={category.id} value={category.id}>
                  {category.name} · {format(snapshot.categories[category.id]?.available ?? 0)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="cover-amount">{t("transactions.amount")}</Label>
          <MoneyInput
            id="cover-amount"
            value={amount}
            aria-invalid={tooMuch}
            onChange={(event) => setAmount(event.target.value)}
          />
          {tooMuch && <p className="text-xs text-destructive">{t("assign.notEnough")}</p>}
        </div>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" disabled={!valid || pending}>
            {t("assign.cover")}
          </Button>
        </div>
      </form>
    </ResponsiveModal>
  );
}

/**
 * Fixes Ready to Assign in a couple of taps (like YNAB's "Fix this" / "Assign" on the RTA
 * banner). Below zero: tap the categories to take money back from. Above zero: tap the
 * category that should get the money. Each tap moves the amount from the field (capped by
 * what is there), then the field follows the new Ready to Assign.
 */
export function ReadyToAssignDialog({
  budgetId,
  categories,
  month,
  currency,
  save,
  onClose,
}: {
  budgetId: string;
  categories: CategoryDto[];
  /** Live month data: it refreshes after every move. */
  month: BudgetMonthDto;
  currency: string;
  save: (changes: UpdateAssignmentsInput) => Promise<boolean>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const format = useMoney(budgetId);
  const ready = month.readyToAssign;
  const [taking] = useState(ready < 0);
  const [text, setText] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const left = taking ? Math.max(0, -ready) : Math.max(0, ready);
  const amountText = text ?? formatAmountInput(left, currency, currentLocale());
  const minor = parseAmountInput(amountText, currency);
  const amount = minor !== null && Number.isSafeInteger(minor) && minor > 0 ? minor : null;

  const rows = categories
    .map((category) => ({ category, value: month.categories[category.id] }))
    .filter(
      (row): row is { category: CategoryDto; value: CategoryMonth } =>
        row.value !== undefined && (!taking || row.value.available > 0),
    )
    .sort((a, b) =>
      taking
        ? b.value.available - a.value.available
        : Number(b.value.available < 0) - Number(a.value.available < 0),
    );

  async function move(category: CategoryDto, value: CategoryMonth) {
    if (amount === null || pending) return;
    const moved = taking ? Math.min(amount, value.available) : amount;
    if (moved <= 0) return;
    const assigned = value.assigned + (taking ? -moved : moved);
    setPending(true);
    try {
      const done = await save([{ categoryId: category.id, assigned, version: value.version }]);
      if (!done) return;
      setText(null);
      toast.success(
        t(taking ? "assign.took" : "assign.gave", { amount: format(moved), name: category.name }),
      );
      if (moved >= left) onClose();
    } finally {
      setPending(false);
    }
  }

  return (
    <ResponsiveModal
      open
      onOpenChange={(open) => !open && onClose()}
      title={t(taking ? "assign.fixTitle" : "assign.giveTitle")}
    >
      <div className="grid gap-4 pb-2">
        <p className="text-sm text-muted-foreground">
          {t(taking ? "assign.fixHint" : "assign.giveHint", { amount: format(left) })}
        </p>
        <div className="grid gap-1.5">
          <Label htmlFor="rta-amount">
            {t(taking ? "assign.takeAmount" : "assign.giveAmount")}
          </Label>
          <MoneyInput
            id="rta-amount"
            value={amountText}
            aria-invalid={amount === null}
            onChange={(event) => setText(event.target.value)}
          />
        </div>
        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("assign.noSources")}</p>
        ) : (
          <ul className="max-h-[50vh] divide-y overflow-y-auto rounded-lg border">
            {rows.map(({ category, value }) => {
              const moved =
                amount === null ? 0 : taking ? Math.min(amount, value.available) : amount;
              return (
                <li key={category.id}>
                  <button
                    type="button"
                    className="flex w-full items-center gap-3 px-3 py-2.5 text-left text-sm transition-colors hover:bg-muted/60 disabled:opacity-50"
                    disabled={pending || moved <= 0}
                    onClick={() => void move(category, value)}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{category.name}</span>
                      <span className="block text-xs text-muted-foreground">
                        {t("categories.available")}{" "}
                        <Money budgetId={budgetId} value={value.available} />
                      </span>
                    </span>
                    {moved > 0 && (
                      <span
                        className={cn(
                          "shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold tabular-nums",
                          taking
                            ? "bg-destructive/10 text-destructive"
                            : "bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300",
                        )}
                      >
                        {taking ? "−" : "+"}
                        {format(moved)}
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        <div className="flex justify-end">
          <Button type="button" variant="ghost" onClick={onClose}>
            {t("common.done")}
          </Button>
        </div>
      </div>
    </ResponsiveModal>
  );
}
