import {
  ASSISTANT_PRESETS,
  type AssistantConfigDto,
  type AssistantEffort,
  type AssistantProvider,
  assistantConfigSchema,
} from "@envelopr/shared";
import { useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { PlugZap, Trash2 } from "lucide-react";
import { type FormEvent, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { FormField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { errorMessage } from "@/lib/api";
import {
  adminAssistantQuery,
  assistantStatusQuery,
  useBudgetAssistantToggle,
  useRemoveAssistantConfig,
  useSaveAssistantConfig,
  useTestAssistant,
} from "@/lib/queries";

type Form = {
  enabled: boolean;
  provider: AssistantProvider;
  baseUrl: string;
  model: string;
  apiKey: string;
  effort: AssistantEffort | "";
  vision: {
    enabled: boolean;
    provider: AssistantProvider;
    baseUrl: string;
    model: string;
    apiKey: string;
  };
};

const toForm = (config: AssistantConfigDto): Form => ({
  vision: {
    enabled: config.vision.enabled,
    provider: config.vision.provider,
    baseUrl: config.vision.baseUrl ?? "",
    model: config.vision.model,
    apiKey: "",
  },
  enabled: config.enabled,
  provider: config.provider,
  baseUrl: config.baseUrl ?? "",
  model: config.model,
  apiKey: "",
  effort: config.effort ?? "",
});

/** Instance admin: connect Claude or an OpenAI-compatible provider. */
export function AssistantAdminCard() {
  const { t } = useTranslation();
  const { data: config } = useSuspenseQuery(adminAssistantQuery);
  const save = useSaveAssistantConfig();
  const test = useTestAssistant();
  const remove = useRemoveAssistantConfig();
  const [form, setForm] = useState<Form>(() => toForm(config));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const ids = {
    enabled: useId(),
    provider: useId(),
    effort: useId(),
    visionEnabled: useId(),
    visionProvider: useId(),
  };
  const set = <K extends keyof Form>(key: K, value: Form[K]) =>
    setForm((current) => ({ ...current, [key]: value }));
  const setVision = <K extends keyof Form["vision"]>(key: K, value: Form["vision"][K]) =>
    setForm((current) => ({ ...current, vision: { ...current.vision, [key]: value } }));
  // Without its own key the photo model uses the chat key, but only on the same service.
  const sharesKey =
    form.vision.provider === form.provider && form.vision.baseUrl.trim() === form.baseUrl.trim();

  function applyVisionPreset(preset: "claudeHaiku" | "opencodeGoVision") {
    const { provider, baseUrl, model } = ASSISTANT_PRESETS[preset];
    setForm((current) => ({
      ...current,
      vision: { ...current.vision, provider, baseUrl: baseUrl ?? "", model },
    }));
    setErrors({});
  }

  function applyPreset(preset: keyof typeof ASSISTANT_PRESETS) {
    const { provider, baseUrl, model } = ASSISTANT_PRESETS[preset];
    setForm((current) => ({ ...current, provider, baseUrl: baseUrl ?? "", model }));
    setErrors({});
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const parsed = assistantConfigSchema.safeParse({
      enabled: form.enabled,
      provider: form.provider,
      baseUrl: form.baseUrl.trim() || null,
      model: form.model,
      apiKey: form.apiKey.trim() || null,
      effort: form.effort || null,
      vision: {
        enabled: form.vision.enabled,
        provider: form.vision.provider,
        baseUrl: form.vision.baseUrl.trim() || null,
        model: form.vision.model,
        apiKey: form.vision.apiKey.trim() || null,
      },
    });
    if (!parsed.success) {
      setErrors(Object.fromEntries(parsed.error.issues.map((i) => [i.path.join("."), i.message])));
      return;
    }
    setErrors({});
    try {
      const saved = await save.mutateAsync(parsed.data);
      setForm(toForm(saved));
      toast.success(t("assistant.admin.saved"));
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    }
  }

  async function onTest() {
    try {
      const result = await test.mutateAsync();
      toast.success(t("assistant.admin.testOk", { reply: result.reply || "—" }));
      if (result.photos?.ok) {
        toast.success(t("assistant.admin.photosOk", { reply: result.photos.message || "—" }));
      } else if (result.photos) {
        toast.error(t("assistant.admin.photosFailed", { message: result.photos.message }));
      }
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    }
  }

  async function onRemove() {
    try {
      await remove.mutateAsync();
      setForm(
        toForm({
          ...config,
          enabled: false,
          apiKeyHint: null,
          vision: { ...config.vision, apiKeyHint: null },
        }),
      );
      toast(t("assistant.admin.removed"));
    } catch (err) {
      toast.error(errorMessage(err, t("common.error")));
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("assistant.admin.title")}</CardTitle>
        <CardDescription>{t("assistant.admin.hint")}</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={onSubmit} className="grid gap-4" noValidate>
          <div className="flex items-center gap-2">
            <Checkbox
              id={ids.enabled}
              checked={form.enabled}
              onCheckedChange={(checked) => set("enabled", checked === true)}
            />
            <Label htmlFor={ids.enabled}>{t("assistant.admin.enabled")}</Label>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm text-muted-foreground">{t("assistant.admin.presets")}:</span>
            <Button type="button" variant="outline" size="sm" onClick={() => applyPreset("claude")}>
              Claude
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => applyPreset("opencodeGo")}
            >
              OpenCode Go
            </Button>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label htmlFor={ids.provider}>{t("assistant.admin.provider")}</Label>
              <NativeSelect
                id={ids.provider}
                value={form.provider}
                onChange={(e) => set("provider", e.target.value as AssistantProvider)}
              >
                <option value="anthropic">{t("assistant.admin.providers.anthropic")}</option>
                <option value="openai">{t("assistant.admin.providers.openai")}</option>
              </NativeSelect>
            </div>
            <FormField
              id="assistant-model"
              label={t("assistant.admin.model")}
              value={form.model}
              onChange={(e) => set("model", e.target.value)}
              error={errors.model}
              autoComplete="off"
            />
          </div>
          <FormField
            id="assistant-base-url"
            label={t("assistant.admin.baseUrl")}
            type="url"
            inputMode="url"
            placeholder={form.provider === "anthropic" ? "https://api.anthropic.com" : undefined}
            value={form.baseUrl}
            onChange={(e) => set("baseUrl", e.target.value)}
            error={errors.baseUrl}
            hint={
              form.provider === "anthropic"
                ? t("assistant.admin.baseUrlHintAnthropic")
                : t("assistant.admin.baseUrlHintOpenai")
            }
            autoComplete="off"
          />
          <FormField
            id="assistant-api-key"
            label={t("assistant.admin.apiKey")}
            type="password"
            autoComplete="off"
            value={form.apiKey}
            onChange={(e) => set("apiKey", e.target.value)}
            error={errors.apiKey}
            hint={
              <>
                {config.apiKeyHint
                  ? t("assistant.admin.apiKeyStored", { hint: config.apiKeyHint })
                  : t("assistant.admin.apiKeyMissing")}{" "}
                {form.provider === "anthropic" && t("assistant.admin.subscriptionNote")}
              </>
            }
          />
          <div className="grid gap-1.5 sm:max-w-xs">
            <Label htmlFor={ids.effort}>{t("assistant.admin.effort")}</Label>
            <NativeSelect
              id={ids.effort}
              value={form.effort}
              onChange={(e) => set("effort", e.target.value as Form["effort"])}
            >
              <option value="">{t("assistant.admin.efforts.default")}</option>
              <option value="low">{t("assistant.admin.efforts.low")}</option>
              <option value="medium">{t("assistant.admin.efforts.medium")}</option>
              <option value="high">{t("assistant.admin.efforts.high")}</option>
            </NativeSelect>
          </div>
          <fieldset className="grid gap-4 rounded-lg border p-3 sm:p-4">
            <legend className="px-1 text-sm font-semibold">
              {t("assistant.admin.photosTitle")}
            </legend>
            <p className="-mt-2 text-sm text-muted-foreground">{t("assistant.admin.photosHint")}</p>
            <div className="flex items-center gap-2">
              <Checkbox
                id={ids.visionEnabled}
                checked={form.vision.enabled}
                onCheckedChange={(checked) => setVision("enabled", checked === true)}
              />
              <Label htmlFor={ids.visionEnabled}>{t("assistant.admin.photosEnabled")}</Label>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm text-muted-foreground">{t("assistant.admin.presets")}:</span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => applyVisionPreset("claudeHaiku")}
              >
                Claude Haiku
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => applyVisionPreset("opencodeGoVision")}
              >
                OpenCode Go (Kimi K3)
              </Button>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="grid gap-1.5">
                <Label htmlFor={ids.visionProvider}>{t("assistant.admin.photosProvider")}</Label>
                <NativeSelect
                  id={ids.visionProvider}
                  value={form.vision.provider}
                  onChange={(e) => setVision("provider", e.target.value as AssistantProvider)}
                >
                  <option value="anthropic">{t("assistant.admin.providers.anthropic")}</option>
                  <option value="openai">{t("assistant.admin.providers.openai")}</option>
                </NativeSelect>
              </div>
              <FormField
                id="assistant-vision-model"
                label={t("assistant.admin.photosModel")}
                value={form.vision.model}
                onChange={(e) => setVision("model", e.target.value)}
                error={errors["vision.model"]}
                autoComplete="off"
              />
            </div>
            <FormField
              id="assistant-vision-base-url"
              label={t("assistant.admin.photosBaseUrl")}
              type="url"
              inputMode="url"
              value={form.vision.baseUrl}
              onChange={(e) => setVision("baseUrl", e.target.value)}
              error={errors["vision.baseUrl"]}
              hint={
                form.vision.provider === "anthropic"
                  ? t("assistant.admin.baseUrlHintAnthropic")
                  : t("assistant.admin.baseUrlHintOpenai")
              }
              autoComplete="off"
            />
            <FormField
              id="assistant-vision-api-key"
              label={t("assistant.admin.photosApiKey")}
              type="password"
              autoComplete="off"
              value={form.vision.apiKey}
              onChange={(e) => setVision("apiKey", e.target.value)}
              hint={
                config.vision.apiKeyHint
                  ? t("assistant.admin.apiKeyStored", { hint: config.vision.apiKeyHint })
                  : sharesKey
                    ? t("assistant.admin.photosSharesKey")
                    : t("assistant.admin.photosNeedsKey")
              }
            />
          </fieldset>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={save.isPending}>
              {t("common.save")}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={test.isPending || !config.apiKeyHint}
              onClick={() => void onTest()}
            >
              <PlugZap />{" "}
              {test.isPending ? t("assistant.admin.testing") : t("assistant.admin.test")}
            </Button>
            {config.updatedAt && (
              <Button
                type="button"
                variant="ghost"
                className="sm:ml-auto"
                disabled={remove.isPending}
                onClick={() => void onRemove()}
              >
                <Trash2 /> {t("assistant.admin.remove")}
              </Button>
            )}
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

/** Budget settings: the owner decides whether the assistant may read this budget. */
export function AssistantBudgetCard({
  budgetId,
  enabled,
  canChange,
}: {
  budgetId: string;
  enabled: boolean;
  canChange: boolean;
}) {
  const { t } = useTranslation();
  const id = useId();
  const toggle = useBudgetAssistantToggle(budgetId);
  const { data: status } = useQuery(assistantStatusQuery(budgetId));

  // Optimistic: the box flips at once and flips back if saving fails.
  const [checked, setChecked] = useState(enabled);
  async function onChange(next: boolean) {
    setChecked(next);
    try {
      await toggle.mutateAsync(next);
      toast.success(next ? t("assistant.budgetEnabled") : t("assistant.budgetDisabledToast"));
    } catch (err) {
      setChecked(!next);
      toast.error(errorMessage(err, t("common.error")));
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("assistant.budgetCard")}</CardTitle>
        <CardDescription>{t("assistant.budgetCardHint")}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-2">
        <div className="flex items-center gap-2">
          <Checkbox
            id={id}
            checked={checked}
            disabled={!canChange || toggle.isPending}
            onCheckedChange={(checked) => void onChange(checked === true)}
          />
          <Label htmlFor={id}>{t("assistant.budgetToggle")}</Label>
        </div>
        {!canChange && (
          <p className="text-sm text-muted-foreground">{t("assistant.budgetToggleOwnerOnly")}</p>
        )}
        {status && !status.configured && (
          <p className="text-sm text-muted-foreground">{t("assistant.instanceOff")}</p>
        )}
      </CardContent>
    </Card>
  );
}
