import { emailSchema, nameSchema, passwordSchema } from "@envelopr/shared";
import { zodResolver } from "@hookform/resolvers/zod";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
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

  const onSubmit = form.handleSubmit(async ({ email, password }) => {
    try {
      await authClient.signIn({ email, password, rememberMe: true });
    } catch (err) {
      form.setError("root", {
        message:
          err instanceof ApiError && err.status === 401
            ? t("auth.invalidCredentials")
            : errorMessage(err, t("common.error")),
      });
      return;
    }
    // Fetch (not just invalidate) so the router guard sees the fresh session.
    await qc.fetchQuery({ ...meQuery, staleTime: 0 });
    // Only follow same-app relative redirects.
    if (redirectTo?.startsWith("/") && !redirectTo.startsWith("//")) {
      await navigate({ href: redirectTo });
    } else {
      await navigate({ to: "/" });
    }
  });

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
        <Button type="submit" disabled={form.formState.isSubmitting} className="w-full">
          {t("auth.login")}
        </Button>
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
