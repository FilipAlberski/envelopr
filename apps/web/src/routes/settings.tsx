import { passwordSchema } from "@envelopr/shared";
import { useSuspenseQuery } from "@tanstack/react-query";
import { LogOut, Monitor, Moon, PencilLine, Sparkles, Sun } from "lucide-react";
import { useTheme } from "next-themes";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { FormField } from "@/components/form-field";
import { PageHeader } from "@/components/page-header";
import { SecuritySettings } from "@/components/security-settings";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { UserAvatar } from "@/components/user-avatar";
import { useLogout } from "@/components/user-menu";
import { LANGUAGES, type Language, setLanguage } from "@/i18n";
import { errorMessage } from "@/lib/api";
import { authClient } from "@/lib/auth-client";
import { setPlusAction, usePlusAction } from "@/lib/plus-action";
import { meQuery } from "@/lib/queries";
import { cn } from "@/lib/utils";

function ChangePasswordCard() {
  const { t } = useTranslation();
  const [currentPassword, setCurrent] = useState("");
  const [newPassword, setNew] = useState("");
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const parsed = passwordSchema.safeParse(newPassword);
    if (!parsed.success) return setError(parsed.error.issues[0]?.message);
    setError(undefined);
    setPending(true);
    try {
      await authClient.changePassword({ currentPassword, newPassword, revokeOtherSessions: true });
    } catch (err) {
      return setError(errorMessage(err, t("common.error")));
    } finally {
      setPending(false);
    }
    setCurrent("");
    setNew("");
    toast.success(t("settings.passwordChanged"));
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("settings.changePassword")}</CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={onSubmit} className="grid max-w-sm gap-4" noValidate>
          <FormField
            id="current-password"
            type="password"
            autoComplete="current-password"
            label={t("settings.currentPassword")}
            value={currentPassword}
            onChange={(e) => setCurrent(e.target.value)}
          />
          <FormField
            id="new-password"
            type="password"
            autoComplete="new-password"
            label={t("settings.newPassword")}
            hint={t("auth.passwordHint")}
            error={error}
            value={newPassword}
            onChange={(e) => setNew(e.target.value)}
          />
          <Button
            type="submit"
            disabled={pending || !currentPassword || !newPassword}
            className="w-fit"
          >
            {t("settings.changePassword")}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

function AppearanceCard() {
  const { t, i18n } = useTranslation();
  const { theme = "system", setTheme } = useTheme();
  const themes = [
    { value: "light", label: t("settings.themeLight"), icon: Sun },
    { value: "dark", label: t("settings.themeDark"), icon: Moon },
    { value: "system", label: t("settings.themeSystem"), icon: Monitor },
  ];
  const plusAction = usePlusAction();
  const plusActions = [
    { value: "ai", label: t("settings.plusActionAi"), icon: Sparkles },
    { value: "manual", label: t("settings.plusActionManual"), icon: PencilLine },
  ] as const;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("settings.appearance")}</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-5">
        <div className="grid gap-2">
          <Label>{t("settings.theme")}</Label>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t("settings.theme")}>
            {themes.map(({ value, label, icon: Icon }) => (
              <Button
                key={value}
                type="button"
                role="radio"
                aria-checked={theme === value}
                variant="outline"
                className={cn(theme === value && "border-primary bg-primary/10")}
                onClick={() => setTheme(value)}
              >
                <Icon /> {label}
              </Button>
            ))}
          </div>
        </div>
        <div className="grid gap-2">
          <Label>{t("settings.plusAction")}</Label>
          <div
            className="flex flex-wrap gap-2"
            role="radiogroup"
            aria-label={t("settings.plusAction")}
          >
            {plusActions.map(({ value, label, icon: Icon }) => (
              <Button
                key={value}
                type="button"
                role="radio"
                aria-checked={plusAction === value}
                variant="outline"
                className={cn(plusAction === value && "border-primary bg-primary/10")}
                onClick={() => setPlusAction(value)}
              >
                <Icon /> {label}
              </Button>
            ))}
          </div>
          <p className="text-sm text-muted-foreground">{t("settings.plusActionHint")}</p>
        </div>
        <div className="grid gap-2">
          <Label htmlFor="language">{t("settings.language")}</Label>
          <Select value={i18n.language} onValueChange={(v) => setLanguage(v as Language)}>
            <SelectTrigger id="language" className="w-48">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {LANGUAGES.map((l) => (
                <SelectItem key={l.code} value={l.code}>
                  {l.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </CardContent>
    </Card>
  );
}

export function SettingsPage() {
  const { t } = useTranslation();
  const { data: me } = useSuspenseQuery(meQuery);
  const logout = useLogout();
  if (!me) return null;
  return (
    <>
      <PageHeader title={t("settings.title")} />
      <div className="grid gap-6">
        <Card>
          <CardHeader>
            <CardTitle>{t("settings.profile")}</CardTitle>
          </CardHeader>
          <CardContent className="flex items-center gap-3">
            <UserAvatar name={me.name} className="size-12 text-base" />
            <div>
              <div className="font-medium">{me.name}</div>
              <div className="text-sm text-muted-foreground">{me.email}</div>
            </div>
          </CardContent>
        </Card>
        <AppearanceCard />
        <ChangePasswordCard />
        <SecuritySettings key={me.id} enabled={Boolean(me.twoFactorEnabled)} />
        <Card>
          <CardHeader>
            <CardTitle>{t("settings.session")}</CardTitle>
            <CardDescription>{t("settings.logoutHint")}</CardDescription>
          </CardHeader>
          <CardContent>
            <Button variant="outline" onClick={() => void logout()}>
              <LogOut /> {t("auth.logout")}
            </Button>
          </CardContent>
        </Card>
      </div>
    </>
  );
}
