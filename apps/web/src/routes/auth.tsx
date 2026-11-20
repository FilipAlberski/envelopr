import { emailSchema, nameSchema, passwordSchema } from "@envelopr/shared";
import { zodResolver } from "@hookform/resolvers/zod";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { z } from "zod";
import { AuthLayout } from "@/components/auth-layout";
import { FormField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { ApiError, errorMessage } from "@/lib/api";
import { authClient } from "@/lib/auth-client";
import { inviteQuery, meQuery, useRegister } from "@/lib/queries";

// ---------------------------------------------------------------------------
// Login
// ---------------------------------------------------------------------------

const loginForm = z.object({
  email: emailSchema,
  password: z.string().min(1, "Podaj hasło"),
});

export function LoginPage({ redirectTo }: { redirectTo?: string }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const form = useForm<z.input<typeof loginForm>>({
    resolver: zodResolver(loginForm),
    defaultValues: { email: "", password: "" },
  });

  const [secondFactor, setSecondFactor] = useState(false);
  const [recovery, setRecovery] = useState(false);
  const [code, setCode] = useState("");
  const [pending, setPending] = useState(false);
  const [factorError, setFactorError] = useState(false);

  async function finishLogin() {
    await qc.fetchQuery({ ...meQuery, staleTime: 0 });
    if (redirectTo?.startsWith("/") && !redirectTo.startsWith("//") && !redirectTo.includes("\\")) {
      await navigate({ href: redirectTo });
    } else {
      await navigate({ to: "/" });
    }
  }

  const onSubmit = form.handleSubmit(async ({ email, password }) => {
    try {
      const result = await authClient.signIn({ email, password, rememberMe: true });
      if (result.twoFactorRedirect) {
        form.resetField("password");
        setSecondFactor(true);
        return;
      }
      await finishLogin();
    } catch (err) {
      form.setError("root", {
        message:
          err instanceof ApiError && err.status === 401
            ? t("auth.invalidCredentials")
            : errorMessage(err, t("common.error")),
      });
    }
  });

  async function verify(event: FormEvent) {
    event.preventDefault();
    setPending(true);
    setFactorError(false);
    try {
      await authClient.verifySecondFactor(code.trim(), recovery);
      await finishLogin();
    } catch {
      setFactorError(true);
    } finally {
      setPending(false);
    }
  }

  async function signInWithPasskey() {
    setPending(true);
    try {
      const { passkeys } = await import("@/lib/security-client");
      const result = await passkeys.signIn.passkey();
      if (result.error) throw result.error;
      await finishLogin();
    } catch {
      form.setError("root", { message: t("security.passkeyError") });
    } finally {
      setPending(false);
    }
  }

  if (secondFactor) {
    return (
      <AuthLayout title={t("security.totp")}>
        <form onSubmit={verify} className="grid gap-4">
          <FormField
            id="verify-login-code"
            label={t(recovery ? "security.recoveryCode" : "security.code")}
            value={code}
            autoFocus
            autoComplete="one-time-code"
            inputMode={recovery ? "text" : "numeric"}
            onChange={(event) => setCode(event.target.value)}
            error={factorError ? t("security.invalidCode") : undefined}
          />
          <Button type="submit" disabled={pending || !code.trim()}>
            {t("security.verify")}
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={() => {
              setRecovery((value) => !value);
              setCode("");
              setFactorError(false);
            }}
          >
            {t(recovery ? "security.useAuthenticator" : "security.useRecovery")}
          </Button>
          <Button
            type="button"
            variant="ghost"
            disabled={pending}
            onClick={() => {
              setSecondFactor(false);
              setCode("");
              setRecovery(false);
              setFactorError(false);
            }}
          >
            {t("common.cancel")}
          </Button>
        </form>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout title={t("auth.loginTitle")} description={t("auth.loginSubtitle")}>
      <form onSubmit={onSubmit} className="grid gap-4" noValidate>
        <FormField
          id="email"
          type="email"
          autoComplete="username"
          label={t("common.email")}
          autoFocus
          error={form.formState.errors.email?.message}
          {...form.register("email")}
        />
        <FormField
          id="password"
          type="password"
          autoComplete="current-password"
          label={t("common.password")}
          error={form.formState.errors.password?.message}
          {...form.register("password")}
        />
        {form.formState.errors.root && (
          <p role="alert" className="text-sm text-destructive">
            {form.formState.errors.root.message}
          </p>
        )}
        <Button type="submit" disabled={pending || form.formState.isSubmitting} className="w-full">
          {t("auth.login")}
        </Button>
        {window.isSecureContext && typeof window.PublicKeyCredential !== "undefined" && (
          <Button
            type="button"
            variant="outline"
            disabled={pending || form.formState.isSubmitting}
            onClick={() => void signInWithPasskey()}
          >
            {t("security.passkeyLogin")}
          </Button>
        )}
      </form>
    </AuthLayout>
  );
}

// ---------------------------------------------------------------------------
// Registration: first-run setup or invite
// ---------------------------------------------------------------------------

const registerForm = z.object({
  name: nameSchema,
  email: emailSchema,
  password: passwordSchema,
});

function RegisterForm({
  inviteToken,
  lockedEmail,
  submitLabel,
}: {
  inviteToken?: string;
  lockedEmail?: string | null;
  submitLabel: string;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const register = useRegister();
  const form = useForm<z.input<typeof registerForm>>({
    resolver: zodResolver(registerForm),
    defaultValues: { name: "", email: lockedEmail ?? "", password: "" },
  });

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      await register.mutateAsync({ ...values, inviteToken });
      await navigate({ to: "/" });
    } catch (err) {
      form.setError("root", { message: errorMessage(err, t("common.error")) });
    }
  });

  return (
    <form onSubmit={onSubmit} className="grid gap-4" noValidate>
      <FormField
        id="name"
        autoComplete="given-name"
        label={t("common.name")}
        autoFocus
        error={form.formState.errors.name?.message}
        {...form.register("name")}
      />
      <FormField
        id="email"
        type="email"
        autoComplete="username"
        label={t("common.email")}
        readOnly={Boolean(lockedEmail)}
        error={form.formState.errors.email?.message}
        {...form.register("email")}
      />
      <FormField
        id="password"
        type="password"
        autoComplete="new-password"
        label={t("common.password")}
        hint={t("auth.passwordHint")}
        error={form.formState.errors.password?.message}
        {...form.register("password")}
      />
      {form.formState.errors.root && (
        <p role="alert" className="text-sm text-destructive">
          {form.formState.errors.root.message}
        </p>
      )}
      <Button type="submit" disabled={register.isPending} className="w-full">
        {submitLabel}
      </Button>
    </form>
  );
}

export function SetupPage() {
  const { t } = useTranslation();
  return (
    <AuthLayout title={t("auth.setupTitle")} description={t("auth.setupSubtitle")}>
      <RegisterForm submitLabel={t("auth.setupSubmit")} />
    </AuthLayout>
  );
}

export function RegisterPage({ invite }: { invite?: string }) {
  const { t } = useTranslation();
  const check = useQuery({ ...inviteQuery(invite ?? ""), enabled: Boolean(invite) });
  const footer = <Link to="/login">{t("auth.haveAccount")}</Link>;

  if (!invite || (check.data && !check.data.valid)) {
    return (
      <AuthLayout title={t("auth.registerTitle")} footer={footer}>
        <p className="text-sm text-muted-foreground">
          {invite ? t("auth.inviteInvalid") : t("auth.inviteOnly")}
        </p>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      title={t("auth.registerTitle")}
      description={t("auth.registerSubtitle")}
      footer={footer}
    >
      {check.isPending ? (
        <p className="text-sm text-muted-foreground">{t("common.loading")}</p>
      ) : (
        <RegisterForm
          inviteToken={invite}
          lockedEmail={check.data?.email}
          submitLabel={t("auth.registerSubmit")}
        />
      )}
    </AuthLayout>
  );
}
