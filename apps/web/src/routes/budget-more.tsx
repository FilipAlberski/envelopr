import type { UserDto } from "@envelopr/shared";
import { budgetPermissions } from "@envelopr/shared";
import { useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { Link, type LinkProps } from "@tanstack/react-router";
import {
  Archive,
  ArrowLeftRight,
  ChartPie,
  ChevronRight,
  History,
  LayoutGrid,
  LogOut,
  type LucideIcon,
  RefreshCw,
  Repeat,
  Settings2,
  Shield,
  Sparkles,
  UserCog,
  Users,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { MobileBar } from "@/components/mobile-bar";
import { useLogout } from "@/components/user-menu";
import { currentLocale } from "@/i18n";
import { buildTime, checkForUpdate } from "@/lib/app-update";
import { assistantStatusQuery, budgetQuery, meQuery } from "@/lib/queries";
import { cn } from "@/lib/utils";

const row =
  "flex w-full items-center gap-3 px-4 py-3 text-left text-[15px] transition-colors active:bg-accent hover:bg-accent/60";

function Item({
  icon: Icon,
  label,
  hint,
  link,
}: {
  icon: LucideIcon;
  label: string;
  hint?: ReactNode;
  link: LinkProps;
}) {
  return (
    <li>
      <Link {...link} className={row}>
        <Icon className="size-5 text-muted-foreground" aria-hidden="true" />
        <span className="min-w-0 flex-1">
          <span className="block truncate">{label}</span>
          {hint && <span className="block truncate text-xs text-muted-foreground">{hint}</span>}
        </span>
        <ChevronRight className="size-4 text-muted-foreground" aria-hidden="true" />
      </Link>
    </li>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mb-5">
      <h2 className="mb-1.5 px-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
        {title}
      </h2>
      <ul className="flat-mobile divide-y overflow-hidden rounded-xl border bg-card">{children}</ul>
    </section>
  );
}

/** Checks for a newer app version right away (the installed PWA otherwise waits). */
function UpdateItem() {
  const { t } = useTranslation();
  const [checking, setChecking] = useState(false);
  const version = buildTime
    ? new Intl.DateTimeFormat(currentLocale(), { dateStyle: "medium", timeStyle: "short" }).format(
        new Date(buildTime),
      )
    : null;

  async function check() {
    setChecking(true);
    try {
      const result = await checkForUpdate();
      if (result === "latest") toast.success(t("more.upToDate"));
      if (result === "unsupported") toast(t("more.updateUnsupported"));
    } catch {
      toast.error(t("more.updateFailed"));
    } finally {
      setChecking(false);
    }
  }

  return (
    <li>
      <button type="button" className={row} disabled={checking} onClick={() => void check()}>
        <RefreshCw
          className={cn("size-5 text-muted-foreground", checking && "animate-spin")}
          aria-hidden="true"
        />
        <span className="min-w-0 flex-1">
          <span className="block truncate">
            {checking ? t("more.checkingUpdates") : t("more.checkUpdates")}
          </span>
          {version && (
            <span className="block truncate text-xs text-muted-foreground">
              {t("more.version", { date: version })}
            </span>
          )}
        </span>
      </button>
    </li>
  );
}

/** "More" on phones: everything that isn't Budget, Transactions or Accounts, as a menu. */
export function BudgetMorePage({ budgetId }: { budgetId: string }) {
  const { t } = useTranslation();
  const { data: budget } = useSuspenseQuery(budgetQuery(budgetId));
  const { data: me } = useSuspenseQuery(meQuery);
  const logout = useLogout();
  const { data: assistant } = useQuery(assistantStatusQuery(budgetId));
  const perms = budgetPermissions(budget.role);
  const params = { budgetId };
  const section = (name: string) =>
    ({ to: "/budgets/$budgetId/settings/$section", params: { budgetId, section: name } }) as const;

  return (
    <>
      <MobileBar title={t("nav.more")} />
      <h1 className="mb-4 hidden text-2xl font-semibold tracking-tight md:block">
        {t("nav.more")}
      </h1>
      <Section title={budget.name}>
        {assistant?.configured && (
          <Item
            icon={Sparkles}
            label={t("nav.assistant")}
            hint={t("assistant.subtitle")}
            link={{ to: "/budgets/$budgetId/assistant", params }}
          />
        )}
        <Item
          icon={ChartPie}
          label={t("nav.reports")}
          link={{ to: "/budgets/$budgetId/reports", params }}
        />
        <Item icon={Repeat} label={t("more.items.schedules")} link={section("schedules")} />
        <Item
          icon={Archive}
          label={t("more.items.archive")}
          hint={t("archive.moreHint")}
          link={section("archive")}
        />
        <Item icon={ArrowLeftRight} label={t("more.items.data")} link={section("data")} />
        <Item icon={History} label={t("more.items.history")} link={section("history")} />
        <Item
          icon={Users}
          label={t("more.items.members")}
          hint={t("more.membersHint")}
          link={section("members")}
        />
        <Item
          icon={Settings2}
          label={t("more.items.general")}
          hint={perms.canManageMembers ? t("more.generalHint") : undefined}
          link={section("general")}
        />
      </Section>
      <Section title={t("more.account")}>
        <Item icon={LayoutGrid} label={t("more.switchBudget")} link={{ to: "/budgets" }} />
        <Item
          icon={UserCog}
          label={t("more.profile")}
          hint={(me as UserDto | null)?.email}
          link={{ to: "/settings" }}
        />
        {me?.isInstanceAdmin && (
          <Item icon={Shield} label={t("nav.admin")} link={{ to: "/admin" }} />
        )}
        <li>
          <button type="button" className={row} onClick={() => void logout()}>
            <LogOut className="size-5 text-muted-foreground" aria-hidden="true" />
            <span className="flex-1">{t("auth.logout")}</span>
          </button>
        </li>
      </Section>
      <Section title={t("more.app")}>
        <UpdateItem />
      </Section>
    </>
  );
}
