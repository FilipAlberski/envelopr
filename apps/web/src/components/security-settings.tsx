import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { FormField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { authClient } from "@/lib/auth-client";
import { meQuery } from "@/lib/queries";

export function SecuritySettings({ enabled }: { enabled: boolean }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [password, setPassword] = useState("");
  const [setup, setSetup] = useState<{ totpURI: string; backupCodes: string[] }>();
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const webAuthn = window.isSecureContext && typeof window.PublicKeyCredential !== "undefined";
  const passkeyQuery = useQuery({
    queryKey: ["passkeys"],
    enabled: webAuthn,
    queryFn: async () => {
      const { passkeys } = await import("@/lib/security-client");
      const result = await passkeys.passkey.listUserPasskeys();
      if (result.error) throw result.error;
      return result.data;
    },
  });
  const changePasskey = useMutation({
    mutationFn: async (id?: string) => {
      const { passkeys } = await import("@/lib/security-client");
      const result = id
        ? await passkeys.passkey.deletePasskey({ id })
        : await passkeys.passkey.addPasskey();
      if (result.error) throw result.error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["passkeys"] }),
    onError: () => toast.error(t("security.passkeyError")),
  });

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (setup) {
        await authClient.verifySecondFactor(code.trim(), false);
        setRecoveryCodes(setup.backupCodes);
        setSetup(undefined);
        setCode("");
      } else if (enabled) {
        await authClient.disableTotp(password);
        setRecoveryCodes(undefined);
      } else {
        setSetup(await authClient.enableTotp(password));
      }
      setPassword("");
      await qc.invalidateQueries({ queryKey: meQuery.queryKey });
    } catch {
      setError(t(setup ? "security.invalidCode" : "security.configurationError"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>{t("security.passkeys")}</CardTitle>
          <CardDescription>
            {t(webAuthn ? "security.passkeyHint" : "security.passkeyUnsupported")}
          </CardDescription>
        </CardHeader>
        {webAuthn && (
          <CardContent className="grid gap-3">
            {passkeyQuery.isError && <p role="alert">{t("security.passkeyError")}</p>}
            {(passkeyQuery.data ?? []).map(({ id, name }) => (
              <div key={id} className="flex items-center justify-between gap-2">
                <span>{name || t("security.passkey")}</span>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={changePasskey.isPending}
                  onClick={() => changePasskey.mutate(id)}
                >
                  {t("common.delete")}
                </Button>
              </div>
            ))}
            <Button
              variant="outline"
              className="w-fit"
              disabled={changePasskey.isPending}
              onClick={() => changePasskey.mutate(undefined)}
            >
              {t("security.addPasskey")}
            </Button>
          </CardContent>
        )}
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>{t("security.totp")}</CardTitle>
          <CardDescription>{t(enabled ? "security.enabled" : "security.totpHint")}</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          <form className="grid max-w-md gap-3" onSubmit={submit}>
            {setup ? (
              <>
                <p className="text-sm">{t("security.setupHint")}</p>
                <code className="break-all rounded bg-muted p-2 select-all">
                  {new URL(setup.totpURI).searchParams.get("secret")}
                </code>
                <FormField
                  id="setup-totp-code"
                  label={t("security.code")}
                  autoComplete="one-time-code"
                  inputMode="numeric"
                  value={code}
                  onChange={(event) => setCode(event.target.value)}
                />
              </>
            ) : (
              <FormField
                id="totp-password"
                label={t("settings.currentPassword")}
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            )}
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            {setup && (
              <Button
                type="button"
                variant="ghost"
                className="w-fit"
                disabled={busy}
                onClick={() => {
                  setSetup(undefined);
                  setCode("");
                  setError("");
                }}
              >
                {t("common.cancel")}
              </Button>
            )}
            <Button
              type="submit"
              variant="outline"
              className="w-fit"
              disabled={busy || (setup ? !code.trim() : !password)}
            >
              {t(setup ? "security.verify" : enabled ? "security.disable" : "security.enable")}
            </Button>
          </form>
          {recoveryCodes && (
            <section className="grid gap-2 rounded border p-3">
              <h3 className="font-medium">{t("security.recoveryCodes")}</h3>
              <p className="text-sm">{t("security.recoveryHint")}</p>
              <ul className="grid grid-cols-2 gap-1 font-mono text-sm sm:grid-cols-3">
                {recoveryCodes.map((value) => (
                  <li key={value}>{value}</li>
                ))}
              </ul>
              <Button
                className="w-fit"
                variant="outline"
                onClick={() => setRecoveryCodes(undefined)}
              >
                {t("security.savedCodes")}
              </Button>
            </section>
          )}
        </CardContent>
      </Card>
    </>
  );
}
