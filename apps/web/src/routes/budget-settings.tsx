import {
  BUDGET_ROLES,
  type BudgetMemberDto,
  type BudgetRole,
  budgetPermissions,
  emailSchema,
} from "@envelopr/shared";
import { useSuspenseQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { ChevronLeft, LogOut, Trash2, UserPlus } from "lucide-react";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { AssistantBudgetCard } from "@/components/assistant-settings";
import { BudgetAudit } from "@/components/budget-audit";
import { BudgetData } from "@/components/budget-data";
import { CategoryArchive } from "@/components/category-archive";
import { MobileBar } from "@/components/mobile-bar";
import { PageHeader } from "@/components/page-header";
import { ScheduledTransactions } from "@/components/scheduled-transactions";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { UserAvatar } from "@/components/user-avatar";
import { errorMessage } from "@/lib/api";
import {
  budgetQuery,
  membersQuery,
  meQuery,
  useAddMember,
  useDeleteBudget,
  useRemoveMember,
  useRenameBudget,
  useUpdateMemberRole,
} from "@/lib/queries";

function RoleSelect({
  value,
  onChange,
  disabled,
  id,
}: {
  value: BudgetRole;
  onChange: (role: BudgetRole) => void;
  disabled?: boolean;
  id?: string;
}) {
  const { t } = useTranslation();
  return (
    <Select value={value} onValueChange={(v) => onChange(v as BudgetRole)} disabled={disabled}>
      <SelectTrigger id={id} className="w-36">
        {/* Show only the role name in the trigger, not the hint from the option. */}
        <SelectValue>{t(`roles.${value}`)}</SelectValue>
      </SelectTrigger>
      <SelectContent>
        {[...BUDGET_ROLES].reverse().map((role) => (
          <SelectItem key={role} value={role}>
            <div className="flex flex-col">
              <span>{t(`roles.${role}`)}</span>
              <span className="text-xs text-muted-foreground">{t(`roles.${role}Hint`)}</span>
            </div>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function RenameCard({
  budgetId,
  name,
  canEdit,
}: {
  budgetId: string;
  name: string;
  canEdit: boolean;
}) {
  const { t } = useTranslation();
  const rename = useRenameBudget(budgetId);
  const [value, setValue] = useState(name);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await rename.mutateAsync(value.trim());
      toast.success(t("budgetSettings.renamed"));
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("budgetSettings.general")}</CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={onSubmit} className="flex flex-wrap items-end gap-2">
          <div className="grid min-w-56 flex-1 gap-1.5">
            <Label htmlFor="budget-name">{t("budgets.nameLabel")}</Label>
            <Input
              id="budget-name"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              disabled={!canEdit}
              maxLength={100}
            />
          </div>
          {canEdit && (
            <Button
              type="submit"
              variant="secondary"
              disabled={rename.isPending || !value.trim() || value.trim() === name}
            >
              {t("common.save")}
            </Button>
          )}
        </form>
      </CardContent>
    </Card>
  );
}

function MemberRow({
  member,
  budgetId,
  isMe,
  canManage,
}: {
  member: BudgetMemberDto;
  budgetId: string;
  isMe: boolean;
  canManage: boolean;
}) {
  const { t } = useTranslation();
  const updateRole = useUpdateMemberRole(budgetId);
  const remove = useRemoveMember(budgetId);

  const changeRole = async (role: BudgetRole) => {
    try {
      await updateRole.mutateAsync({ userId: member.userId, role });
      toast.success(t("budgetSettings.roleChanged"));
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    }
  };
  const removeMember = async () => {
    try {
      await remove.mutateAsync(member.userId);
      toast.success(t("budgetSettings.memberRemoved"));
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    }
  };

  return (
    <li className="flex flex-wrap items-center gap-3 py-3">
      <UserAvatar name={member.name} />
      <div className="min-w-0 flex-1 basis-40">
        <div className="truncate font-medium">
          {member.name} {isMe && <span className="text-muted-foreground">({t("common.you")})</span>}
        </div>
        <div className="truncate text-sm text-muted-foreground">{member.email}</div>
      </div>
      {canManage ? (
        <RoleSelect value={member.role} onChange={changeRole} disabled={updateRole.isPending} />
      ) : (
        <span className="text-sm text-muted-foreground">{t(`roles.${member.role}`)}</span>
      )}
      {canManage && !isMe && (
        <Button
          variant="ghost"
          size="icon"
          aria-label={t("budgetSettings.remove")}
          onClick={removeMember}
          disabled={remove.isPending}
        >
          <Trash2 />
        </Button>
      )}
    </li>
  );
}

function AddMemberForm({ budgetId }: { budgetId: string }) {
  const { t } = useTranslation();
  const add = useAddMember(budgetId);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<BudgetRole>("owner");
  const [error, setError] = useState<string>();

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const parsed = emailSchema.safeParse(email);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message);
      return;
    }
    setError(undefined);
    try {
      await add.mutateAsync({ email: parsed.data, role });
      toast.success(t("budgetSettings.memberAdded"));
      setEmail("");
    } catch (err) {
      setError(errorMessage(err, t("common.error")));
    }
  };

  return (
    <form onSubmit={onSubmit} className="grid gap-2 border-t pt-4" noValidate>
      <Label htmlFor="member-email">{t("budgetSettings.addMember")}</Label>
      <div className="flex flex-wrap gap-2">
        <Input
          id="member-email"
          type="email"
          placeholder="ola@example.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className="min-w-56 flex-1"
          aria-invalid={Boolean(error)}
        />
        <RoleSelect value={role} onChange={setRole} />
        <Button type="submit" disabled={add.isPending || !email}>
          <UserPlus /> {t("budgetSettings.addMember")}
        </Button>
      </div>
      {error ? (
        <p className="text-sm text-destructive">{error}</p>
      ) : (
        <p className="text-sm text-muted-foreground">{t("budgetSettings.addMemberHint")}</p>
      )}
    </form>
  );
}

function DangerZone({
  budgetId,
  name,
  isOwner,
  myId,
}: {
  budgetId: string;
  name: string;
  isOwner: boolean;
  myId: string;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const del = useDeleteBudget(budgetId);
  const leave = useRemoveMember(budgetId);

  const onDelete = async () => {
    try {
      await del.mutateAsync();
      toast.success(t("budgetSettings.deleted"));
      await navigate({ to: "/budgets" });
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    }
  };
  const onLeave = async () => {
    try {
      await leave.mutateAsync(myId);
      toast.success(t("budgetSettings.left"));
      await navigate({ to: "/budgets" });
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    }
  };

  return (
    <Card className="border-destructive/40">
      <CardHeader>
        <CardTitle className="text-destructive">{t("budgetSettings.dangerZone")}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-wrap gap-2">
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button variant="outline">
              <LogOut /> {t("budgetSettings.leave")}
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{t("budgetSettings.leave")}?</AlertDialogTitle>
              <AlertDialogDescription>{t("budgetSettings.leaveConfirm")}</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
              <AlertDialogAction onClick={onLeave}>{t("budgetSettings.leave")}</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
        {isOwner && (
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button variant="destructive">
                <Trash2 /> {t("budgetSettings.deleteBudget")}
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>
                  {t("budgetSettings.deleteConfirmTitle", { name })}
                </AlertDialogTitle>
                <AlertDialogDescription>{t("budgetSettings.deleteConfirm")}</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
                <AlertDialogAction
                  onClick={onDelete}
                  className="bg-destructive text-white hover:bg-destructive/90"
                >
                  {t("common.delete")}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        )}
      </CardContent>
    </Card>
  );
}

export const SETTINGS_SECTIONS = [
  "general",
  "members",
  "schedules",
  "archive",
  "data",
  "history",
] as const;
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

/**
 * All budget settings on one page (desktop), or one section of them (phone "More" menu).
 */
export function BudgetSettingsPage({
  budgetId,
  section,
}: {
  budgetId: string;
  section?: SettingsSection;
}) {
  const { t } = useTranslation();
  const { data: budget } = useSuspenseQuery(budgetQuery(budgetId));
  const { data: members } = useSuspenseQuery(membersQuery(budgetId));
  const { data: me } = useSuspenseQuery(meQuery);
  const perms = budgetPermissions(budget.role);
  const show = (part: SettingsSection) => !section || section === part;

  return (
    <>
      {section ? (
        <>
          <MobileBar
            title={
              <span className="flex min-w-0 items-center gap-1">
                <Button asChild variant="ghost" size="icon-sm" aria-label={t("more.back")}>
                  <Link to="/budgets/$budgetId/more" params={{ budgetId }}>
                    <ChevronLeft />
                  </Link>
                </Button>
                <h1 className="truncate text-base font-semibold">{t(`more.items.${section}`)}</h1>
              </span>
            }
          />
          <h1 className="mb-4 hidden text-2xl font-semibold tracking-tight md:block">
            {t(`more.items.${section}`)}
          </h1>
        </>
      ) : (
        <PageHeader
          title={t("budgetSettings.title")}
          description={t("budgetSettings.currencyFixed", { currency: budget.currency })}
          actions={
            <Button asChild variant="outline" size="sm">
              <Link to="/budgets/$budgetId/reports" params={{ budgetId }}>
                {t("nav.reports")}
              </Link>
            </Button>
          }
        />
      )}
      <div className="flat-cards-mobile grid gap-3 md:gap-6">
        {show("general") && (
          <RenameCard
            key={budget.name}
            budgetId={budgetId}
            name={budget.name}
            canEdit={perms.canManageMembers}
          />
        )}
        {show("general") && (
          <AssistantBudgetCard
            budgetId={budgetId}
            enabled={budget.assistantEnabled}
            canChange={perms.canManageMembers}
          />
        )}
        {show("members") && (
          <Card>
            <CardHeader>
              {/* The phone top bar already names the section. */}
              <CardTitle className={section ? "hidden md:block" : undefined}>
                {t("budgetSettings.members")}
              </CardTitle>
              <CardDescription>{t("budgetSettings.membersHint")}</CardDescription>
            </CardHeader>
            <CardContent>
              <ul className="divide-y">
                {members.map((m) => (
                  <MemberRow
                    key={m.userId}
                    member={m}
                    budgetId={budgetId}
                    isMe={m.userId === me?.id}
                    canManage={perms.canManageMembers}
                  />
                ))}
              </ul>
              {perms.canManageMembers && <AddMemberForm budgetId={budgetId} />}
            </CardContent>
          </Card>
        )}
        {show("data") && (
          <BudgetData
            budgetId={budgetId}
            currency={budget.currency}
            canEdit={perms.canEdit}
            canBackup={perms.canManageMembers}
          />
        )}
        {show("schedules") && (
          <ScheduledTransactions
            budgetId={budgetId}
            currency={budget.currency}
            canEdit={perms.canEdit}
          />
        )}
        {show("archive") && (
          <CategoryArchive budgetId={budgetId} canEdit={perms.canEdit} hideTitle={!!section} />
        )}
        {show("history") && <BudgetAudit budgetId={budgetId} />}
        {/* Destructive actions last, away from everyday settings. */}
        {me && show("general") && (
          <DangerZone
            budgetId={budgetId}
            name={budget.name}
            isOwner={perms.canManageMembers}
            myId={me.id}
          />
        )}
      </div>
    </>
  );
}
