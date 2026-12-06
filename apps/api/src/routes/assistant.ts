import { Readable } from "node:stream";
import {
  type AssistantApplyResultDto,
  type AssistantConfigDto,
  type AssistantEvent,
  type AssistantStatusDto,
  assistantChatSchema,
  assistantConfigSchema,
  assistantProposalSchema,
  assistantUndoSchema,
  currentMonth,
  todayIso,
} from "@envelopr/shared";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import type { AppDeps } from "../context.ts";
import { budgets } from "../db/schema.ts";
import type { Guards } from "../guards.ts";
import { audit } from "../lib/audit.ts";
import { badRequest, conflict, HttpError } from "../lib/errors.ts";
import { runAssistant } from "../services/assistant/agent.ts";
import { applyBudgetPlan, undoBudgetPlan } from "../services/assistant/budget-plan.ts";
import { createAssistantConfigStore } from "../services/assistant/config.ts";
import {
  createModelSession,
  type ModelConfig,
  ProviderError,
  readImage,
} from "../services/assistant/providers.ts";
import { readReceipt, receiptText } from "../services/assistant/receipt.ts";
import { ToolError } from "../services/assistant/tools.ts";
import { createTransaction } from "../services/ledger.ts";
import { lockAssignments, writeAssignments } from "./budget-months.ts";

type BudgetParams = { Params: { budgetId: string } };

const PHOTOS_UNAVAILABLE =
  "Odczyt zdjęć nie jest skonfigurowany. Administrator może go włączyć w panelu administracji.";

const UNAVAILABLE = {
  disabled: "Asystent AI jest wyłączony. Administrator może go włączyć w panelu administracji.",
  no_key: "Asystent AI nie ma klucza API. Administrator może go dodać w panelu administracji.",
  bad_key:
    "Zapisanego klucza API nie da się odczytać (zmienił się AUTH_SECRET). Wpisz klucz ponownie.",
  budget: "Asystent AI jest wyłączony dla tego budżetu. Właściciel może go włączyć w ustawieniach.",
} as const;

/** Questions per person per hour — a guard against runaway costs, not a quota. */
const HOURLY_LIMIT = 60;

/** Settings for the audit log, without anything derived from keys. */
function withoutKeys(config: AssistantConfigDto) {
  const { apiKeyHint: _, updatedAt: __, vision, ...rest } = config;
  const { apiKeyHint: ___, ...visionRest } = vision;
  return { ...rest, vision: visionRest };
}

function createRateLimiter(limit: number, windowMs: number) {
  const hits = new Map<string, number[]>();
  return (key: string) => {
    const now = Date.now();
    const recent = (hits.get(key) ?? []).filter((at) => now - at < windowMs);
    if (recent.length >= limit) return false;
    recent.push(now);
    hits.set(key, recent);
    return true;
  };
}

