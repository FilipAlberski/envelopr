import type { TransactionDto } from "@envelopr/shared";
import { createContext, type ReactNode, useCallback, useContext, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useHotkey } from "@/hooks/use-hotkey";
import { ResponsiveModal } from "./responsive-modal";
import { TransactionForm } from "./transaction-form";

interface OpenOptions {
  transaction?: TransactionDto;
  accountId?: string;
}

interface QuickAddContextValue {
  /** Opens the transaction form (new, or editing `transaction`). */
  open: (options?: OpenOptions) => void;
  available: boolean;
}

const QuickAddContext = createContext<QuickAddContextValue>({ open: () => {}, available: false });

export const useQuickAdd = () => useContext(QuickAddContext);

/** Hosts the single transaction form used by the "+" button, the N shortcut and the registers. */
export function QuickAddProvider({
  budgetId,
  canEdit,
  children,
}: {
  budgetId?: string;
  canEdit: boolean;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const [state, setState] = useState<(OpenOptions & { key: number }) | null>(null);
  const available = Boolean(budgetId && canEdit);

  const open = useCallback(
    (options: OpenOptions = {}) => {
      if (available) setState({ ...options, key: Date.now() });
    },
    [available],
  );
  useHotkey("n", () => open(), available);

  const value = useMemo(() => ({ open, available }), [open, available]);

  return (
    <QuickAddContext.Provider value={value}>
      {children}
      {budgetId && (
        <ResponsiveModal
          open={state !== null}
          onOpenChange={(next) => !next && setState(null)}
          title={state?.transaction ? t("transactions.edit") : t("transactions.new")}
        >
          {state && (
            <TransactionForm
              key={state.key}
              budgetId={budgetId}
              transaction={state.transaction}
              accountId={state.accountId}
              onDone={() => setState(null)}
            />
          )}
        </ResponsiveModal>
      )}
    </QuickAddContext.Provider>
  );
}
