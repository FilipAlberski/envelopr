import { budgetPermissions } from "@envelopr/shared";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Landmark, Plus, Search } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { AccountDialog } from "@/components/account-dialog";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { useQuickAdd } from "@/components/quick-add";
import { TransactionList } from "@/components/transaction-list";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useHotkey } from "@/hooks/use-hotkey";
import { accountsQuery, budgetQuery } from "@/lib/queries";

function useDebounced<T>(value: T, ms: number) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return debounced;
}

export function TransactionsPage({ budgetId }: { budgetId: string }) {
  const { t } = useTranslation();
  const { data: budget } = useSuspenseQuery(budgetQuery(budgetId));
  const { data: accounts } = useSuspenseQuery(accountsQuery(budgetId));
  const quickAdd = useQuickAdd();
  const [search, setSearch] = useState("");
  const [addingAccount, setAddingAccount] = useState(false);
  const q = useDebounced(search.trim(), 250);
  const searchRef = useRef<HTMLInputElement>(null);
  const { canEdit } = budgetPermissions(budget.role);
  useHotkey("/", () => searchRef.current?.focus());

  if (accounts.length === 0) {
    return (
      <>
        <PageHeader title={t("transactions.title")} />
        <EmptyState
          icon={Landmark}
          title={t("transactions.noAccounts")}
          description={t("transactions.noAccountsHint")}
          action={
            canEdit ? (
              <Button onClick={() => setAddingAccount(true)}>
                <Plus /> {t("accounts.add")}
              </Button>
            ) : undefined
          }
        />
        <AccountDialog budgetId={budgetId} open={addingAccount} onOpenChange={setAddingAccount} />
      </>
    );
  }

  return (
    <>
      <PageHeader
        title={t("transactions.title")}
        actions={
          canEdit ? (
            <Button onClick={() => quickAdd.open()} className="hidden md:inline-flex">
              <Plus /> {t("transactions.add")}
              <kbd className="ml-1 rounded border border-primary-foreground/30 px-1 text-[10px]">
                N
              </kbd>
            </Button>
          ) : undefined
        }
      />
      <div className="relative mb-4">
        <Search
          className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden="true"
        />
        <Input
          ref={searchRef}
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t("transactions.search")}
          aria-label={t("transactions.search")}
          className="pl-9"
        />
      </div>
      <TransactionList budgetId={budgetId} filters={q ? { q } : {}} showAccount canEdit={canEdit} />
    </>
  );
}