export async function assistantRoutes(app: FastifyInstance, deps: AppDeps & { guards: Guards }) {
  const { db, guards, config } = deps;
  const store = createAssistantConfigStore(db, config.AUTH_SECRET);
  const createSession = deps.assistantModel ?? createModelSession;
  const imageReader = deps.assistantImageReader ?? readImage;
  const allow = createRateLimiter(HOURLY_LIMIT, 60 * 60 * 1000);
  const admin = { preHandler: guards.requireInstanceAdmin };
  const base = "/api/budgets/:budgetId/assistant";

  // --- Instance settings (admin) -------------------------------------------

  app.get("/api/admin/assistant", admin, () => store.get());

  app.put("/api/admin/assistant", admin, async (request) => {
    const input = assistantConfigSchema.parse(request.body);
    // biome-ignore lint/style/noNonNullAssertion: guaranteed by guard
    const userId = request.user!.id;
    await db.transaction(async (tx) => {
      const { before, after } = await store.save(tx, input, userId);
      await audit(tx, {
        userId,
        action: "instance.assistant_update",
        entityType: "instance",
        // The key itself is never logged, only whether it changed.
        data: {
          from: withoutKeys(before),
          to: withoutKeys(after),
          apiKeyChanged: Boolean(input.apiKey),
          visionApiKeyChanged: Boolean(input.vision?.apiKey),
        },
      });
    });
    return store.get();
  });

  app.delete("/api/admin/assistant", admin, async (request, reply) => {
    await db.transaction(async (tx) => {
      await store.remove(tx);
      await audit(tx, {
        // biome-ignore lint/style/noNonNullAssertion: guaranteed by guard
        userId: request.user!.id,
        action: "instance.assistant_remove",
        entityType: "instance",
      });
    });
    return reply.status(204).send();
  });

  /** Sends one tiny request with the saved settings (also before they are switched on). */
  app.post("/api/admin/assistant/test", admin, async () => {
    const resolved = await store.resolve({ requireEnabled: false });
    if (!resolved.ok) throw badRequest(UNAVAILABLE[resolved.reason], "assistant_unavailable");
    async function ping(config: ModelConfig) {
      const session = createSession(config, {
        system: "You check that the connection works.",
        messages: [{ role: "user", content: "Reply with the single word: OK" }],
        tools: [],
      });
      const turn = await session.next();
      return turn.text.trim().slice(0, 200);
    }
    let reply: string;
    try {
      reply = await ping(resolved.config);
    } catch (error) {
      if (error instanceof ProviderError) throw badRequest(error.message, "assistant_provider");
      throw error;
    }
    // The photo model is checked too, but its failure does not hide that the chat works.
    const vision = await store.resolveVision({ requireEnabled: false });
    const settings = await store.get();
    let photos: { ok: boolean; message: string } | null = null;
    if (settings.vision.enabled) {
      if (!vision.ok) {
        photos = { ok: false, message: UNAVAILABLE[vision.reason] };
      } else {
        try {
          photos = { ok: true, message: await ping(vision.config) };
        } catch (error) {
          if (!(error instanceof ProviderError)) throw error;
          photos = { ok: false, message: error.message };
        }
      }
    }
    return { ok: true, reply, photos };
  });

  // --- Budget ---------------------------------------------------------------

  async function budgetEnabled(budgetId: string) {
    const [row] = await db
      .select({ enabled: budgets.assistantEnabled })
      .from(budgets)
      .where(eq(budgets.id, budgetId));
    return row?.enabled ?? false;
  }

  app.get<BudgetParams>(
    base,
    { preHandler: guards.requireBudgetRole("viewer") },
    async (request): Promise<AssistantStatusDto> => {
      const [resolved, vision, settings, enabled] = await Promise.all([
        store.resolve(),
        store.resolveVision(),
        store.get(),
        budgetEnabled(request.params.budgetId),
      ]);
      const photos = resolved.ok && vision.ok;
      return {
        configured: resolved.ok,
        budgetEnabled: enabled,
        provider: resolved.ok ? settings.provider : null,
        model: resolved.ok ? settings.model : null,
        photos,
        photoModel: photos ? settings.vision.model : null,
      };
    },
  );

  /** Streams newline-delimited JSON events (see AssistantEvent). */
  app.post<BudgetParams>(
    `${base}/chat`,
    // Room for a receipt photo (the web app downscales it to well under 1 MB).
    { preHandler: guards.requireBudgetRole("viewer"), bodyLimit: 10 * 1024 * 1024 },
    async (request, reply) => {
      const input = assistantChatSchema.parse(request.body);
      // biome-ignore lint/style/noNonNullAssertion: guaranteed by guard
      const budget = request.budget!;
      // biome-ignore lint/style/noNonNullAssertion: guaranteed by guard
      const user = request.user!;
      const resolved = await store.resolve();
      if (!resolved.ok) throw conflict(UNAVAILABLE[resolved.reason], "assistant_unavailable");
      const chatConfig = resolved.config;
      if (!(await budgetEnabled(budget.id))) {
        throw conflict(UNAVAILABLE.budget, "assistant_unavailable");
      }
      const vision = input.image ? await store.resolveVision() : null;
      if (vision && !vision.ok) throw conflict(PHOTOS_UNAVAILABLE, "photos_unavailable");
      const visionConfig = vision?.ok ? vision.config : null;
      if (!allow(user.id)) {
        throw new HttpError(429, "rate_limited", "Za dużo pytań w ciągu godziny. Spróbuj później.");
      }

      // Tools call the budget's own API as this user: same guards, validation and scoping.
      const cookie = request.headers.cookie;
      const call = async <T>(method: "GET", path: string): Promise<T> => {
        const res = await app.inject({
          method,
          url: `/api/budgets/${budget.id}${path}`,
          headers: cookie ? { cookie } : {},
        });
        const body = res.body ? (res.json() as { message?: string }) : undefined;
        if (res.statusCode >= 500) throw new Error(`Tool call ${path} failed: ${res.statusCode}`);
        if (res.statusCode >= 400) throw new ToolError(body?.message ?? `HTTP ${res.statusCode}`);
        return body as T;
      };

      const image = input.image;
      async function* events(): AsyncGenerator<AssistantEvent> {
        const messages = [...input.messages];
        if (image && visionConfig) {
          // Step 1: the photo model transcribes the receipt; the photo is not kept anywhere.
          yield { type: "tool", name: "read_receipt" };
          let receipt: Awaited<ReturnType<typeof readReceipt>>;
          try {
            receipt = await readReceipt(imageReader, visionConfig, image);
          } catch (error) {
            if (!(error instanceof ProviderError)) throw error;
            yield { type: "error", message: error.message };
            return;
          }
          if (!receipt.readable) {
            const reason = receipt.note ? ` (${receipt.note})` : "";
            yield { type: "error", message: `Nie udało się odczytać zdjęcia${reason}.` };
            return;
          }
          const text = receiptText(receipt);
          yield { type: "receipt", text, merchant: receipt.merchant, total: receipt.total };
          const last = messages.at(-1);
          if (last)
            messages[messages.length - 1] = { ...last, content: `${last.content}\n\n${text}` };
        }
        // Step 2: the chat model answers and proposes the expense.
        yield* runAssistant(createSession, chatConfig, {
          budgetName: budget.name,
          userName: user.name,
          messages,
          tools: {
            currency: budget.currency,
            today: deps.today?.() ?? todayIso(),
            month: input.month ?? currentMonth(),
            canEdit: budget.role !== "viewer",
            call,
          },
        });
      }
      async function* lines() {
        try {
          for await (const event of events()) yield `${JSON.stringify(event)}\n`;
        } catch (error) {
          request.log.error({ err: error }, "Assistant failed");
          const event: AssistantEvent = { type: "error", message: "Wewnętrzny błąd asystenta" };
          yield `${JSON.stringify(event)}\n`;
        }
      }
      return (
        reply
          .header("content-type", "application/x-ndjson; charset=utf-8")
          .header("cache-control", "no-cache")
          // Reverse proxies (nginx) would otherwise hold the stream until it ends.
          .header("x-accel-buffering", "no")
          .send(Readable.from(lines()))
      );
    },
  );

  /** Applies a proposal in one database transaction, through the normal ledger rules. */
  app.post<BudgetParams>(
    `${base}/apply`,
    { preHandler: guards.requireBudgetRole("editor") },
    async (request): Promise<AssistantApplyResultDto> => {
      const proposal = assistantProposalSchema.parse(request.body);
      const { budgetId } = request.params;
      // biome-ignore lint/style/noNonNullAssertion: guaranteed by guard
      const userId = request.user!.id;
      return db.transaction(async (tx) => {
        if (proposal.kind === "transactions") {
          const transactionIds: string[] = [];
          for (const input of proposal.transactions) {
            const id = await createTransaction(tx, budgetId, userId, input);
            transactionIds.push(id);
            await audit(tx, {
              budgetId,
              userId,
              action: "transaction.create",
              entityType: "transaction",
              entityId: id,
              data: {
                amount: input.amount,
                date: input.date,
                accountId: input.accountId,
                via: "assistant",
              },
            });
          }
          return { transactionIds, previousAssignments: [], undo: null };
        }
        if (proposal.kind === "budget") {
          const undo = await applyBudgetPlan(tx, budgetId, userId, proposal);
          return { transactionIds: [], previousAssignments: [], undo };
        }
        const previous = await lockAssignments(tx, budgetId, proposal.month, proposal.changes);
        await writeAssignments(tx, proposal.month, proposal.changes);
        const previousAssignments = proposal.changes.map(({ categoryId }) => ({
          categoryId,
          assigned: previous.get(categoryId)?.assigned ?? 0,
        }));
        await audit(tx, {
          budgetId,
          userId,
          action: "assignment.bulk",
          entityType: "category_month",
          data: {
            month: proposal.month,
            via: "assistant",
            changes: proposal.changes.map(({ categoryId, assigned }) => ({
              categoryId,
              from: previous.get(categoryId)?.assigned ?? 0,
              to: assigned,
            })),
          },
        });
        return { transactionIds: [], previousAssignments, undo: null };
      });
    },
  );

  app.post<{ Params: { budgetId: string } }>(
    `${base}/undo`,
    { preHandler: guards.requireBudgetRole("editor") },
    async (request) => {
      const undo = assistantUndoSchema.parse(request.body);
      const { budgetId } = request.params;
      // biome-ignore lint/style/noNonNullAssertion: guaranteed by guard
      const userId = request.user!.id;
      await db.transaction((tx) => undoBudgetPlan(tx, budgetId, userId, undo));
      return { ok: true };
    },
  );
}
