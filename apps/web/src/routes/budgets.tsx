import type { BudgetDto } from "@envelopr/shared";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Plus, Users, Wallet } from "lucide-react";
import { useTranslation } from "react-i18next";
import { CreateBudgetDialog } from "@/components/create-budget-dialog";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { budgetsQuery } from "@/lib/queries";

function BudgetCard({ budget }: { budget: BudgetDto }) {
  const { t } = useTranslation();
  return (
    <Link
      to="/budgets/$budgetId"
      params={{ budgetId: budget.id }}
      className="rounded-xl focus-visible:outline-2 focus-visible:outline-ring"
    >
      <Card className="h-full transition-colors hover:border-primary/50 hover:bg-accent/40">
        <CardHeader>
          <CardTitle className="flex items-center justify-between gap-2">
            <span className="truncate">{budget.name}</span>
            <Badge variant="secondary">{t(`roles.${budget.role}`)}</Badge>
          </CardTitle>
          <CardDescription className="flex items-center gap-3">
            <span>{budget.currency}</span>
            <span className="flex items-center gap-1">
              <Users className="size-3.5" aria-hidden="true" />
              {t("budgets.members", { count: budget.memberCount })}
            </span>
          </CardDescription>
        </CardHeader>
      </Card>
    </Link>
  );
}

export function BudgetsPage() {
  const { t } = useTranslation();
  const { data: budgets } = useSuspenseQuery(budgetsQuery);
  const newButton = (
    <Button>
      <Plus /> {t("budgets.new")}
    </Button>
  );

  return (
    <>
      <PageHeader
        title={t("budgets.title")}
        actions={budgets.length > 0 ? <CreateBudgetDialog trigger={newButton} /> : undefined}
      />
      {budgets.length === 0 ? (
        <EmptyState
          icon={Wallet}
          title={t("budgets.empty")}
          description={t("budgets.emptyHint")}
          action={<CreateBudgetDialog trigger={newButton} />}
        />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {budgets.map((b) => (
            <BudgetCard key={b.id} budget={b} />
          ))}
        </div>
      )}
    </>
  );
}

export function BudgetOverviewPage({ budgetId }: { budgetId: string }) {
  const { t } = useTranslation();
  return (
    <EmptyState
      icon={Wallet}
      title={t("budgets.overviewPlaceholderTitle")}
      description={t("budgets.overviewPlaceholder")}
      action={
        <Button asChild variant="outline">
          <Link to="/budgets/$budgetId/settings" params={{ budgetId }}>
            <Users /> {t("budgets.manageAccess")}
          </Link>
        </Button>
      }
    />
  );
}
