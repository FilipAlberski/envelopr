import {
  type AssistantBudgetPlan,
  type AssistantChatMessage,
  type AssistantEvent,
  type AssistantProposal,
  budgetPermissions,
  type CategoryGroupDto,
  currentMonth,
  todayIso,
} from "@envelopr/shared";
import { useQuery, useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  ArrowUp,
  Camera,
  Check,
  Loader2,
  type LucideIcon,
  PencilLine,
  Receipt,
  RotateCcw,
  Sparkles,
  Square,
  X,
} from "lucide-react";
import {
  type ChangeEvent,
  type FormEvent,
  type KeyboardEvent,
  useEffect,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { EmptyState } from "@/components/empty-state";
import { Money } from "@/components/money";
import { PageHeader } from "@/components/page-header";
import { useQuickAdd } from "@/components/quick-add";
import { Button } from "@/components/ui/button";
import { ApiError, api, errorMessage } from "@/lib/api";
import { type PreparedImage, prepareImage } from "@/lib/image";
import { formatMonthLabel, useMoney } from "@/lib/ledger";
import {
  accountsQuery,
  assistantStatusQuery,
  budgetMonthQuery,
  budgetQuery,
  categoriesQuery,
  invalidateLedger,
  meQuery,
  queryKeys,
  useApplyProposal,
} from "@/lib/queries";
import { cn, newId } from "@/lib/utils";

type ProposalStatus = "pending" | "applying" | "applied" | "dismissed" | "undone";

type ChatItem =
  | {
      id: string;
      kind: "user" | "assistant" | "error";
      text: string;
      /** A photo was sent with the question (the photo itself is not kept). */
      photo?: boolean;
      /** What was read from the photo; sent again as part of the question in later turns. */
      receipt?: string;
      receiptLabel?: string;
    }
  | { id: string; kind: "proposal"; proposal: AssistantProposal; status: ProposalStatus };

const storageKey = (budgetId: string) => `envelopr.assistant.${budgetId}`;

/** The conversation survives reloads within the browser tab, not longer. */
function loadItems(budgetId: string): ChatItem[] {
  try {
    const raw = sessionStorage.getItem(storageKey(budgetId));
    const items = raw ? (JSON.parse(raw) as ChatItem[]) : [];
    // A card that was being applied when the page closed is shown as still pending.
    return items.map((item) =>
      item.kind === "proposal" && item.status === "applying"
        ? { ...item, status: "pending" }
        : item,
    );
  } catch {
    return [];
  }
}

/** What the model sees of earlier turns: the questions and its own answers. */
function history(items: ChatItem[]): AssistantChatMessage[] {
  const messages: AssistantChatMessage[] = [];
  for (const item of items) {
    if (item.kind !== "user" && item.kind !== "assistant") continue;
    const last = messages.at(-1);
    const text = item.receipt ? `${item.text}\n\n${item.receipt}` : item.text;
    if (last?.role === item.kind) last.content += `\n\n${text}`;
    else messages.push({ role: item.kind, content: text });
  }
  // The API takes at most 40 messages of 8000 characters, and the first must be a question.
  for (const message of messages) message.content = message.content.slice(0, 8000);
  const recent = messages.slice(-39);
  while (recent[0]?.role === "assistant") recent.shift();
  return recent;
}

async function* streamChat(
  budgetId: string,
  body: {
    messages: AssistantChatMessage[];
    month: string;
    image?: { mediaType: PreparedImage["mediaType"]; data: string };
  },
  signal: AbortSignal,
): AsyncGenerator<AssistantEvent> {
  const res = await fetch(`/api/budgets/${budgetId}/assistant/chat`, {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok || !res.body) {
    let parsed = {};
    try {
      parsed = await res.json();
    } catch {}
    throw new ApiError(res.status, parsed);
  }
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += value;
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) if (line.trim()) yield JSON.parse(line) as AssistantEvent;
  }
}

