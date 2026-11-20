import type { QueryClient } from "@tanstack/react-query";
import { useSuspenseQuery } from "@tanstack/react-query";
import {
  createRootRouteWithContext,
  createRoute,
  createRouter,
  type ErrorComponentProps,
  Link,
  Outlet,
  redirect,
} from "@tanstack/react-router";
import { SearchX } from "lucide-react";
import { useTranslation } from "react-i18next";
import { AppShell } from "@/components/app-shell";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ApiError } from "@/lib/api";
import {
  adminInvitesQuery,
  adminUsersQuery,
  budgetQuery,
  budgetsQuery,
  instanceQuery,
  membersQuery,
  meQuery,
} from "@/lib/queries";
import { AdminPage } from "@/routes/admin";
import { LoginPage, RegisterPage, SetupPage } from "@/routes/auth";
import { BudgetSettingsPage } from "@/routes/budget-settings";
import { BudgetOverviewPage, BudgetsPage } from "@/routes/budgets";
import { SettingsPage } from "@/routes/settings";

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
  component: function LoginRoute() {
    const { redirect } = loginRoute.useSearch();
    return <LoginPage redirectTo={redirect} />;
  },
});

const setupRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/setup",
  beforeLoad: async ({ context }) => {
    const instance = await guestOnly(context.queryClient, true);
    if (!instance.needsSetup) throw redirect({ to: "/login" });
  },
  component: SetupPage,
});

const registerRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/register",
  validateSearch: (search: Record<string, unknown>): { invite?: string } => ({
    invite: typeof search.invite === "string" ? search.invite : undefined,
  }),
  beforeLoad: ({ context }) => guestOnly(context.queryClient),
  component: function RegisterRoute() {
    const { invite } = registerRoute.useSearch();
    return <RegisterPage invite={invite} />;
  },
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
  component: function AppLayout() {
    const { data: me } = useSuspenseQuery(meQuery);
    if (!me) return null;
    return (
      <AppShell me={me}>
        <Outlet />
      </AppShell>
    );
  },
  pendingComponent: PagePending,
  errorComponent: ErrorView,
});

/** "/" opens the last used budget, the only budget, or the budget list. */
const indexRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/",
  beforeLoad: async ({ context }) => {
    const budgets = await context.queryClient.ensureQueryData(budgetsQuery);
    const last = localStorage.getItem(LAST_BUDGET_KEY);
    const target = budgets.find((b) => b.id === last) ?? (budgets.length === 1 ? budgets[0] : null);
    if (target) throw redirect({ to: "/budgets/$budgetId", params: { budgetId: target.id } });
    throw redirect({ to: "/budgets" });
  },
});

const budgetsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/budgets",
  loader: ({ context }) => context.queryClient.ensureQueryData(budgetsQuery),
  component: BudgetsPage,
  pendingComponent: PagePending,
});

const budgetRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/budgets/$budgetId",
  loader: async ({ context, params }) => {
    await context.queryClient.ensureQueryData(budgetQuery(params.budgetId));
    localStorage.setItem(LAST_BUDGET_KEY, params.budgetId);
  },
  component: Outlet,
  pendingComponent: PagePending,
  errorComponent: ErrorView,
});

const budgetIndexRoute = createRoute({
  getParentRoute: () => budgetRoute,
  path: "/",
  component: function BudgetOverviewRoute() {
    const { budgetId } = budgetIndexRoute.useParams();
    const { data: budget } = useSuspenseQuery(budgetQuery(budgetId));
    return (
      <>
        <PageHeader title={budget.name} />
        <BudgetOverviewPage budgetId={budgetId} />
      </>
    );
  },
});

const budgetSettingsRoute = createRoute({
  getParentRoute: () => budgetRoute,
  path: "/settings",
  loader: ({ context, params }) =>
    context.queryClient.ensureQueryData(membersQuery(params.budgetId)),
  component: function BudgetSettingsRoute() {
    const { budgetId } = budgetSettingsRoute.useParams();
    return <BudgetSettingsPage budgetId={budgetId} />;
  },
});

const settingsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/settings",
  component: SettingsPage,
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
    ]),
  component: AdminPage,
  pendingComponent: PagePending,
});

const routeTree = rootRoute.addChildren([
  loginRoute,
  setupRoute,
  registerRoute,
  appRoute.addChildren([
    indexRoute,
    budgetsRoute,
    budgetRoute.addChildren([budgetIndexRoute, budgetSettingsRoute]),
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
