import {
  type AccountDto,
  type AccountType,
  defaultOnBudget,
  SELECTABLE_ACCOUNT_TYPES,
  todayIso,
} from "@envelopr/shared";
import { useSuspenseQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { FormField } from "@/components/form-field";
import { MoneyInput, parseAmountInput } from "@/components/money-input";
import { ResponsiveModal } from "@/components/responsive-modal";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { errorMessage } from "@/lib/api";
import { budgetQuery, useCreateAccount, useUpdateAccount } from "@/lib/queries";

interface AccountDialogProps {
  budgetId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Edit mode when present (name only — type and budget status are fixed). */
  account?: AccountDto;
}

export function AccountDialog({ budgetId, open, onOpenChange, account }: AccountDialogProps) {
  const { t } = useTranslation();
  return (
    <ResponsiveModal
      open={open}
      onOpenChange={onOpenChange}
      title={account ? t("accounts.edit") : t("accounts.add")}
      className="sm:max-w-md"
    >
      {open && (
        <AccountForm budgetId={budgetId} account={account} onDone={() => onOpenChange(false)} />
      )}
    </ResponsiveModal>
  );
}

function AccountForm({
  budgetId,
  account,
  onDone,
}: {
  budgetId: string;
  account?: AccountDto;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { data: budget } = useSuspenseQuery(budgetQuery(budgetId));
  const createAccount = useCreateAccount(budgetId);
  const updateAccount = useUpdateAccount(budgetId);
  const [name, setName] = useState(account?.name ?? "");
  const [type, setType] = useState<AccountType>(account?.type ?? "checking");
  const [onBudget, setOnBudget] = useState(account?.onBudget ?? true);
  const [balanceText, setBalanceText] = useState("");
  const [errors, setErrors] = useState<{ name?: string; balance?: string }>({});

  async function submit(event: FormEvent) {
    event.preventDefault();
    const balance = parseAmountInput(balanceText, budget.currency) ?? 0;
    const next: typeof errors = {};
    if (!name.trim()) next.name = t("accounts.name");
    if (Number.isNaN(balance)) next.balance = t("transactions.amountInvalid");
    setErrors(next);
    if (Object.keys(next).length > 0) return;
    try {
      if (account) {
        await updateAccount.mutateAsync({ id: account.id, name: name.trim() });
        toast.success(t("accounts.updated"));
        onDone();
      } else {
        const created = await createAccount.mutateAsync({
          name: name.trim(),
          type,
          onBudget,
          startingBalance: balance,
          startingDate: todayIso(),
        });
        toast.success(t("accounts.created"));
        onDone();
        await navigate({
          to: "/budgets/$budgetId/accounts/$accountId",
          params: { budgetId, accountId: created.id },
        });
      }
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    }
  }

  return (
    <form onSubmit={submit} className="grid gap-4 pb-2" noValidate>
      <FormField
        id="account-name"
        label={t("accounts.name")}
        placeholder={t("accounts.namePlaceholder")}
        value={name}
        autoFocus
        maxLength={100}
        onChange={(e) => setName(e.target.value)}
        error={errors.name}
      />
      {!account && (
        <>
          <div className="grid gap-1.5">
            <Label htmlFor="account-type">{t("accounts.type")}</Label>
            <Select
              value={type}
              onValueChange={(v) => {
                setType(v as AccountType);
                setOnBudget(defaultOnBudget(v as AccountType));
              }}
            >
              <SelectTrigger id="account-type" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {SELECTABLE_ACCOUNT_TYPES.map((value) => (
                  <SelectItem key={value} value={value}>
                    {t(`accounts.types.${value}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="account-balance">{t("accounts.startingBalance")}</Label>
            <MoneyInput
              id="account-balance"
              value={balanceText}
              placeholder="0"
              onChange={(e) => setBalanceText(e.target.value)}
              aria-invalid={Boolean(errors.balance)}
            />
            <p
              className={
                errors.balance ? "text-sm text-destructive" : "text-sm text-muted-foreground"
              }
            >
              {errors.balance ??
                t(
                  type === "credit_card"
                    ? "accounts.cardStartingBalanceHint"
                    : "accounts.startingBalanceHint",
                )}
            </p>
          </div>
          <div className="flex items-start gap-2">
            <Checkbox
              id="account-on-budget"
              checked={onBudget}
              onCheckedChange={(v) => setOnBudget(v === true)}
            />
            <div className="grid gap-0.5 leading-none">
              <Label htmlFor="account-on-budget">{t("accounts.onBudgetLabel")}</Label>
              <p className="text-xs text-muted-foreground">
                {onBudget ? t("accounts.onBudgetHint") : t("accounts.trackingHint")}
              </p>
            </div>
          </div>
        </>
      )}
      <div className="flex justify-end gap-2 pt-2">
        <Button type="button" variant="ghost" onClick={onDone}>
          {t("common.cancel")}
        </Button>
        <Button type="submit" disabled={createAccount.isPending || updateAccount.isPending}>
          {account ? t("common.save") : t("accounts.add")}
        </Button>
      </div>
    </form>
  );
}
