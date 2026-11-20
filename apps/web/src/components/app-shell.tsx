import type { UserDto } from "@envelopr/shared";
import { Link, useParams } from "@tanstack/react-router";
import {
  ArrowLeftRight,
  ChartPie,
  Landmark,
  LayoutGrid,
  type LucideIcon,
  Menu,
  Plus,
  Settings2,
  Wallet,
} from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { BudgetSwitcher } from "./budget-switcher";
import { Logo } from "./logo";
import { UserMenu } from "./user-menu";

interface NavItem {
  label: string;
  icon: LucideIcon;
  /** Present for implemented sections. */
  to?: "/budgets/$budgetId" | "/budgets/$budgetId/settings";
}

function useBudgetNav(): NavItem[] {
  const { t } = useTranslation();
  return [
    { label: t("nav.budget"), icon: Wallet, to: "/budgets/$budgetId" },
    { label: t("nav.transactions"), icon: ArrowLeftRight },
    { label: t("nav.accounts"), icon: Landmark },
    { label: t("nav.reports"), icon: ChartPie },
    { label: t("nav.budgetSettings"), icon: Settings2, to: "/budgets/$budgetId/settings" },
  ];
}

function SidebarLink({ item, budgetId }: { item: NavItem; budgetId: string }) {
  const { t } = useTranslation();
  const base = "flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors";
  if (!item.to) {
    return (
      <span className={cn(base, "cursor-not-allowed text-muted-foreground/60")} aria-disabled>
        <item.icon className="size-4" aria-hidden="true" />
        <span className="flex-1">{item.label}</span>
        <Badge variant="outline" className="text-[10px] font-normal">
          {t("common.comingSoon")}
        </Badge>
      </span>
    );
  }
  return (
    <Link
      to={item.to}
      params={{ budgetId }}
      activeOptions={{ exact: true }}
      className={cn(base, "text-muted-foreground hover:bg-accent hover:text-foreground")}
      activeProps={{ className: "bg-accent text-foreground" }}
    >
      <item.icon className="size-4" aria-hidden="true" />
      {item.label}
    </Link>
  );
}

function MobileNav({ budgetId }: { budgetId?: string }) {
  const { t } = useTranslation();
  const soon = () => toast(t("common.comingSoon"));
  const item = "flex flex-1 flex-col items-center gap-0.5 py-2 text-[11px] text-muted-foreground";
  return (
    <nav
      className="fixed inset-x-0 bottom-0 z-40 flex items-end border-t bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden"
      aria-label="Nawigacja"
    >
      {budgetId ? (
        <Link
          to="/budgets/$budgetId"
          params={{ budgetId }}
          activeOptions={{ exact: true }}
          className={item}
          activeProps={{ className: "text-primary" }}
        >
          <Wallet className="size-5" />
          {t("nav.budget")}
        </Link>
      ) : (
        <Link to="/budgets" className={item} activeProps={{ className: "text-primary" }}>
          <LayoutGrid className="size-5" />
          {t("nav.budgets")}
        </Link>
      )}
      <button type="button" className={item} onClick={soon}>
        <ArrowLeftRight className="size-5" />
        {t("nav.transactions")}
      </button>
      <div className="flex flex-1 justify-center">
        <button
          type="button"
          onClick={soon}
          className="-mt-5 flex size-14 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg active:scale-95"
          aria-label="Dodaj transakcję"
        >
          <Plus className="size-7" />
        </button>
      </div>
      <button type="button" className={item} onClick={soon}>
        <Landmark className="size-5" />
        {t("nav.accounts")}
      </button>
      {budgetId ? (
        <Link
          to="/budgets/$budgetId/settings"
          params={{ budgetId }}
          className={item}
          activeProps={{ className: "text-primary" }}
        >
          <Menu className="size-5" />
          {t("nav.more")}
        </Link>
      ) : (
        <Link to="/settings" className={item} activeProps={{ className: "text-primary" }}>
          <Menu className="size-5" />
          {t("nav.more")}
        </Link>
      )}
    </nav>
  );
}

export function AppShell({ me, children }: { me: UserDto; children: ReactNode }) {
  const { budgetId } = useParams({ strict: false }) as { budgetId?: string };
  const nav = useBudgetNav();

  return (
    <div className="min-h-dvh md:grid md:grid-cols-[16rem_1fr]">
      {/* Desktop sidebar */}
      <aside className="sticky top-0 hidden h-dvh flex-col gap-4 border-r bg-sidebar p-3 md:flex">
        <Link to="/budgets" className="px-2 py-1">
          <Logo />
        </Link>
        <BudgetSwitcher currentBudgetId={budgetId} className="w-full" />
        {budgetId && (
          <nav className="grid gap-1" aria-label="Budżet">
            {nav.map((item) => (
              <SidebarLink key={item.label} item={item} budgetId={budgetId} />
            ))}
          </nav>
        )}
        <div className="mt-auto flex items-center justify-between gap-2 border-t pt-3">
          <div className="min-w-0 px-1">
            <div className="truncate text-sm font-medium">{me.name}</div>
            <div className="truncate text-xs text-muted-foreground">{me.email}</div>
          </div>
          <UserMenu me={me} />
        </div>
      </aside>

      {/* Mobile top bar */}
      <header className="sticky top-0 z-30 flex items-center justify-between gap-2 border-b bg-background/95 px-3 py-2 backdrop-blur md:hidden">
        <div className="flex min-w-0 items-center gap-1">
          <Link to="/budgets" aria-label="Envelopr">
            <Logo withText={false} />
          </Link>
          <BudgetSwitcher currentBudgetId={budgetId} className="max-w-[60vw]" />
        </div>
        <UserMenu me={me} />
      </header>

      <main className="mx-auto w-full max-w-5xl px-4 pt-6 pb-28 md:px-8 md:pb-10">{children}</main>
      <MobileNav budgetId={budgetId} />
    </div>
  );
}
