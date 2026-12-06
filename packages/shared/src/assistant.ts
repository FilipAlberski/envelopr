import { z } from "zod";
import {
  createCategoryGroupSchema,
  createTransactionSchema,
  idSchema,
  monthSchema,
} from "./schemas.ts";

/**
 * AI assistant: the instance admin connects one model provider; each budget owner decides
 * whether the budget's data may be sent to it. The assistant only reads data and proposes
 * changes; a person applies a proposal with one click (and can undo it).
 */

/** "anthropic" = Claude Messages API; "openai" = any OpenAI-compatible Chat Completions API. */
export const ASSISTANT_PROVIDERS = ["anthropic", "openai"] as const;
export type AssistantProvider = (typeof ASSISTANT_PROVIDERS)[number];

export const ASSISTANT_EFFORTS = ["low", "medium", "high"] as const;
export type AssistantEffort = (typeof ASSISTANT_EFFORTS)[number];

/** Ready-made settings offered in the admin panel. */
export const ASSISTANT_PRESETS = {
  claude: { provider: "anthropic", baseUrl: null, model: "claude-opus-5-5" },
  opencodeGo: {
    provider: "openai",
    baseUrl: "https://opencode.ai/inference/go/openai/v1",
    model: "kimi-k3",
  },
  /** Reads receipt photos: fast and cheap, good enough at vision. */
  claudeHaiku: { provider: "anthropic", baseUrl: null, model: "claude-haiku-5-5" },
  /** OpenCode Go models with vision: Kimi K3, Qwen3.8 Max, Qwen3.7 Plus, MiniMax M3, MiMo V2.5. */
  opencodeGoVision: {
    provider: "openai",
    baseUrl: "https://opencode.ai/inference/go/openai/v1",
    model: "kimi-k3",
  },
} as const satisfies Record<
  string,
  { provider: AssistantProvider; baseUrl: string | null; model: string }
>;

const baseUrlSchema = z
  .url("Podaj pełny adres, np. https://opencode.ai/inference/go/openai/v1")
  .trim()
  .max(500)
  .refine((value) => /^https?:\/\//.test(value), "Adres musi zaczynać się od http:// lub https://");

/** The model that reads photos (receipts); it may differ from the chat model. */
export const assistantVisionSchema = z
  .object({
    enabled: z.boolean(),
    provider: z.enum(ASSISTANT_PROVIDERS),
    baseUrl: baseUrlSchema.nullable().optional(),
    model: z.string().trim().min(1, "Podaj nazwę modelu").max(200),
    /** Own key; omit to keep the stored one (or to use the chat key with the same provider). */
    apiKey: z.string().trim().min(1).max(500).nullable().optional(),
  })
  .refine((value) => value.provider !== "openai" || Boolean(value.baseUrl), {
    path: ["baseUrl"],
    message: "Podaj adres API",
  });

export const assistantConfigSchema = z
  .object({
    vision: assistantVisionSchema.optional(),
    enabled: z.boolean(),
    provider: z.enum(ASSISTANT_PROVIDERS),
    /** Optional for Claude (defaults to the Anthropic API), required for OpenAI-compatible. */
    baseUrl: baseUrlSchema.nullable().optional(),
    model: z.string().trim().min(1, "Podaj nazwę modelu").max(200),
    /** New key; omit (or null) to keep the stored one. */
    apiKey: z.string().trim().min(1).max(500).nullable().optional(),
    effort: z.enum(ASSISTANT_EFFORTS).nullable().optional(),
  })
  .refine((value) => value.provider !== "openai" || Boolean(value.baseUrl), {
    path: ["baseUrl"],
    message: "Podaj adres API",
  });
export type AssistantConfigInput = z.input<typeof assistantConfigSchema>;

export interface AssistantConfigDto {
  enabled: boolean;
  provider: AssistantProvider;
  baseUrl: string | null;
  model: string;
  effort: AssistantEffort | null;
  /** Last 4 characters of the stored key, or null when no key is stored. The key never leaves the server. */
  apiKeyHint: string | null;
  vision: {
    enabled: boolean;
    provider: AssistantProvider;
    baseUrl: string | null;
    model: string;
    /** Last 4 characters of the photo model's own key. */
    apiKeyHint: string | null;
  };
  updatedAt: string | null;
}

export interface AssistantStatusDto {
  /** The admin connected a provider and turned the assistant on. */
  configured: boolean;
  /** The budget owner allowed sending this budget's data to the provider. */
  budgetEnabled: boolean;
  provider: AssistantProvider | null;
  model: string | null;
  /** Receipt photos can be sent (a photo model is configured). */
  photos: boolean;
  /** The photo model, shown next to the chat model in the privacy note. */
  photoModel: string | null;
}

export const ASSISTANT_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
/** Base64 length limit (~6 MB of image); the web app sends ~0.5 MB after downscaling. */
export const ASSISTANT_IMAGE_MAX_BASE64 = 8_000_000;

export const assistantChatSchema = z.object({
  messages: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().trim().min(1).max(8000),
      }),
    )
    .min(1)
    .max(40)
    .refine((messages) => messages.at(-1)?.role === "user", "Ostatnia wiadomość musi być pytaniem"),
  /** The month the person is looking at, for questions like "how are we doing". */
  month: monthSchema.optional(),
  /** A photo (receipt) sent with the last question; it is read and never stored. */
  image: z
    .object({
      mediaType: z.enum(ASSISTANT_IMAGE_TYPES),
      data: z
        .string()
        .min(1)
        .max(ASSISTANT_IMAGE_MAX_BASE64, "Zdjęcie jest za duże")
        .regex(/^[A-Za-z0-9+/]+={0,2}$/, "Nieprawidłowe zdjęcie"),
    })
    .optional(),
});
export type AssistantChatInput = z.infer<typeof assistantChatSchema>;
export type AssistantChatMessage = AssistantChatInput["messages"][number];

