import { emailSchema, type InviteDto, passwordSchema } from "@envelopr/shared";
import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Copy, KeyRound, Link2, Trash2 } from "lucide-react";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { AssistantAdminCard } from "@/components/assistant-settings";
import { FormField } from "@/components/form-field";
import { PageHeader } from "@/components/page-header";
import { ResponsiveModal } from "@/components/responsive-modal";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { UserAvatar } from "@/components/user-avatar";
import { currentLocale } from "@/i18n";
import { errorMessage } from "@/lib/api";
import {
  type AdminUserDto,
  adminInvitesQuery,
  adminUsersQuery,
  inviteLink,
  meQuery,
  useAdminDisableTwoFactor,
  useAdminResetPassword,
  useCreateInvite,
  useDeleteInvite,
} from "@/lib/queries";

async function copyToClipboard(text: string, message: string) {
  if (navigator.clipboard) {
    await navigator.clipboard.writeText(text);
  } else {
    // The Clipboard API needs HTTPS; over plain HTTP fall back to a hidden text field.
    const field = document.createElement("textarea");
    field.value = text;
    field.setAttribute("readonly", "");
    field.style.position = "fixed";
    field.style.opacity = "0";
    document.body.append(field);
    field.select();
    const copied = document.execCommand("copy");
    field.remove();
    if (!copied) throw new Error("copy_failed");
  }
  toast.success(message);
}

function ResetPasswordDialog({ user, onClose }: { user: AdminUserDto; onClose: () => void }) {
  const { t } = useTranslation();
  const reset = useAdminResetPassword();
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string>();

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const parsed = passwordSchema.safeParse(password);
    if (!parsed.success) return setError(parsed.error.issues[0]?.message);
    try {
      await reset.mutateAsync({ userId: user.id, newPassword: password });
      toast.success(t("admin.passwordReset"));
      onClose();
    } catch (err) {
      setError(errorMessage(err, t("common.error")));
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("admin.resetPasswordTitle", { name: user.name })}</DialogTitle>
          <DialogDescription>{t("admin.resetPasswordHint")}</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="grid gap-4" noValidate>
          <FormField
            id="admin-new-password"
            type="text"
            autoComplete="off"
            label={t("settings.newPassword")}
            hint={t("auth.passwordHint")}
            error={error}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoFocus
          />
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" disabled={reset.isPending}>
              {t("common.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function DisableTwoFactorDialog({ user, onClose }: { user: AdminUserDto; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const disable = useAdminDisableTwoFactor();

  async function confirm() {
    try {
      const currentUserId = qc.getQueryData(meQuery.queryKey)?.id;
      await disable.mutateAsync(user.id);
      onClose();
      toast.success(t("admin.twoFactorDisabled"));
      if (user.id === currentUserId) {
        qc.clear();
        await navigate({ to: "/login" });
      } else {
        qc.setQueryData(adminUsersQuery.queryKey, (users) =>
          users?.map((entry) =>
            entry.id === user.id ? { ...entry, twoFactorEnabled: false } : entry,
          ),
        );
        void qc.invalidateQueries({ queryKey: adminUsersQuery.queryKey });
      }
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    }
  }

  return (
    <ResponsiveModal
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("admin.disableTwoFactorTitle", { name: user.name })}
    >
      <div className="grid gap-4 pb-2">
        <p className="text-sm text-muted-foreground">{t("admin.disableTwoFactorHint")}</p>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button variant="destructive" disabled={disable.isPending} onClick={() => void confirm()}>
            {t("admin.disableTwoFactor")}
          </Button>
        </div>
      </div>
    </ResponsiveModal>
  );
}

function UsersCard() {
  const { t } = useTranslation();
  const { data: users } = useSuspenseQuery(adminUsersQuery);
  const [resetting, setResetting] = useState<AdminUserDto | null>(null);
  const [disabling, setDisabling] = useState<AdminUserDto | null>(null);
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("admin.users")}</CardTitle>
      </CardHeader>
      <CardContent>
        <ul className="divide-y">
          {users.map((u) => (
            <li key={u.id} className="flex items-center gap-3 py-3">
              <UserAvatar name={u.name} />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 font-medium">
                  <span className="truncate">{u.name}</span>
                  {u.isInstanceAdmin && <Badge variant="secondary">{t("admin.adminBadge")}</Badge>}
                </div>
                <div className="truncate text-sm text-muted-foreground">{u.email}</div>
              </div>
              {u.twoFactorEnabled && (
                <Button variant="outline" size="sm" onClick={() => setDisabling(u)}>
                  {t("admin.disableTwoFactor")}
                </Button>
              )}
              <Button variant="outline" size="sm" onClick={() => setResetting(u)}>
                <KeyRound /> <span className="hidden sm:inline">{t("admin.resetPassword")}</span>
              </Button>
            </li>
          ))}
        </ul>
        {disabling && (
          <DisableTwoFactorDialog user={disabling} onClose={() => setDisabling(null)} />
        )}
        {resetting && <ResetPasswordDialog user={resetting} onClose={() => setResetting(null)} />}
      </CardContent>
    </Card>
  );
}

