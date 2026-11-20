import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { Check, ChevronsUpDown, LayoutGrid, Plus, Users } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { budgetsQuery } from "@/lib/queries";
import { cn } from "@/lib/utils";
import { CreateBudgetDialog } from "./create-budget-dialog";

export function BudgetSwitcher({
  currentBudgetId,
  className,
}: {
  currentBudgetId?: string;
  className?: string;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { data: budgets = [] } = useQuery(budgetsQuery);
  const current = budgets.find((b) => b.id === currentBudgetId);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" className={cn("justify-between gap-2 px-2", className)}>
          <span className="truncate font-medium">{current?.name ?? t("nav.budgets")}</span>
          <ChevronsUpDown className="size-4 shrink-0 opacity-60" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuLabel>{t("nav.budgets")}</DropdownMenuLabel>
        {budgets.map((b) => (
          <DropdownMenuItem
            key={b.id}
            onSelect={() => void navigate({ to: "/budgets/$budgetId", params: { budgetId: b.id } })}
          >
            <Check
              className={cn("size-4", b.id === currentBudgetId ? "opacity-100" : "opacity-0")}
            />
            <span className="flex-1 truncate">{b.name}</span>
            {b.memberCount > 1 && <Users className="size-3.5 text-muted-foreground" />}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link to="/budgets">
            <LayoutGrid /> {t("budgets.title")}
          </Link>
        </DropdownMenuItem>
        <CreateBudgetDialog
          trigger={
            <DropdownMenuItem onSelect={(e) => e.preventDefault()}>
              <Plus /> {t("budgets.new")}
            </DropdownMenuItem>
          }
        />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