function ProposalCard({
  budgetId,
  item,
  canEdit,
  onStatus,
}: {
  budgetId: string;
  item: Extract<ChatItem, { kind: "proposal" }>;
  canEdit: boolean;
  onStatus: (status: ProposalStatus) => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const apply = useApplyProposal(budgetId);
  const { proposal, status } = item;
  const { data: accounts = [] } = useQuery(accountsQuery(budgetId));
  const { data: groups = [] } = useQuery(categoriesQuery(budgetId));
  const month = proposal.kind === "assignments" ? proposal.month : currentMonth();
  const { data: budgetMonth } = useQuery({
    ...budgetMonthQuery(budgetId, month),
    enabled: proposal.kind === "assignments",
  });
  const accountName = (id: string | null | undefined) =>
    accounts.find((a) => a.id === id)?.name ?? t("assistant.proposal.unknown");
  const categoryName = (id: string | null | undefined) =>
    groups.flatMap((g) => g.categories).find((c) => c.id === id)?.name ??
    t("assistant.proposal.unknown");
  const today = todayIso();

  async function undo(result: Awaited<ReturnType<typeof apply.mutateAsync>>) {
    try {
      if (result.undo) {
        await api(`/api/budgets/${budgetId}/assistant/undo`, { method: "POST", body: result.undo });
        void qc.invalidateQueries({ queryKey: queryKeys.categories(budgetId) });
      }
      for (const id of result.transactionIds) {
        await api(`/api/budgets/${budgetId}/transactions/${id}`, { method: "DELETE" });
      }
      if (result.previousAssignments.length > 0 && proposal.kind === "assignments") {
        const fresh = await qc.fetchQuery(budgetMonthQuery(budgetId, proposal.month));
        await api(`/api/budgets/${budgetId}/months/${proposal.month}/assignments`, {
          method: "PUT",
          body: {
            changes: result.previousAssignments.map((row) => ({
              ...row,
              version: fresh.categories[row.categoryId]?.version ?? null,
            })),
          },
        });
      }
      onStatus("undone");
      toast.success(t("assistant.proposal.undoneToast"));
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    } finally {
      void invalidateLedger(qc, budgetId);
    }
  }

  async function onApply() {
    onStatus("applying");
    try {
      const result = await apply.mutateAsync(proposal);
      onStatus("applied");
      toast.success(t("assistant.proposal.appliedToast"), {
        action: { label: t("transactions.undo"), onClick: () => void undo(result) },
      });
    } catch (err) {
      onStatus("pending");
      toast.error(errorMessage(err, t("common.error")));
    }
  }

  const done = status === "applied" || status === "dismissed" || status === "undone";
  return (
    <div
      className={cn(
        "rounded-xl border bg-card p-3 shadow-xs",
        done && "opacity-70",
        status === "pending" && "border-primary/40",
      )}
    >
      <div className="mb-2 flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            {proposal.kind === "transactions"
              ? t("assistant.proposal.transactions")
              : proposal.kind === "budget"
                ? t("assistant.proposal.budget")
                : t("assistant.proposal.assignments", { month: proposal.month })}
          </div>
          {proposal.summary && <div className="text-sm font-medium">{proposal.summary}</div>}
        </div>
        {done && (
          <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
            {status === "applied" ? (
              <Check className="size-3.5" aria-hidden="true" />
            ) : status === "undone" ? (
              <RotateCcw className="size-3.5" aria-hidden="true" />
            ) : (
              <X className="size-3.5" aria-hidden="true" />
            )}
            {t(`assistant.proposal.${status}`)}
          </span>
        )}
      </div>
      {proposal.kind === "budget" ? (
        <BudgetPlanList budgetId={budgetId} plan={proposal} groups={groups} />
      ) : (
        <ul className="divide-y text-sm">
          {proposal.kind === "transactions"
            ? proposal.transactions.map((tx, index) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: proposals never change
                <li key={index} className="flex items-baseline gap-3 py-1.5">
                  <span className="w-14 shrink-0 text-xs text-muted-foreground tabular-nums">
                    {tx.date === today ? t("assistant.proposal.today") : tx.date.slice(5)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">
                      {tx.transferAccountId
                        ? t("assistant.proposal.transfer", {
                            account: accountName(tx.transferAccountId),
                          })
                        : (tx.payeeName ?? "—")}
                    </span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {accountName(tx.accountId)}
                      {" · "}
                      {tx.subtransactions && tx.subtransactions.length > 0
                        ? `${t("assistant.proposal.split")}: ${tx.subtransactions
                            .map((s) => categoryName(s.categoryId))
                            .join(", ")}`
                        : tx.categoryId
                          ? categoryName(tx.categoryId)
                          : ""}
                      {tx.memo ? ` · ${tx.memo}` : ""}
                    </span>
                  </span>
                  <Money budgetId={budgetId} value={tx.amount} className="shrink-0" />
                </li>
              ))
            : proposal.changes.map((change) => {
                const before = budgetMonth?.categories[change.categoryId]?.assigned;
                return (
                  <li key={change.categoryId} className="flex items-baseline gap-3 py-1.5">
                    <span className="min-w-0 flex-1 truncate">
                      {categoryName(change.categoryId)}
                    </span>
                    {before !== undefined && status === "pending" && before !== change.assigned && (
                      <>
                        <Money
                          budgetId={budgetId}
                          value={before}
                          colored={false}
                          className="text-muted-foreground line-through"
                        />
                        <span aria-hidden="true">→</span>
                      </>
                    )}
                    <Money budgetId={budgetId} value={change.assigned} colored={false} />
                  </li>
                );
              })}
        </ul>
      )}
      {canEdit && (status === "pending" || status === "applying") && (
        <div className="mt-3 flex gap-2">
          <Button size="sm" disabled={status === "applying"} onClick={() => void onApply()}>
            {status === "applying" ? <Loader2 className="animate-spin" /> : <Check />}
            {t("assistant.proposal.apply")}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={status === "applying"}
            onClick={() => onStatus("dismissed")}
          >
            {t("assistant.proposal.dismiss")}
          </Button>
        </div>
      )}
    </div>
  );
}

