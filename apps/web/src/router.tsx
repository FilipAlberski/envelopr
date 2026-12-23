import { currentMonth, isMonth } from "@envelopr/shared";
import type { QueryClient } from "@tanstack/react-query";
import { useSuspenseQuery } from "@tanstack/react-query";
import {
  createLazyRoute,
  createRootRouteWithContext,
  createRoute,
  createRouter,
  type ErrorComponentProps,
  Link,
  lazyRouteComponent,
  Outlet,
  redirect,
} from "@tanstack/react-router";
import { SearchX } from "lucide-react";
import { useTranslation } from "react-i18next";
import { EmptyState } from "@/components/empty-state";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError } from "@/lib/api";
import {
  accountsQuery,
  adminAssistantQuery,
  adminInvitesQuery,
  adminUsersQuery,
  assistantStatusQuery,
  budgetQuery,
  budgetsQuery,
  categoriesQuery,
  instanceQuery,
  membersQuery,
  meQuery,
  payeesQuery,
} from "@/lib/queries";

export interface RouterContext {
  queryClient: QueryClient;
}

const LAST_BUDGET_KEY = "envelopr.lastBudget";

function NotFound() {
  const { t } = useTranslation();
  return (
    <div className="p-6">
      <EmptyState
        icon={SearchX}
        title={t("errors.notFound")}
        description={t("errors.notFoundHint")}
        action={
          <Button asChild variant="outline">
            <Link to="/budgets">{t("errors.goHome")}</Link>
          </Button>
        }
      />
    </div>
  );
}

function ErrorView({ error, reset }: ErrorComponentProps) {
  const { t } = useTranslation();
  if (error instanceof ApiError && error.status === 404) return <NotFound />;
  return (
    <div className="grid place-items-center gap-3 p-10 text-center">
      <p className="font-medium">{t("common.error")}</p>
      <p className="text-sm text-muted-foreground">
        {error instanceof Error ? error.message : String(error)}
      </p>
      <Button variant="outline" onClick={reset}>
        {t("common.retry")}
      </Button>
    </div>
  );
}

function PagePending() {
  return (
    <div className="grid gap-4">
      <Skeleton className="h-8 w-48" />
      <Skeleton className="h-32 w-full" />
      <Skeleton className="h-32 w-full" />
    </div>
  );
}

const rootRoute = createRootRouteWithContext<RouterContext>()({
  component: Outlet,
  notFoundComponent: NotFound,
});

// ---------------------------------------------------------------------------
// Public routes
// ---------------------------------------------------------------------------

/** Sends logged-in users to the app and redirects to /setup on a fresh instance. */
async function guestOnly(queryClient: QueryClient, allowSetup = false) {
  const [me, instance] = await Promise.all([
    queryClient.ensureQueryData(meQuery),
    queryClient.ensureQueryData(instanceQuery),
  ]);
  if (me) throw redirect({ to: "/" });
  if (instance.needsSetup && !allowSetup) throw redirect({ to: "/setup" });
  return instance;
}

const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/login",
  validateSearch: (search: Record<string, unknown>): { redirect?: string } => ({
    redirect: typeof search.redirect === "string" ? search.redirect : undefined,
  }),
  beforeLoad: ({ context }) => guestOnly(context.queryClient),
}).lazy(async () => {
  const { LoginPage } = await import("@/routes/auth");
  return createLazyRoute("/login")({
    component: function LoginRoute() {
      const { redirect } = loginRoute.useSearch();
      return <LoginPage redirectTo={redirect} />;
    },
  });
});

const setupRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/setup",
  beforeLoad: async ({ context }) => {
    const instance = await guestOnly(context.queryClient, true);
    if (!instance.needsSetup) throw redirect({ to: "/login" });
  },
  component: lazyRouteComponent(() => import("@/routes/auth"), "SetupPage"),
});

const registerRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/register",
  validateSearch: (search: Record<string, unknown>): { invite?: string } => ({
    invite: typeof search.invite === "string" ? search.invite : undefined,
  }),
  beforeLoad: ({ context }) => guestOnly(context.queryClient),
}).lazy(async () => {
  const { RegisterPage } = await import("@/routes/auth");
  return createLazyRoute("/register")({
    component: function RegisterRoute() {
      const { invite } = registerRoute.useSearch();
      return <RegisterPage invite={invite} />;
    },
  });
});

// ---------------------------------------------------------------------------
// Authenticated app
// ---------------------------------------------------------------------------

const appRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: "app",
  beforeLoad: async ({ context, location }) => {
    const me = await context.queryClient.ensureQueryData(meQuery);
    if (!me) {
      const instance = await context.queryClient.ensureQueryData(instanceQuery);
      if (instance.needsSetup) throw redirect({ to: "/setup" });
      throw redirect({
        to: "/login",
        search: location.href === "/" ? {} : { redirect: location.href },
      });
    }
    return { me };
  },
  pendingComponent: PagePending,
  errorComponent: ErrorView,
}).lazy(async () => {
  const { AppShell } = await import("@/components/app-shell");
  return createLazyRoute("/app")({
    component: function AppLayout() {
      const { data: me } = useSuspenseQuery(meQuery);
      if (!me) return null;
      return (
        <AppShell me={me}>
          <Outlet />
        </AppShell>
      );
    },
  });
});

/** "/" opens the last used budget, the only budget, or the budget list. */
const indexRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/",
  beforeLoad: async ({ context }) => {
    const saved = await context.queryClient.ensureQueryData(budgetsQuery);
    const last = localStorage.getItem(LAST_BUDGET_KEY);
    const pick = (budgets: typeof saved) =>
      budgets.find((b) => b.id === last) ?? (budgets.length === 1 ? budgets[0] : null);
    // The list saved on this device may predate a budget someone has just shared. Ask the
    // server, but do not wait long when it is out of reach.
    const target =
      pick(saved) ??
      pick(
        await Promise.race([
          context.queryClient.fetchQuery(budgetsQuery).catch(() => saved),
          new Promise<typeof saved>((resolve) => setTimeout(() => resolve(saved), 3000)),
        ]),
      );
    if (target) throw redirect({ to: "/budgets/$budgetId", params: { budgetId: target.id } });
    throw redirect({ to: "/budgets" });
  },
});

const budgetsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/budgets",
  loader: ({ context }) => context.queryClient.ensureQueryData(budgetsQuery),
  component: lazyRouteComponent(() => import("@/routes/budgets"), "BudgetsPage"),
  pendingComponent: PagePending,
});

const budgetRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/budgets/$budgetId",
  loader: async ({ context, params }) => {
    const qc = context.queryClient;
    // Accounts, categories and payees are needed by almost every budget screen.
    await Promise.all([
      qc.ensureQueryData(budgetQuery(params.budgetId)),
      qc.ensureQueryData(accountsQuery(params.budgetId)),
      qc.ensureQueryData(categoriesQuery(params.budgetId)),
      qc.ensureQueryData(payeesQuery(params.budgetId)),
    ]);
    localStorage.setItem(LAST_BUDGET_KEY, params.budgetId);
  },
  component: Outlet,
  pendingComponent: PagePending,
  errorComponent: ErrorView,
});

const budgetIndexRoute = createRoute({
  getParentRoute: () => budgetRoute,
  path: "/",
}).lazy(async () => {
  const { BudgetOverviewPage } = await import("@/routes/budget-overview");
  return createLazyRoute("/app/budgets/$budgetId/")({
    component: function BudgetOverviewRoute() {
      const { budgetId } = budgetIndexRoute.useParams();
      return <BudgetOverviewPage budgetId={budgetId} />;
    },
  });
});

const assignRoute = createRoute({
  getParentRoute: () => budgetRoute,
  path: "/assign",
  validateSearch: (search: Record<string, unknown>): { month?: string } => ({
    month: typeof search.month === "string" && isMonth(search.month) ? search.month : undefined,
  }),
}).lazy(async () => {
  const { BudgetAssignPage } = await import("@/routes/budget-assign");
  return createLazyRoute("/app/budgets/$budgetId/assign")({
    component: function AssignRoute() {
      const { budgetId } = assignRoute.useParams();
      const { month } = assignRoute.useSearch();
      return <BudgetAssignPage budgetId={budgetId} initialMonth={month ?? currentMonth()} />;
    },
  });
});

const transactionsRoute = createRoute({
  getParentRoute: () => budgetRoute,
  path: "/transactions",
}).lazy(async () => {
  const { TransactionsPage } = await import("@/routes/transactions");
  return createLazyRoute("/app/budgets/$budgetId/transactions")({
    component: function TransactionsRoute() {
      const { budgetId } = transactionsRoute.useParams();
      return <TransactionsPage budgetId={budgetId} />;
    },
  });
});

const accountsRoute = createRoute({
  getParentRoute: () => budgetRoute,
  path: "/accounts",
}).lazy(async () => {
  const { AccountsPage } = await import("@/routes/accounts");
  return createLazyRoute("/app/budgets/$budgetId/accounts")({
    component: function AccountsRoute() {
      const { budgetId } = accountsRoute.useParams();
      return <AccountsPage budgetId={budgetId} />;
    },
  });
});