const proposedTransactionSchema = createTransactionSchema.omit({ id: true, cleared: true });

const nameSchema = createCategoryGroupSchema.shape.name;
/** A label the model gives a new group or category, so other changes can point at it. */
const refSchema = z.string().trim().min(1).max(40);
const minorSchema = z.number().int().refine(Number.isSafeInteger);
const goalSchema = minorSchema.refine((value) => value > 0, "Cel musi być większy od zera");

/**
 * Setting up the budget in one step: new groups and categories, renaming, moving, hiding,
 * monthly goals and assigned amounts in any months. Applied in one transaction.
 */
const budgetPlanSchema = z
  .object({
    kind: z.literal("budget"),
    summary: z.string().trim().max(500),
    newGroups: z.array(z.object({ ref: refSchema, name: nameSchema })).max(20),
    newCategories: z
      .array(
        z.object({
          ref: refSchema,
          name: nameSchema,
          groupId: idSchema.optional(),
          groupRef: refSchema.optional(),
          monthlyGoal: goalSchema.nullable().optional(),
          /** A total to have by goalMonth (instead of a monthly goal). */
          goalTarget: goalSchema.optional(),
          goalMonth: monthSchema.optional(),
        }),
      )
      .max(60),
    categoryChanges: z
      .array(
        z.object({
          categoryId: idSchema,
          name: nameSchema.optional(),
          groupId: idSchema.optional(),
          groupRef: refSchema.optional(),
          hidden: z.boolean().optional(),
          /** null removes the goal. */
          monthlyGoal: goalSchema.nullable().optional(),
          /** A total by a month; both null remove it. */
          goalTarget: goalSchema.nullable().optional(),
          goalMonth: monthSchema.nullable().optional(),
          /** Finish the category (an event): leftover in `month` goes to moveTo or Ready to Assign. */
          archive: z
            .object({
              month: monthSchema,
              moveTo: idSchema.nullable(),
              /** Available when proposed (shown on the card). */
              leftover: minorSchema,
            })
            .optional(),
          /** Bring an archived category back into the budget. */
          restore: z.literal(true).optional(),
        }),
      )
      .max(100),
    groupChanges: z
      .array(
        z.object({
          groupId: idSchema,
          name: nameSchema.optional(),
          hidden: z.boolean().optional(),
        }),
      )
      .max(30),
    assignments: z
      .array(
        z.object({
          month: monthSchema,
          categoryId: idSchema.optional(),
          categoryRef: refSchema.optional(),
          /** New assigned total for the month, in minor units. */
          assigned: minorSchema,
          /** Assigned when the proposal was made (shown on the card). */
          before: minorSchema,
          /** Version read when the proposal was made: a change in between is a conflict. */
          version: idSchema.nullable(),
        }),
      )
      .max(300),
  })
  .superRefine((plan, ctx) => {
    const issue = (message: string) => ctx.addIssue({ code: "custom", message });
    const groupRefs = new Set(plan.newGroups.map((g) => g.ref));
    const categoryRefs = new Set(plan.newCategories.map((c) => c.ref));
    if (groupRefs.size !== plan.newGroups.length) issue("Powtórzone oznaczenie nowej grupy");
    if (categoryRefs.size !== plan.newCategories.length) {
      issue("Powtórzone oznaczenie nowej kategorii");
    }
    for (const row of [...plan.newCategories, ...plan.categoryChanges]) {
      if (row.groupId && row.groupRef) issue("Podaj grupę albo nową grupę, nie obie");
      if (row.groupRef && !groupRefs.has(row.groupRef)) issue("Nieznana nowa grupa");
    }
    for (const row of plan.newCategories) {
      if (!row.groupId && !row.groupRef) issue("Nowa kategoria musi mieć grupę");
    }
    for (const row of [...plan.newCategories, ...plan.categoryChanges]) {
      if ((row.goalTarget === undefined) !== (row.goalMonth === undefined)) {
        issue("Cel z terminem wymaga kwoty i miesiąca");
      } else if ((row.goalTarget === null) !== (row.goalMonth === null)) {
        issue("Cel z terminem wymaga kwoty i miesiąca");
      }
      if (row.monthlyGoal && row.goalTarget) issue("Kategoria może mieć jeden rodzaj celu");
    }
    for (const row of plan.categoryChanges) {
      if (row.archive && row.restore) issue("Kategorii nie można naraz archiwizować i przywracać");
      if (row.archive?.moveTo === row.categoryId) issue("Resztę przenieś do innej kategorii");
    }
    const unique = (ids: string[]) => new Set(ids).size === ids.length;
    if (!unique(plan.categoryChanges.map((c) => c.categoryId))) {
      issue("Każda kategoria może być zmieniona raz");
    }
    if (!unique(plan.groupChanges.map((g) => g.groupId)))
      issue("Każda grupa może być zmieniona raz");
    const cells: string[] = [];
    for (const row of plan.assignments) {
      if (Boolean(row.categoryId) === Boolean(row.categoryRef)) {
        issue("Przydział musi wskazywać jedną kategorię");
      }
      if (row.categoryRef && !categoryRefs.has(row.categoryRef)) issue("Nieznana nowa kategoria");
      cells.push(`${row.categoryId ?? `ref:${row.categoryRef}`}:${row.month}`);
    }
    if (!unique(cells)) issue("Każda kategoria może wystąpić raz w miesiącu");
    const total =
      plan.newGroups.length +
      plan.newCategories.length +
      plan.categoryChanges.length +
      plan.groupChanges.length +
      plan.assignments.length;
    if (total === 0) issue("Propozycja nie zawiera zmian");
  });
