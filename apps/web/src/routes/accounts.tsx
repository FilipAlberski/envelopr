import { type AccountDto, budgetPermissions } from "@envelopr/shared";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  Archive,
  ArchiveRestore,
  CheckSquare,
  ChevronRight,
  Landmark,
  MoreHorizontal,
  Pencil,
  Plus,
  Scale,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { AccountDialog } from "@/components/account-dialog";
import { EmptyState } from "@/components/empty-state";
import { Money } from "@/components/money";
import { PageHeader } from "@/components/page-header";
import { useQuickAdd } from "@/components/quick-add";
import { ReconcileDialog } from "@/components/reconcile-dialog";
import { TransactionList } from "@/components/transaction-list";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { errorMessage } from "@/lib/api";
import { accountsQuery, budgetQuery, useDeleteAccount, useUpdateAccount } from "@/lib/queries";

const sum = (accounts: AccountDto[]) => accounts.reduce((total, a) => total + a.balance, 0);

function AccountSection({
  budgetId,
  title,
  accounts,
}: {
  budgetId: string;
  title: string;
  accounts: AccountDto[];
}) {
  const { t } = useTranslation();
  if (accounts.length === 0) return null;
  return (
    <section className="grid gap-2">
      <div className="flex items-baseline justify-between px-1 text-sm">
        <h2 className="font-medium text-muted-foreground">{title}</h2>
        <Money budgetId={budgetId} value={sum(accounts)} className="font-medium" />
      </div>
      <ul className="flat-mobile divide-y overflow-hidden rounded-xl border bg-card">
        {accounts.map((account) => (
          <li key={account.id}>
            <Link
              to="/budgets/$budgetId/accounts/$accountId"
              params={{ budgetId, accountId: account.id }}
              className="flex items-center gap-3 px-4 py-2.5 hover:bg-accent/50 active:bg-accent"
            >
              <div className="min-w-0 flex-1">
                <div className="truncate text-[15px] font-medium">{account.name}</div>
                <div className="text-xs text-muted-foreground">
                  {t(`accounts.types.${account.type}`)}
                </div>
              </div>
              <Money budgetId={budgetId} value={account.balance} className="font-medium" />
              <ChevronRight className="size-4 text-muted-foreground" aria-hidden="true" />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function AccountsPage({ budgetId }: { budgetId: string }) {
  const { t } = useTranslation();
  const { data: budget } = useSuspenseQuery(budgetQuery(budgetId));
  const { data: accounts } = useSuspenseQuery(accountsQuery(budgetId));
  const [adding, setAdding] = useState(false);
  const [showClosed, setShowClosed] = useState(false);
  const { canEdit } = budgetPermissions(budget.role);

  const open = accounts.filter((a) => !a.closed);
  const closed = accounts.filter((a) => a.closed);
  const addButton = canEdit ? (
    <Button onClick={() => setAdding(true)}>
      <Plus /> {t("accounts.add")}
    </Button>
  ) : undefined;

  return (
    <>
      <PageHeader
        title={t("accounts.title")}
        description={
          open.length > 0 ? (
            <>
              {t("accounts.netWorth")}: <Money budgetId={budgetId} value={sum(open)} />
            </>
          ) : undefined
        }
        actions={accounts.length > 0 ? addButton : undefined}
        mobileActions={
          canEdit && accounts.length > 0 ? (
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t("accounts.add")}
              onClick={() => setAdding(true)}
            >
              <Plus />
            </Button>
          ) : undefined
        }
      />
      {accounts.length === 0 ? (
        <EmptyState
          icon={Landmark}
          title={t("accounts.empty")}
          description={t("accounts.emptyHint")}
          action={addButton}
        />
      ) : (
        <div className="grid gap-4 md:gap-6">
          <AccountSection
            budgetId={budgetId}
            title={t("accounts.onBudget")}
            accounts={open.filter((a) => a.onBudget)}
          />
          <AccountSection
            budgetId={budgetId}
            title={t("accounts.tracking")}
            accounts={open.filter((a) => !a.onBudget)}
          />
          {closed.length > 0 &&
            (showClosed ? (
              <AccountSection budgetId={budgetId} title={t("accounts.closed")} accounts={closed} />
            ) : (
              <Button
                variant="ghost"
                className="justify-self-start"
                onClick={() => setShowClosed(true)}
              >
                {t("accounts.showClosed", { count: closed.length })}
              </Button>
            ))}
        </div>
      )}
      <AccountDialog budgetId={budgetId} open={adding} onOpenChange={setAdding} />
    </>
  );
}

function BalanceTile({
  budgetId,
  label,
  value,
}: {
  budgetId: string;
  label: string;
  value: number;
}) {
  return (
    <div className="px-3 py-2 md:px-4 md:py-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <Money
        budgetId={budgetId}
        value={value}
        colored={false}
        className="text-sm font-semibold md:text-lg"
      />
    </div>
  );
}

export function AccountPage({ budgetId, accountId }: { budgetId: string; accountId: string }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { data: budget } = useSuspenseQuery(budgetQuery(budgetId));
  const { data: accounts } = useSuspenseQuery(accountsQuery(budgetId));
  const quickAdd = useQuickAdd();
  const updateAccount = useUpdateAccount(budgetId);
  const deleteAccount = useDeleteAccount(budgetId);
  const [editing, setEditing] = useState(false);
  const [reconciling, setReconciling] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const { canEdit } = budgetPermissions(budget.role);
  const account = accounts.find((a) => a.id === accountId);

  if (!account) {
    return <EmptyState icon={Landmark} title={t("errors.notFound")} />;
  }

  async function toggleClosed() {
    if (!account) return;
    try {
      await updateAccount.mutateAsync({ id: account.id, closed: !account.closed });
      toast.success(account.closed ? t("accounts.reopenedToast") : t("accounts.closedToast"));
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    }
  }

  async function remove() {
    if (!account) return;
    try {
      await deleteAccount.mutateAsync(account.id);
      toast.success(t("accounts.deleted"));
      await navigate({ to: "/budgets/$budgetId/accounts", params: { budgetId } });
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    }
  }

  const accountMenu = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={t("accounts.edit")}>
          <MoreHorizontal />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => setEditing(true)}>
          <Pencil /> {t("accounts.edit")}
        </DropdownMenuItem>
        {!account.closed && (
          <DropdownMenuItem onSelect={() => setReconciling(true)} className="sm:hidden">
            <Scale /> {t("accounts.reconcile")}
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onSelect={() => setSelecting(true)} className="md:hidden">
          <CheckSquare /> {t("bulk.select")}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={toggleClosed}>
          {account.closed ? <ArchiveRestore /> : <Archive />}
          {account.closed ? t("accounts.reopen") : t("accounts.close")}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          className="text-destructive focus:text-destructive"
          onSelect={() => setDeleting(true)}
        >
          <Trash2 /> {t("accounts.delete")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  return (
    <>
      <PageHeader
        title={
          <span className="flex min-w-0 flex-wrap items-center gap-2">
            <span className="truncate">{account.name}</span>
            <Badge variant="secondary">{t(`accounts.types.${account.type}`)}</Badge>
            {!account.onBudget && <Badge variant="outline">{t("accounts.tracking")}</Badge>}
            {account.closed && <Badge variant="outline">{t("accounts.closed")}</Badge>}
          </span>
        }
        description={
          account.lastReconciledAt
            ? t("accounts.lastReconciled", {
                date: new Date(account.lastReconciledAt).toLocaleDateString(),
              })
            : t("accounts.neverReconciled")
        }
        mobileTitle={account.name}
        mobileActions={canEdit ? accountMenu : undefined}
        actions={
          canEdit ? (
            <>
              {!account.closed && (
                <>
                  <Button
                    variant="outline"
                    onClick={() => setReconciling(true)}
                    className="hidden sm:inline-flex"
                  >
                    <Scale /> {t("accounts.reconcile")}
                  </Button>
                  <Button onClick={() => quickAdd.open({ accountId: account.id })}>
                    <Plus /> {t("transactions.add")}
                  </Button>
                </>
              )}
              {accountMenu}
            </>
          ) : undefined
        }
      />

      <div className="flat-mobile mb-4 grid grid-cols-3 divide-x overflow-hidden rounded-xl border bg-card md:mb-6">
        <BalanceTile budgetId={budgetId} label={t("accounts.balance")} value={account.balance} />
        <BalanceTile
          budgetId={budgetId}
          label={t("accounts.cleared")}
          value={account.clearedBalance}
        />
        <BalanceTile
          budgetId={budgetId}
          label={t("accounts.uncleared")}
          value={account.unclearedBalance}
        />
      </div>

      <TransactionList
        budgetId={budgetId}
        filters={{ accountId }}
        canEdit={canEdit}
        selecting={selecting}
        onSelectingChange={setSelecting}
      />

      <AccountDialog
        budgetId={budgetId}
        account={account}
        open={editing}
        onOpenChange={setEditing}
      />
      <ReconcileDialog
        budgetId={budgetId}
        account={account}
        open={reconciling}
        onOpenChange={setReconciling}
      />
      <AlertDialog open={deleting} onOpenChange={setDeleting}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("accounts.deleteConfirmTitle", { name: account.name })}
            </AlertDialogTitle>
            <AlertDialogDescription>{t("accounts.deleteConfirm")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={remove}>
              {t("accounts.delete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