/** The changes of a budget plan, grouped like the budget screen: structure, then months. */
function BudgetPlanList({
  budgetId,
  plan,
  groups,
}: {
  budgetId: string;
  plan: AssistantBudgetPlan;
  groups: CategoryGroupDto[];
}) {
  const { t } = useTranslation();
  const format = useMoney(budgetId);
  const unknown = t("assistant.proposal.unknown");
  const categories = groups.flatMap((g) => g.categories);
  const groupName = (id?: string, ref?: string) =>
    ref
      ? (plan.newGroups.find((g) => g.ref === ref)?.name ?? unknown)
      : (groups.find((g) => g.id === id)?.name ?? unknown);
  const categoryName = (id?: string, ref?: string) =>
    ref
      ? (plan.newCategories.find((c) => c.ref === ref)?.name ?? unknown)
      : (categories.find((c) => c.id === id)?.name ?? unknown);
  const goal = (value: number | null | undefined) =>
    value ? t("assistant.proposal.goal", { amount: format(value) }) : null;
  const datedGoal = (target: number | null | undefined, month: string | null | undefined) =>
    target && month
      ? t("assistant.proposal.goalBy", { amount: format(target), month: formatMonthLabel(month) })
      : null;

  const structure: { key: string; label: string; detail?: string | null }[] = [
    ...plan.newGroups.map((g) => ({
      key: `g-${g.ref}`,
      label: t("assistant.proposal.newGroup", { name: g.name }),
    })),
    ...plan.newCategories.map((c) => ({
      key: `c-${c.ref}`,
      label: t("assistant.proposal.newCategory", { name: c.name }),
      detail: [
        groupName(c.groupId, c.groupRef),
        goal(c.monthlyGoal),
        datedGoal(c.goalTarget, c.goalMonth),
      ]
        .filter(Boolean)
        .join(" · "),
    })),
    ...plan.groupChanges.map((g) => {
      const current = groups.find((group) => group.id === g.groupId);
      return {
        key: `gc-${g.groupId}`,
        label: current?.name ?? unknown,
        detail: [
          g.name && g.name !== current?.name && t("assistant.proposal.rename", { name: g.name }),
          g.hidden !== undefined &&
            t(g.hidden ? "assistant.proposal.hide" : "assistant.proposal.show"),
        ]
          .filter(Boolean)
          .join(" · "),
      };
    }),
    ...plan.categoryChanges.map((c) => {
      const current = categories.find((category) => category.id === c.categoryId);
      return {
        key: `cc-${c.categoryId}`,
        label: current?.name ?? unknown,
        detail: [
          c.name && c.name !== current?.name && t("assistant.proposal.rename", { name: c.name }),
          (c.groupId || c.groupRef) &&
            t("assistant.proposal.move", { group: groupName(c.groupId, c.groupRef) }),
          c.hidden !== undefined &&
            t(c.hidden ? "assistant.proposal.hide" : "assistant.proposal.show"),
          c.monthlyGoal === null || (c.goalTarget === null && !c.monthlyGoal)
            ? t("assistant.proposal.noGoal")
            : c.monthlyGoal !== undefined && goal(c.monthlyGoal),
          datedGoal(c.goalTarget, c.goalMonth),
          c.archive &&
            t("assistant.proposal.archive", {
              amount: format(c.archive.leftover),
              target: c.archive.moveTo
                ? categoryName(c.archive.moveTo)
                : t("assistant.proposal.readyToAssign"),
            }),
          c.restore && t("assistant.proposal.restore"),
        ]
          .filter(Boolean)
          .join(" · "),
      };
    }),
  ];
  const months = [...new Set(plan.assignments.map((row) => row.month))].sort();

  return (
    <div className="grid gap-2 text-sm">
      {structure.length > 0 && (
        <ul className="divide-y">
          {structure.map((row) => (
            <li key={row.key} className="py-1.5">
              <span className="block truncate">{row.label}</span>
              {row.detail && (
                <span className="block truncate text-xs text-muted-foreground">{row.detail}</span>
              )}
            </li>
          ))}
        </ul>
      )}
      {months.map((month) => (
        <div key={month}>
          <div className="text-xs font-medium text-muted-foreground">
            {t("assistant.proposal.assignedIn", { month })}
          </div>
          <ul className="divide-y">
            {plan.assignments
              .filter((row) => row.month === month)
              .map((row) => (
                <li
                  key={`${row.categoryId ?? row.categoryRef}`}
                  className="flex items-baseline gap-3 py-1.5"
                >
                  <span className="min-w-0 flex-1 truncate">
                    {categoryName(row.categoryId, row.categoryRef)}
                  </span>
                  {row.before !== row.assigned && (
                    <>
                      <Money
                        budgetId={budgetId}
                        value={row.before}
                        colored={false}
                        className="text-muted-foreground line-through"
                      />
                      <span aria-hidden="true">→</span>
                    </>
                  )}
                  <Money budgetId={budgetId} value={row.assigned} colored={false} />
                </li>
              ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

function PhotoLabel({ icon: Icon, text }: { icon: LucideIcon; text: string }) {
  return (
    <span className="mb-1 flex items-center gap-1.5 text-xs opacity-85">
      <Icon className="size-3.5" aria-hidden="true" />
      {text}
    </span>
  );
}

function Unavailable({ budgetId, configured }: { budgetId: string; configured: boolean }) {
  const { t } = useTranslation();
  const { data: me } = useSuspenseQuery(meQuery);
  return (
    <EmptyState
      icon={Sparkles}
      title={t("assistant.unavailableTitle")}
      description={configured ? t("assistant.budgetDisabled") : t("assistant.notConfigured")}
      action={
        configured ? (
          <Button asChild variant="outline">
            <Link
              to="/budgets/$budgetId/settings/$section"
              params={{ budgetId, section: "general" }}
            >
              {t("assistant.openSettings")}
            </Link>
          </Button>
        ) : me?.isInstanceAdmin ? (
          <Button asChild variant="outline">
            <Link to="/admin">{t("assistant.openAdmin")}</Link>
          </Button>
        ) : undefined
      }
    />
  );
}

export function AssistantPage({ budgetId }: { budgetId: string }) {
  const { t } = useTranslation();
  const quickAdd = useQuickAdd();
  const { data: budget } = useSuspenseQuery(budgetQuery(budgetId));
  const { data: status } = useSuspenseQuery(assistantStatusQuery(budgetId));
  const { canEdit } = budgetPermissions(budget.role);
  const [items, setItems] = useState<ChatItem[]>(() => loadItems(budgetId));
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState<{ tool: string | null } | null>(null);
  const abort = useRef<AbortController | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [photo, setPhoto] = useState<PreparedImage | null>(null);
  const [preparing, setPreparing] = useState(false);

  useEffect(() => {
    sessionStorage.setItem(storageKey(budgetId), JSON.stringify(items));
  }, [budgetId, items]);
  useEffect(() => {
    if (items.length > 0 || busy) endRef.current?.scrollIntoView({ block: "end" });
  }, [items, busy]);
  useEffect(() => () => abort.current?.abort(), []);

  if (!status.configured || !status.budgetEnabled) {
    return (
      <>
        <PageHeader title={t("assistant.title")} />
        <Unavailable budgetId={budgetId} configured={status.configured} />
      </>
    );
  }

  const add = (item: ChatItem) => setItems((current) => [...current, item]);

  async function onPhoto(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setPreparing(true);
    try {
      setPhoto(await prepareImage(file));
      inputRef.current?.focus();
    } catch {
      toast.error(t("assistant.photoError"));
    } finally {
      setPreparing(false);
    }
  }

  async function ask(question: string, image: PreparedImage | null = null) {
    const text = question.trim() || (image ? t("assistant.photoDefault") : "");
    if (!text || busy) return;
    const questionId = newId();
    const next: ChatItem[] = [
      ...items,
      { id: questionId, kind: "user", text, ...(image ? { photo: true } : {}) },
    ];
    setItems(next);
    setDraft("");
    setPhoto(null);
    setBusy({ tool: null });
    const controller = new AbortController();
    abort.current = controller;
    try {
      const events = streamChat(
        budgetId,
        {
          messages: history(next),
          month: currentMonth(),
          ...(image ? { image: { mediaType: image.mediaType, data: image.data } } : {}),
        },
        controller.signal,
      );
      for await (const event of events) {
        if (event.type === "tool") setBusy({ tool: event.name });
        else if (event.type === "receipt") {
          const label = [event.merchant, event.total].filter(Boolean).join(" · ");
          setItems((current) =>
            current.map((item) =>
              item.id === questionId && item.kind === "user"
                ? { ...item, receipt: event.text, receiptLabel: label }
                : item,
            ),
          );
        } else if (event.type === "text") add({ id: newId(), kind: "assistant", text: event.text });
        else if (event.type === "proposal") {
          add({ id: event.id, kind: "proposal", proposal: event.proposal, status: "pending" });
        } else if (event.type === "error") add({ id: newId(), kind: "error", text: event.message });
      }
    } catch (err) {
      if (!controller.signal.aborted) {
        add({ id: newId(), kind: "error", text: errorMessage(err, t("common.error")) });
      }
    } finally {
      abort.current = null;
      setBusy(null);
      inputRef.current?.focus();
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    void ask(draft, photo);
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void ask(draft, photo);
    }
  }
  const canSendPhotos = status.photos && canEdit;

  const setStatus = (id: string, next: ProposalStatus) =>
    setItems((current) =>
      current.map((item) =>
        item.id === id && item.kind === "proposal" ? { ...item, status: next } : item,
      ),
    );
  const suggestions = (["status", "overspent", "spending", "expense"] as const).filter(
    (key) => canEdit || key !== "expense",
  );

  return (
    <>
      <PageHeader
        title={t("assistant.title")}
        description={t("assistant.subtitle")}
        actions={
          canEdit || items.length > 0 ? (
            <div className="flex gap-2">
              {canEdit && quickAdd.available && (
                // The + button may open the assistant by default; typing by hand is one tap away.
                <Button variant="outline" size="sm" onClick={() => quickAdd.open()}>
                  <PencilLine /> {t("transactions.addManually")}
                </Button>
              )}
              {items.length > 0 && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={Boolean(busy)}
                  onClick={() => setItems([])}
                >
                  <RotateCcw /> {t("assistant.clear")}
                </Button>
              )}
            </div>
          ) : undefined
        }
      />
      <div className="mx-auto grid max-w-3xl gap-3">
        {!canEdit && (
          <p className="rounded-lg bg-muted px-3 py-2 text-sm text-muted-foreground">
            {t("assistant.readOnly")}
          </p>
        )}
        {items.length === 0 && (
          <div className="grid gap-2 py-6">
            <Sparkles className="mx-auto size-8 text-primary" aria-hidden="true" />
            <div className="flex flex-wrap justify-center gap-2">
              {suggestions.map((key) => (
                <Button
                  key={key}
                  variant="outline"
                  size="sm"
                  className="h-auto rounded-full py-1.5 whitespace-normal"
                  onClick={() => void ask(t(`assistant.suggestions.${key}`))}
                >
                  {t(`assistant.suggestions.${key}`)}
                </Button>
              ))}
            </div>
          </div>
        )}
        <ol className="grid gap-3" aria-live="polite">
          {items.map((item) => (
            <li
              key={item.id}
              className={cn("flex", item.kind === "user" ? "justify-end" : "justify-start")}
            >
              {item.kind === "proposal" ? (
                <div className="w-full sm:w-[90%]">
                  <ProposalCard
                    budgetId={budgetId}
                    item={item}
                    canEdit={canEdit}
                    onStatus={(next) => setStatus(item.id, next)}
                  />
                </div>
              ) : (
                <div
                  className={cn(
                    "max-w-[90%] rounded-2xl px-3.5 py-2 text-[15px] whitespace-pre-wrap md:text-sm",
                    item.kind === "user" && "bg-primary text-primary-foreground",
                    item.kind === "assistant" && "bg-muted",
                    item.kind === "error" &&
                      "border border-destructive/40 bg-destructive/5 text-destructive",
                  )}
                >
                  {item.kind === "user" && <span className="sr-only">{t("assistant.you")}: </span>}
                  {item.kind === "user" && item.photo && (
                    <PhotoLabel
                      icon={item.receipt ? Receipt : Camera}
                      text={
                        item.receipt
                          ? t("assistant.receiptRead", { label: item.receiptLabel || "—" })
                          : t("assistant.photoSent")
                      }
                    />
                  )}
                  {item.text}
                </div>
              )}
            </li>
          ))}
          {busy && (
            <li className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" aria-hidden="true" />
              {busy.tool
                ? t(`assistant.tools.${busy.tool}`, { defaultValue: t("assistant.thinking") })
                : t("assistant.thinking")}
            </li>
          )}
        </ol>
        <div ref={endRef} />
        <form
          onSubmit={onSubmit}
          className="sticky bottom-[calc(4.25rem+env(safe-area-inset-bottom))] z-10 mt-2 grid gap-1.5 bg-background pt-2 md:bottom-4"
        >
          {photo && (
            <div className="flex items-center gap-2 px-1">
              <img
                src={photo.preview}
                alt={t("assistant.photoPreview")}
                className="size-14 rounded-lg border object-cover"
              />
              <span className="flex-1 text-xs text-muted-foreground">
                {t("assistant.photoReady")}
              </span>
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                aria-label={t("assistant.photoRemove")}
                onClick={() => setPhoto(null)}
              >
                <X />
              </Button>
            </div>
          )}
          <div className="flex items-end gap-2 rounded-2xl border bg-card p-2 shadow-sm focus-within:ring-[3px] focus-within:ring-ring/50">
            {canSendPhotos && (
              <>
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => void onPhoto(e)}
                  data-testid="assistant-photo-input"
                />
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  aria-label={t("assistant.photoAdd")}
                  disabled={Boolean(busy) || preparing}
                  onClick={() => fileRef.current?.click()}
                >
                  {preparing ? <Loader2 className="animate-spin" /> : <Camera />}
                </Button>
              </>
            )}
            <textarea
              ref={inputRef}
              rows={1}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={onKeyDown}
              placeholder={t("assistant.placeholder")}
              aria-label={t("assistant.title")}
              maxLength={8000}
              className="max-h-40 min-h-9 flex-1 resize-none bg-transparent px-2 py-1.5 text-base outline-none field-sizing-content md:text-sm"
            />
            {busy ? (
              <Button
                type="button"
                size="icon"
                variant="secondary"
                aria-label={t("assistant.stop")}
                onClick={() => abort.current?.abort()}
              >
                <Square />
              </Button>
            ) : (
              <Button
                type="submit"
                size="icon"
                aria-label={t("assistant.send")}
                disabled={!draft.trim() && !photo}
              >
                <ArrowUp />
              </Button>
            )}
          </div>
          <p className="px-2 text-xs text-muted-foreground">
            {t("assistant.privacy", {
              provider: status.provider ? t(`assistant.providerNames.${status.provider}`) : "",
              model: status.model ?? "",
            })}
            {canSendPhotos &&
              ` ${t("assistant.privacyPhotos", { model: status.photoModel ?? "" })}`}
          </p>
        </form>
      </div>
    </>
  );
}
