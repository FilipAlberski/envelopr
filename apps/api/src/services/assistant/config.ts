import {
  ASSISTANT_EFFORTS,
  ASSISTANT_PRESETS,
  ASSISTANT_PROVIDERS,
  type AssistantConfigDto,
  type AssistantConfigInput,
  type AssistantEffort,
  type AssistantProvider,
} from "@envelopr/shared";
import { eq } from "drizzle-orm";
import type { DbOrTx } from "../../db/index.ts";
import { instanceSettings } from "../../db/schema.ts";
import { createSecretBox } from "../../lib/secret-box.ts";
import type { ModelConfig } from "./providers.ts";

const KEY = "assistant";

type Resolved =
  | { ok: true; config: ModelConfig }
  | { ok: false; reason: "disabled" | "no_key" | "bad_key" };

interface StoredVision {
  enabled: boolean;
  provider: AssistantProvider;
  baseUrl: string | null;
  model: string;
  /** Own key (encrypted); null = use the chat key when the provider and address match. */
  apiKey: string | null;
  apiKeyHint: string | null;
}

interface StoredConfig {
  vision: StoredVision;
  enabled: boolean;
  provider: AssistantProvider;
  baseUrl: string | null;
  model: string;
  effort: AssistantEffort | null;
  /** Encrypted with a key derived from AUTH_SECRET (see secret-box.ts). */
  apiKey: string | null;
  apiKeyHint: string | null;
}

const VISION_DEFAULTS: StoredVision = {
  enabled: true,
  provider: ASSISTANT_PRESETS.claudeHaiku.provider,
  baseUrl: null,
  model: ASSISTANT_PRESETS.claudeHaiku.model,
  apiKey: null,
  apiKeyHint: null,
};

const DEFAULTS: StoredConfig = {
  vision: VISION_DEFAULTS,
  enabled: false,
  provider: ASSISTANT_PRESETS.claude.provider,
  baseUrl: null,
  model: ASSISTANT_PRESETS.claude.model,
  effort: null,
  apiKey: null,
  apiKeyHint: null,
};

const text = (v: unknown) => (typeof v === "string" && v ? v : null);
const providerOf = (v: unknown) => ASSISTANT_PROVIDERS.find((p) => p === v);

function parseVision(value: unknown): StoredVision {
  if (!value || typeof value !== "object") return VISION_DEFAULTS;
  const v = value as Record<string, unknown>;
  return {
    enabled: v.enabled !== false,
    provider: providerOf(v.provider) ?? VISION_DEFAULTS.provider,
    baseUrl: text(v.baseUrl),
    model: text(v.model) ?? VISION_DEFAULTS.model,
    apiKey: text(v.apiKey),
    apiKeyHint: text(v.apiKeyHint),
  };
}

function parseStored(value: Record<string, unknown>): StoredConfig {
  const provider = providerOf(value.provider) ?? DEFAULTS.provider;
  return {
    vision: parseVision(value.vision),
    enabled: value.enabled === true,
    provider,
    baseUrl: text(value.baseUrl),
    model: text(value.model) ?? DEFAULTS.model,
    effort: ASSISTANT_EFFORTS.find((e) => e === value.effort) ?? null,
    apiKey: text(value.apiKey),
    apiKeyHint: text(value.apiKeyHint),
  };
}

