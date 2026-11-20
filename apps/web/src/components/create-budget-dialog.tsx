import { currencySchema } from "@envelopr/shared";
import { zodResolver } from "@hookform/resolvers/zod";
import { useNavigate } from "@tanstack/react-router";
import { type ReactNode, useState } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { errorMessage } from "@/lib/api";
import { useCreateBudget } from "@/lib/queries";
import { FormField } from "./form-field";

const schema = z.object({
  name: z.string().trim().min(1, "Podaj nazwę budżetu").max(100),
  currency: currencySchema,
});
type FormValues = z.input<typeof schema>;

export function CreateBudgetDialog({ trigger }: { trigger: ReactNode }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const createBudget = useCreateBudget();
  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { name: "", currency: "PLN" },
  });

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      const budget = await createBudget.mutateAsync(schema.parse(values));
      toast.success(t("budgets.created"));
      setOpen(false);
      form.reset();
      await navigate({ to: "/budgets/$budgetId", params: { budgetId: budget.id } });
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    }
  });

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("budgets.createTitle")}</DialogTitle>
        </DialogHeader>
        <form onSubmit={onSubmit} className="grid gap-4" noValidate>
          <FormField
            id="budget-name"
            label={t("budgets.nameLabel")}
            placeholder={t("budgets.namePlaceholder")}
            autoFocus
            error={form.formState.errors.name?.message}
            {...form.register("name")}
          />
          <FormField
            id="budget-currency"
            label={t("budgets.currencyLabel")}
            className="uppercase"
            maxLength={3}
            error={form.formState.errors.currency?.message}
            {...form.register("currency")}
          />
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" disabled={createBudget.isPending}>
              {t("common.create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
