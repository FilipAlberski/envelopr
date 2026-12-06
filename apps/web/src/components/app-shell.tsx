import { budgetPermissions, type UserDto } from "@envelopr/shared";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import {
  ArrowLeftRight,
  ChartPie,
  HandCoins,
  Landmark,
  LayoutGrid,
  type LucideIcon,
  Menu,
  PencilLine,
  Plus,
  Settings2,
  Sparkles,
  Wallet,
} from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { usePlusAction } from "@/lib/plus-action";
import { accountsQuery, assistantStatusQuery, budgetQuery } from "@/lib/queries";
import { cn } from "@/lib/utils";
import { AccountDialog } from "./account-dialog";
import { BudgetSwitcher } from "./budget-switcher";
import { Logo } from "./logo";
import { MobileBarProvider, MobileBarSlots } from "./mobile-bar";
import { Money } from "./money";
import { PendingSync } from "./pending-sync";
import { QuickAddProvider, useQuickAdd } from "./quick-add";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu";
import { UserMenu } from "./user-menu";

type BudgetPath =
  | "/budgets/$budgetId"
  | "/budgets/$budgetId/assign"
  | "/budgets/$budgetId/transactions"
  | "/budgets/$budgetId/accounts"
  | "/budgets/$budgetId/settings"
  | "/budgets/$budgetId/more"
  | "/budgets/$budgetId/reports"
  | "/budgets/$budgetId/assistant";

interface NavItem {
  label: string;
  icon: LucideIcon;
  to: BudgetPath;
  exact?: boolean;
}

function useBudgetNav(budgetId: string | undefined): NavItem[] {
  const { t } = useTranslation();
  // Shown once the admin connected a provider; the page explains a budget that is off.
  const { data: assistant } = useQuery({
    ...assistantStatusQuery(budgetId ?? ""),
    enabled: !!budgetId,
  });
  return [
    { label: t("nav.budget"), icon: Wallet, to: "/budgets/$budgetId", exact: true },
    { label: t("nav.assign"), icon: HandCoins, to: "/budgets/$budgetId/assign" },
    { label: t("nav.transactions"), icon: ArrowLeftRight, to: "/budgets/$budgetId/transactions" },
    { label: t("nav.accounts"), icon: Landmark, to: "/budgets/$budgetId/accounts", exact: true },
    { label: t("nav.reports"), icon: ChartPie, to: "/budgets/$budgetId/reports" },
    ...(assistant?.configured
      ? [{ label: t("nav.assistant"), icon: Sparkles, to: "/budgets/$budgetId/assistant" } as const]
      : []),
    { label: t("nav.budgetSettings"), icon: Settings2, to: "/budgets/$budgetId/settings" },
  ];
}

const linkBase =
  "flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors";

function SidebarLink({ item, budgetId }: { item: NavItem; budgetId: string }) {
  return (
    <Link
      to={item.to}
      params={{ budgetId }}
      activeOptions={{ exact: item.exact ?? false }}
      className={cn(linkBase, "text-muted-foreground hover:bg-accent hover:text-foreground")}
      activeProps={{ className: "bg-sidebar-accent font-semibold text-sidebar-accent-foreground" }}
    >
      <item.icon className="size-4" aria-hidden="true" />
      {item.label}
    </Link>
  );
}

function SidebarAccounts({ budgetId, canEdit }: { budgetId: string; canEdit: boolean }) {
  const { t } = useTranslation();
  const { data: accounts = [] } = useQuery(accountsQuery(budgetId));
  const [adding, setAdding] = useState(false);
  const open = accounts.filter((a) => !a.closed);
  const groups = [
    { label: t("accounts.onBudget"), items: open.filter((a) => a.onBudget) },
    { label: t("accounts.tracking"), items: open.filter((a) => !a.onBudget) },
  ].filter((g) => g.items.length > 0);

  return (
    <div className="grid min-h-0 gap-3 overflow-y-auto">
      {groups.map((group) => (
        <div key={group.label} className="grid gap-0.5">
          <div className="flex items-baseline justify-between px-3 text-xs font-medium text-muted-foreground">
            <span>{group.label}</span>
            <Money
              budgetId={budgetId}
              value={group.items.reduce((s, a) => s + a.balance, 0)}
              colored={false}
            />
          </div>
          {group.items.map((account) => (
            <Link
              key={account.id}
              to="/budgets/$budgetId/accounts/$accountId"
              params={{ budgetId, accountId: account.id }}
              className="flex items-center gap-2 rounded-md px-3 py-1.5 text-sm text-muted-foreground hover:bg-accent hover:text-foreground"
              activeProps={{ className: "bg-accent text-foreground" }}
            >
              <span className="flex-1 truncate">{account.name}</span>
              <Money
                budgetId={budgetId}
                value={account.balance}
                className={cn("text-xs", account.balance < 0 && "text-destructive")}
                colored={false}
              />
            </Link>
          ))}
        </div>
      ))}
      {canEdit && (
        <button
          type="button"
          onClick={() => setAdding(true)}
          className="flex items-center gap-2 rounded-md px-3 py-1.5 text-sm text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          <Plus className="size-4" /> {t("accounts.add")}
        </button>
      )}
      <AccountDialog budgetId={budgetId} open={adding} onOpenChange={setAdding} />
    </div>
  );
}