export type AssistantBudgetPlan = z.infer<typeof budgetPlanSchema>;

/** A change the assistant suggests. Applying it goes through the normal validation. */
export const assistantProposalSchema = z.discriminatedUnion("kind", [
  budgetPlanSchema,
  z.object({
    kind: z.literal("transactions"),
    summary: z.string().trim().max(500),
    transactions: z.array(proposedTransactionSchema).min(1).max(50),
  }),
  z.object({
    kind: z.literal("assignments"),
    summary: z.string().trim().max(500),
    month: monthSchema,
    changes: z
      .array(
        z.object({
          categoryId: idSchema,
          /** New assigned total for the month, in minor units. */
          assigned: z.number().int().refine(Number.isSafeInteger),
          /** Version read when the proposal was made: a change in between is a conflict. */
          version: idSchema.nullable(),
        }),
      )
      .min(1)
      .max(100)
      .refine(
        (rows) => new Set(rows.map((row) => row.categoryId)).size === rows.length,
        "Każda kategoria może wystąpić raz",
      ),
  }),
]);
export type AssistantProposal = z.infer<typeof assistantProposalSchema>;

/** What restores the budget after a plan was applied (sent back to `/assistant/undo`). */
export const assistantUndoSchema = z.object({
  assignments: z
    .array(z.object({ month: monthSchema, categoryId: idSchema, assigned: minorSchema }))
    .max(300),
  categories: z
    .array(
      z.object({
        categoryId: idSchema,
        name: nameSchema,
        groupId: idSchema,
        hidden: z.boolean(),
        sortOrder: z.number().int().min(0),
        monthlyGoal: goalSchema.nullable(),
        goalTarget: goalSchema.nullable().optional(),
        goalMonth: monthSchema.nullable().optional(),
        /** When the category was archived before the plan (ISO), or null. */
        archivedAt: z.string().max(40).nullable().optional(),
      }),
    )
    .max(100),
  groups: z.array(z.object({ groupId: idSchema, name: nameSchema, hidden: z.boolean() })).max(30),
  /** Created by the plan: removed again if nothing uses them yet. */
  deleteCategoryIds: z.array(idSchema).max(60),
  deleteGroupIds: z.array(idSchema).max(20),
});
export type AssistantUndo = z.infer<typeof assistantUndoSchema>;

export interface AssistantApplyResultDto {
  /** Created transactions (to undo by deleting them). */
  transactionIds: string[];
  /** Assigned amounts before the change (to undo by restoring them). */
  previousAssignments: { categoryId: string; assigned: number }[];
  /** For a budget plan: what `/assistant/undo` needs to restore the previous state. */
  undo: AssistantUndo | null;
}

/** One line of the chat response stream (newline-delimited JSON). */
export type AssistantEvent =
  | { type: "tool"; name: string }
  | { type: "text"; text: string }
  | { type: "proposal"; id: string; proposal: AssistantProposal }
  /** What was read from the photo; the client keeps it as part of the question. */
  | { type: "receipt"; text: string; merchant: string | null; total: string | null }
  | { type: "error"; message: string }
  | { type: "done" };