const accountRoute = createRoute({
  getParentRoute: () => budgetRoute,
  path: "/accounts/$accountId",
}).lazy(async () => {
  const { AccountPage } = await import("@/routes/accounts");
  return createLazyRoute("/app/budgets/$budgetId/accounts/$accountId")({
    component: function AccountRoute() {
      const { budgetId, accountId } = accountRoute.useParams();
      return <AccountPage key={accountId} budgetId={budgetId} accountId={accountId} />;
    },
  });
});

const reportsRoute = createRoute({
  getParentRoute: () => budgetRoute,
  path: "/reports",
}).lazy(async () => {
  const { ReportsPage } = await import("@/routes/reports");
  return createLazyRoute("/app/budgets/$budgetId/reports")({
    component: function ReportsRoute() {
      const { budgetId } = reportsRoute.useParams();
      return <ReportsPage budgetId={budgetId} />;
    },
  });
});

const budgetSettingsRoute = createRoute({
  getParentRoute: () => budgetRoute,
  path: "/settings",
  loader: ({ context, params }) =>
    context.queryClient.ensureQueryData(membersQuery(params.budgetId)),
}).lazy(async () => {
  const { BudgetSettingsPage } = await import("@/routes/budget-settings");
  return createLazyRoute("/app/budgets/$budgetId/settings")({
    component: function BudgetSettingsRoute() {
      const { budgetId } = budgetSettingsRoute.useParams();
      return <BudgetSettingsPage budgetId={budgetId} />;
    },
  });
});

const budgetSettingsSectionRoute = createRoute({
  getParentRoute: () => budgetRoute,
  path: "/settings/$section",
  loader: ({ context, params }) =>
    context.queryClient.ensureQueryData(membersQuery(params.budgetId)),
}).lazy(async () => {
  const { BudgetSettingsPage, SETTINGS_SECTIONS } = await import("@/routes/budget-settings");
  return createLazyRoute("/app/budgets/$budgetId/settings/$section")({
    component: function BudgetSettingsSectionRoute() {
      const { budgetId, section } = budgetSettingsSectionRoute.useParams();
      const known = SETTINGS_SECTIONS.find((name) => name === section);
      return <BudgetSettingsPage budgetId={budgetId} section={known} />;
    },
  });
});

const assistantRoute = createRoute({
  getParentRoute: () => budgetRoute,
  path: "/assistant",
  loader: ({ context, params }) =>
    context.queryClient.ensureQueryData(assistantStatusQuery(params.budgetId)),
}).lazy(async () => {
  const { AssistantPage } = await import("@/routes/assistant");
  return createLazyRoute("/app/budgets/$budgetId/assistant")({
    component: function AssistantRoute() {
      const { budgetId } = assistantRoute.useParams();
      return <AssistantPage key={budgetId} budgetId={budgetId} />;
    },
  });
});

const moreRoute = createRoute({
  getParentRoute: () => budgetRoute,
  path: "/more",
}).lazy(async () => {
  const { BudgetMorePage } = await import("@/routes/budget-more");
  return createLazyRoute("/app/budgets/$budgetId/more")({
    component: function MoreRoute() {
      const { budgetId } = moreRoute.useParams();
      return <BudgetMorePage budgetId={budgetId} />;
    },
  });
});

const settingsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/settings",
  component: lazyRouteComponent(() => import("@/routes/settings"), "SettingsPage"),
});

const adminRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/admin",
  beforeLoad: async ({ context }) => {
    const me = await context.queryClient.ensureQueryData(meQuery);
    if (!me?.isInstanceAdmin) throw redirect({ to: "/" });
  },
  loader: ({ context }) =>
    Promise.all([
      context.queryClient.ensureQueryData(adminUsersQuery),
      context.queryClient.ensureQueryData(adminInvitesQuery),
      context.queryClient.ensureQueryData(adminAssistantQuery),
    ]),
  component: lazyRouteComponent(() => import("@/routes/admin"), "AdminPage"),
  pendingComponent: PagePending,
});

const routeTree = rootRoute.addChildren([
  loginRoute,
  setupRoute,
  registerRoute,
  appRoute.addChildren([
    indexRoute,
    budgetsRoute,
    budgetRoute.addChildren([
      budgetIndexRoute,
      assignRoute,
      transactionsRoute,
      accountsRoute,
      accountRoute,
      budgetSettingsRoute,
      budgetSettingsSectionRoute,
      moreRoute,
      reportsRoute,
      assistantRoute,
    ]),
    settingsRoute,
    adminRoute,
  ]),
]);

export function createAppRouter(queryClient: QueryClient) {
  return createRouter({
    routeTree,
    context: { queryClient },
    defaultPreload: "intent",
    // Data freshness is handled by TanStack Query.
    defaultPreloadStaleTime: 0,
  });
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}