const LONG_PRESS_MS = 450;

/**
 * The phone's + with the assistant on: a tap does what Settings say (AI by
 * default), a long press offers both ways to add a transaction.
 */
function PlusButton({
  className,
  onManual,
  onAi,
}: {
  className: string;
  onManual: () => void;
  onAi: () => void;
}) {
  const { t } = useTranslation();
  const action = usePlusAction();
  const [menu, setMenu] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const longPressed = useRef(false);

  return (
    <DropdownMenu open={menu} onOpenChange={setMenu}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className={cn(className, "touch-manipulation select-none [-webkit-touch-callout:none]")}
          aria-label={t(action === "ai" ? "transactions.addWithAi" : "transactions.addManually")}
          // Radix opens the menu on pointer down; we open it only on a long press.
          onPointerDown={(event) => {
            event.preventDefault();
            longPressed.current = false;
            clearTimeout(timer.current);
            timer.current = setTimeout(() => {
              longPressed.current = true;
              setMenu(true);
            }, LONG_PRESS_MS);
          }}
          onPointerUp={() => clearTimeout(timer.current)}
          onPointerLeave={() => clearTimeout(timer.current)}
          onContextMenu={(event) => event.preventDefault()}
          onKeyDown={(event) => {
            if (event.key === "ArrowUp" || event.key === "ArrowDown") {
              event.preventDefault();
              setMenu(true);
            }
          }}
          onClick={() => {
            if (longPressed.current) return;
            if (action === "ai") onAi();
            else onManual();
          }}
        >
          {action === "ai" ? (
            <span className="relative">
              <Plus className="size-6" />
              <Sparkles className="absolute -top-1.5 -right-2 size-3" aria-hidden="true" />
            </span>
          ) : (
            <Plus className="size-6" />
          )}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="center" sideOffset={8} className="w-56">
        <DropdownMenuItem className="gap-3 py-3 text-base" onSelect={onAi}>
          <Sparkles className="size-5 text-primary" />
          {t("transactions.addWithAi")}
        </DropdownMenuItem>
        <DropdownMenuItem className="gap-3 py-3 text-base" onSelect={onManual}>
          <PencilLine className="size-5" />
          {t("transactions.addManually")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function MobileNav({ budgetId }: { budgetId?: string }) {
  const { t } = useTranslation();
  const quickAdd = useQuickAdd();
  const navigate = useNavigate();
  const { data: accounts } = useQuery({ ...accountsQuery(budgetId ?? ""), enabled: !!budgetId });
  const { data: assistant } = useQuery({
    ...assistantStatusQuery(budgetId ?? ""),
    enabled: !!budgetId,
  });
  const item = "flex flex-1 flex-col items-center gap-0.5 py-1.5 text-[10px] text-muted-foreground";
  const active = { className: "text-primary" };
  const fab =
    "-mt-4 flex size-12 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg active:scale-95";

  if (!budgetId) {
    return (
      <nav
        className="fixed inset-x-0 bottom-0 z-40 flex border-t bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden"
        aria-label="Nawigacja"
      >
        <Link to="/budgets" className={item} activeProps={active}>
          <LayoutGrid className="size-5" />
          {t("nav.budgets")}
        </Link>
        <Link to="/settings" className={item} activeProps={active}>
          <Menu className="size-5" />
          {t("nav.more")}
        </Link>
      </nav>
    );
  }

  const add = () => {
    if (accounts && accounts.length === 0) {
      void navigate({ to: "/budgets/$budgetId/accounts", params: { budgetId } });
    } else {
      quickAdd.open();
    }
  };

  return (
    <nav
      className="fixed inset-x-0 bottom-0 z-40 flex items-end border-t bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden"
      aria-label="Nawigacja"
    >
      <Link
        to="/budgets/$budgetId"
        params={{ budgetId }}
        activeOptions={{ exact: true }}
        className={item}
        activeProps={active}
      >
        <Wallet className="size-5" />
        {t("nav.budget")}
      </Link>
      <Link
        to="/budgets/$budgetId/transactions"
        params={{ budgetId }}
        className={item}
        activeProps={active}
      >
        <ArrowLeftRight className="size-5" />
        {t("nav.transactions")}
      </Link>
      <div className="flex flex-1 justify-center">
        {quickAdd.available &&
          (assistant?.configured && assistant.budgetEnabled && accounts?.length !== 0 ? (
            <PlusButton
              className={fab}
              onManual={add}
              onAi={() =>
                void navigate({ to: "/budgets/$budgetId/assistant", params: { budgetId } })
              }
            />
          ) : (
            <button type="button" onClick={add} className={fab} aria-label={t("transactions.add")}>
              <Plus className="size-6" />
            </button>
          ))}
      </div>
      <Link
        to="/budgets/$budgetId/accounts"
        params={{ budgetId }}
        className={item}
        activeProps={active}
      >
        <Landmark className="size-5" />
        {t("nav.accounts")}
      </Link>
      <Link
        to="/budgets/$budgetId/more"
        params={{ budgetId }}
        className={item}
        activeProps={active}
      >
        <Menu className="size-5" />
        {t("nav.more")}
      </Link>
    </nav>
  );
}

export function AppShell({ me, children }: { me: UserDto; children: ReactNode }) {
  const { budgetId } = useParams({ strict: false }) as { budgetId?: string };
  const nav = useBudgetNav(budgetId);
  const { data: budget } = useQuery({ ...budgetQuery(budgetId ?? ""), enabled: !!budgetId });
  const { canEdit } = budgetPermissions(budget?.role);

  return (
    <QuickAddProvider budgetId={budget ? budgetId : undefined} canEdit={canEdit}>
      <MobileBarProvider>
        <div className="min-h-dvh md:grid md:grid-cols-[16rem_minmax(0,1fr)]">
          {/* Desktop sidebar */}
          <aside className="sticky top-0 hidden h-dvh flex-col gap-5 border-r border-sidebar-border bg-sidebar p-4 md:flex">
            <Link to="/budgets" className="px-2 py-1">
              <Logo />
            </Link>
            <BudgetSwitcher currentBudgetId={budgetId} className="w-full" />
            {budgetId && (
              <>
                <nav className="grid gap-1" aria-label="Budżet">
                  {nav.map((item) => (
                    <SidebarLink key={item.label} item={item} budgetId={budgetId} />
                  ))}
                </nav>
                {budget && <SidebarAccounts budgetId={budgetId} canEdit={canEdit} />}
              </>
            )}
            <div className="mt-auto flex items-center justify-between gap-2 border-t pt-3">
              <div className="min-w-0 px-1">
                <div className="truncate text-sm font-medium">{me.name}</div>
                <div className="truncate text-xs text-muted-foreground">{me.email}</div>
              </div>
              <UserMenu me={me} />
            </div>
          </aside>

          {/* Mobile top bar: pages put their title and actions here (see MobileBar). */}
          <header className="sticky top-0 z-30 flex h-12 items-center gap-1 border-b bg-background/95 px-2 backdrop-blur md:hidden">
            <MobileBarSlots
              fallback={
                <>
                  <Link to="/budgets" aria-label="Envelopr" className="px-1">
                    <Logo withText={false} />
                  </Link>
                  <BudgetSwitcher currentBudgetId={budgetId} className="max-w-[60vw]" />
                </>
              }
              trailing={budgetId ? undefined : <UserMenu me={me} />}
            />
          </header>

          <main className="mx-auto w-full max-w-6xl min-w-0 px-3 pt-3 pb-24 sm:px-4 md:px-8 md:pt-7 md:pb-10">
            <PendingSync me={me} />
            {children}
          </main>
          <MobileNav budgetId={budgetId} />
        </div>
      </MobileBarProvider>
    </QuickAddProvider>
  );
}