function inviteStatus(invite: InviteDto, t: ReturnType<typeof useTranslation>["t"]) {
  if (invite.usedAt) return { label: t("admin.inviteUsed"), active: false };
  if (new Date(invite.expiresAt) < new Date())
    return { label: t("admin.inviteExpired"), active: false };
  const date = new Date(invite.expiresAt).toLocaleDateString(currentLocale());
  return { label: t("admin.inviteActive", { date }), active: true };
}

function InvitesCard() {
  const { t } = useTranslation();
  const { data: invites } = useSuspenseQuery(adminInvitesQuery);
  const create = useCreateInvite();
  const del = useDeleteInvite();
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string>();

  const onCreate = async (e: FormEvent) => {
    e.preventDefault();
    let lockedEmail: string | undefined;
    if (email.trim()) {
      const parsed = emailSchema.safeParse(email);
      if (!parsed.success) return setError(parsed.error.issues[0]?.message);
      lockedEmail = parsed.data;
    }
    setError(undefined);
    try {
      const invite = await create.mutateAsync({ email: lockedEmail });
      setEmail("");
      await copyToClipboard(inviteLink(invite.token), t("admin.inviteCreated")).catch(() =>
        toast.success(t("admin.inviteCreated")),
      );
    } catch (err) {
      setError(errorMessage(err, t("common.error")));
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("admin.invites")}</CardTitle>
        <CardDescription>{t("admin.invitesHint")}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        <form onSubmit={onCreate} className="grid gap-2" noValidate>
          <div className="flex flex-wrap gap-2">
            <Input
              type="email"
              placeholder={t("admin.inviteEmailOptional")}
              aria-label={t("admin.inviteEmailOptional")}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="min-w-64 flex-1"
            />
            <Button type="submit" disabled={create.isPending}>
              <Link2 /> {t("admin.createInvite")}
            </Button>
          </div>
          {error && <p className="text-sm text-destructive">{error}</p>}
        </form>
        {invites.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("admin.noInvites")}</p>
        ) : (
          <ul className="divide-y">
            {invites.map((invite) => {
              const status = inviteStatus(invite, t);
              return (
                <li key={invite.id} className="flex flex-wrap items-center gap-3 py-3">
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-mono text-xs">{inviteLink(invite.token)}</div>
                    <div className="text-sm text-muted-foreground">
                      {invite.email ?? "—"} · {status.label}
                    </div>
                  </div>
                  {status.active && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        void copyToClipboard(inviteLink(invite.token), t("common.copied"))
                      }
                    >
                      <Copy /> {t("common.copy")}
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={t("common.delete")}
                    onClick={() =>
                      del.mutate(invite.id, { onSuccess: () => toast(t("admin.inviteDeleted")) })
                    }
                  >
                    <Trash2 />
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

export function AdminPage() {
  const { t } = useTranslation();
  return (
    <>
      <PageHeader title={t("admin.title")} />
      <div className="grid gap-6">
        <InvitesCard />
        <UsersCard />
        <AssistantAdminCard />
      </div>
    </>
  );
}