export function createAssistantConfigStore(db: DbOrTx, secret: string) {
  const box = createSecretBox(secret, "assistant-api-key");

  async function load(
    executor: DbOrTx = db,
  ): Promise<{ config: StoredConfig; updatedAt: Date | null }> {
    const [row] = await executor
      .select()
      .from(instanceSettings)
      .where(eq(instanceSettings.key, KEY));
    return row
      ? { config: parseStored(row.value), updatedAt: row.updatedAt }
      : { config: DEFAULTS, updatedAt: null };
  }

  function toDto(config: StoredConfig, updatedAt: Date | null): AssistantConfigDto {
    return {
      enabled: config.enabled,
      provider: config.provider,
      baseUrl: config.baseUrl,
      model: config.model,
      effort: config.effort,
      apiKeyHint: config.apiKey ? config.apiKeyHint : null,
      vision: {
        enabled: config.vision.enabled,
        provider: config.vision.provider,
        baseUrl: config.vision.baseUrl,
        model: config.vision.model,
        apiKeyHint: config.vision.apiKey ? config.vision.apiKeyHint : null,
      },
      updatedAt: updatedAt?.toISOString() ?? null,
    };
  }

  return {
    async get(): Promise<AssistantConfigDto> {
      const { config, updatedAt } = await load();
      return toDto(config, updatedAt);
    },

    async save(tx: DbOrTx, input: AssistantConfigInput, userId: string) {
      // Read inside the transaction: PGlite has a single connection.
      const { config: current } = await load(tx);
      const apiKey = input.apiKey ? box.seal(input.apiKey) : current.apiKey;
      const vision = input.vision ?? current.vision;
      const visionKey = input.vision?.apiKey;
      const next: StoredConfig = {
        vision: {
          enabled: vision.enabled,
          provider: vision.provider,
          baseUrl: vision.baseUrl ?? null,
          model: vision.model,
          apiKey: visionKey ? box.seal(visionKey) : current.vision.apiKey,
          apiKeyHint: visionKey ? visionKey.slice(-4) : current.vision.apiKeyHint,
        },
        enabled: input.enabled,
        provider: input.provider,
        baseUrl: input.baseUrl ?? null,
        model: input.model,
        effort: input.effort ?? null,
        apiKey,
        apiKeyHint: input.apiKey ? input.apiKey.slice(-4) : current.apiKeyHint,
      };
      const value = { ...next } as Record<string, unknown>;
      await tx
        .insert(instanceSettings)
        .values({ key: KEY, value, updatedBy: userId })
        .onConflictDoUpdate({
          target: instanceSettings.key,
          set: { value, updatedBy: userId, updatedAt: new Date() },
        });
      return { before: toDto(current, null), after: toDto(next, null) };
    },

    async remove(tx: DbOrTx) {
      await tx.delete(instanceSettings).where(eq(instanceSettings.key, KEY));
    },

    /**
     * Settings ready for a model call, or a reason why the assistant can't run.
     * `requireEnabled: false` lets the admin test a connection before turning it on.
     */
    async resolve({ requireEnabled = true } = {}): Promise<Resolved> {
      const { config } = await load();
      if (requireEnabled && !config.enabled) return { ok: false, reason: "disabled" };
      if (!config.apiKey) return { ok: false, reason: "no_key" };
      const apiKey = box.open(config.apiKey);
      if (!apiKey) return { ok: false, reason: "bad_key" };
      return {
        ok: true,
        config: {
          provider: config.provider,
          baseUrl: config.baseUrl,
          model: config.model,
          effort: config.effort,
          apiKey,
        },
      };
    },

    /**
     * The photo model. Without its own key it borrows the chat key, but only for the same
     * provider and address — a key is never sent to a different service.
     */
    async resolveVision({ requireEnabled = true } = {}): Promise<Resolved> {
      const { config } = await load();
      const { vision } = config;
      if (requireEnabled && !(config.enabled && vision.enabled)) {
        return { ok: false, reason: "disabled" };
      }
      const sameService =
        vision.provider === config.provider &&
        (vision.baseUrl ?? null) === (config.baseUrl ?? null);
      const sealed = vision.apiKey ?? (sameService ? config.apiKey : null);
      if (!sealed) return { ok: false, reason: "no_key" };
      const apiKey = box.open(sealed);
      if (!apiKey) return { ok: false, reason: "bad_key" };
      return {
        ok: true,
        config: {
          provider: vision.provider,
          baseUrl: vision.baseUrl,
          model: vision.model,
          effort: null,
          apiKey,
        },
      };
    },
  };
}

export type AssistantConfigStore = ReturnType<typeof createAssistantConfigStore>;
