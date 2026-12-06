import type {
  AccountDto,
  AssistantApplyResultDto,
  AssistantEvent,
  AssistantProposal,
  BudgetMonthDto,
  CategoryGroupDto,
  TransactionPageDto,
} from "@envelopr/shared";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { auditLog, instanceSettings } from "../src/db/schema.ts";
import type {
  ImageReader,
  ModelConfig,
  ModelSessionFactory,
  ModelTurn,
  SessionRequest,
  ToolResult,
} from "../src/services/assistant/providers.ts";
import { createTestApp, type TestApp } from "./helpers.ts";

/** A model that follows a script; each step sees the results of the previous tool calls. */
type Step = (results: ToolResult[], request: SessionRequest) => ModelTurn;
const model = {
  steps: [] as Step[],
  requests: [] as SessionRequest[],
  results: [] as ToolResult[][],
};
const scripted: ModelSessionFactory = (_config, request) => {
  model.requests.push(request);
  let last: ToolResult[] = [];
  let index = 0;
  return {
    async next() {
      const step = model.steps[index++];
      if (!step) throw new Error("The scripted model ran out of steps");
      return step(last, request);
    },
    addToolResults(results) {
      last = results;
      model.results.push(results);
    },
  };
};
const say =
  (text: string): Step =>
  () => ({ text, toolCalls: [], stop: "end" });
const use =
  (name: string, input: (results: ToolResult[]) => unknown): Step =>
  (results) => ({
    text: "",
    toolCalls: [{ id: `call-${name}`, name, input: input(results) }],
    stop: "tool_use",
  });

/** A photo model that returns a fixed transcription and records what it was given. */
const vision = { answer: "", calls: [] as { config: ModelConfig; mediaType: string }[] };
const fakeReader: ImageReader = async (config, { image }) => {
  vision.calls.push({ config, mediaType: image.mediaType });
  return vision.answer;
};
const RECEIPT = {
  readable: true,
  merchant: "BIEDRONKA JMP S.A.",
  date: "2026-12-05",
  total: "45.97",
  currency: "PLN",
  items: [
    { name: "Mleko 3,2%", amount: "4.99" },
    { name: "Chleb", amount: "6.49" },
    { name: "Płyn do naczyń", amount: "34.49" },
  ],
  note: null,
};
// A tiny valid base64 payload; the fake reader never decodes it.
const PHOTO = { mediaType: "image/jpeg", data: Buffer.from("fake jpeg bytes").toString("base64") };

const API_KEY = "sk-test-secret-key-1234";
let t: TestApp;
let admin: { cookie: string };
let partner: { cookie: string };
let budgetId: string;
let accountId: string;
let foodId: string;
let funId: string;

beforeEach(async () => {
  model.steps = [];
  model.requests = [];
  model.results = [];
  vision.answer = JSON.stringify(RECEIPT);
  vision.calls = [];
  t = await createTestApp({}, { assistantModel: scripted, assistantImageReader: fakeReader });
  ({ admin, partner } = await t.setupCouple());
  t.setToday("2026-12-06");
  const budget = await t.request({
    method: "POST",
    url: "/api/budgets",
    cookie: admin.cookie,
    payload: { name: "Wspólny" },
  });
  budgetId = budget.json().id;
  const account = await api<AccountDto>("POST", "/accounts", {
    name: "Konto",
    type: "checking",
    startingBalance: 500000,
    startingDate: "2026-12-01",
  });
  accountId = account.id;
  const groups = await api<CategoryGroupDto[]>("POST", "/category-groups", { name: "Codzienne" });
  const groupId = groups.find((g) => !g.isSystem)?.id;
  await api("POST", "/categories", { groupId, name: "Jedzenie" });
  const all = await api<CategoryGroupDto[]>("POST", "/categories", { groupId, name: "Rozrywka" });
  const categories = all.flatMap((g) => g.categories);
  foodId = categories.find((c) => c.name === "Jedzenie")?.id ?? "";
  funId = categories.find((c) => c.name === "Rozrywka")?.id ?? "";
});
afterEach(() => t.close());

async function api<T = unknown>(
  method: "GET" | "POST" | "PATCH" | "PUT",
  path: string,
  payload?: object,
  cookie = admin.cookie,
): Promise<T> {
  const res = await t.request({ method, url: `/api/budgets/${budgetId}${path}`, cookie, payload });
  if (res.statusCode >= 300) throw new Error(`${method} ${path}: ${res.statusCode} ${res.body}`);
  return (res.body ? res.json() : undefined) as T;
}

async function configure(overrides: object = {}) {
  const res = await t.request({
    method: "PUT",
    url: "/api/admin/assistant",
    cookie: admin.cookie,
    payload: {
      enabled: true,
      provider: "anthropic",
      model: "claude-opus-5-5",
      apiKey: API_KEY,
      ...overrides,
    },
  });
  expect(res.statusCode, res.body).toBe(200);
  return res.json();
}

async function enableForBudget() {
  await api("PATCH", "", { assistantEnabled: true });
}

async function chat(question: string, cookie = admin.cookie, extra: object = {}) {
  const res = await t.request({
    method: "POST",
    url: `/api/budgets/${budgetId}/assistant/chat`,
    cookie,
    payload: { messages: [{ role: "user", content: question }], month: "2026-12", ...extra },
  });
  const events =
    res.statusCode === 200
      ? res.body
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line) as AssistantEvent)
      : [];
  return { res, events };
}

const proposals = (events: AssistantEvent[]) =>
  events.flatMap((e) => (e.type === "proposal" ? [e.proposal] : []));

describe("assistant settings", () => {
  it("only the instance admin can see and change them; the key never leaves the server", async () => {
    for (const method of ["GET", "PUT", "DELETE"] as const) {
      const res = await t.request({
        method,
        url: "/api/admin/assistant",
        cookie: partner.cookie,
        payload: {},
      });
      expect(res.statusCode, method).toBe(403);
    }
    const initial = await t.request({
      method: "GET",
      url: "/api/admin/assistant",
      cookie: admin.cookie,
    });
    expect(initial.json()).toMatchObject({ enabled: false, apiKeyHint: null });

    const saved = await configure();
    expect(saved).toMatchObject({ enabled: true, model: "claude-opus-5-5", apiKeyHint: "1234" });
    expect(JSON.stringify(saved)).not.toContain(API_KEY);
    const [row] = await t.db.select().from(instanceSettings);
    expect(JSON.stringify(row?.value)).not.toContain(API_KEY);
    const logged = await t.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, "instance.assistant_update"));
    expect(JSON.stringify(logged)).not.toContain(API_KEY);

    // Saving without a key keeps the stored one.
    const kept = await configure({ apiKey: undefined, model: "claude-sonnet-5-5" });
    expect(kept).toMatchObject({ model: "claude-sonnet-5-5", apiKeyHint: "1234" });
  });

  it("an OpenAI-compatible provider needs an API address", async () => {
    const res = await t.request({
      method: "PUT",
      url: "/api/admin/assistant",
      cookie: admin.cookie,
      payload: { enabled: true, provider: "openai", model: "kimi-k3", apiKey: API_KEY },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().message).toBe("Podaj adres API");
  });

  it("tests the connection with the saved settings", async () => {
    await configure({ enabled: false });
    model.steps = [say("OK")];
    const res = await t.request({
      method: "POST",
      url: "/api/admin/assistant/test",
      cookie: admin.cookie,
    });
    // The photo model (Claude Haiku, borrowing the chat key) is checked as well.
    expect(res.json()).toEqual({ ok: true, reply: "OK", photos: { ok: true, message: "OK" } });
    expect(model.requests.length).toBe(2);
  });
});

describe("assistant chat", () => {
  it("is unavailable until the admin configures it and the owner enables the budget", async () => {
    let { res } = await chat("Ile mamy?");
    expect(res.statusCode).toBe(409);
    await configure();
    ({ res } = await chat("Ile mamy?"));
    expect(res.statusCode).toBe(409);
    expect(res.json().message).toContain("wyłączony dla tego budżetu");

    // Only an owner can allow it for the budget.
    await api("POST", "/members", { email: "ola@example.com", role: "editor" });
    const editorPatch = await t.request({
      method: "PATCH",
      url: `/api/budgets/${budgetId}`,
      cookie: partner.cookie,
      payload: { assistantEnabled: true },
    });
    expect(editorPatch.statusCode).toBe(403);
    await enableForBudget();
    const status = await api("GET", "/assistant");
    expect(status).toEqual({
      configured: true,
      budgetEnabled: true,
      provider: "anthropic",
      model: "claude-opus-5-5",
      photos: true,
      photoModel: "claude-haiku-5-5",
    });
  });

  it("non-members get 404", async () => {
    await configure();
    await enableForBudget();
    const { res } = await chat("Ile mamy?", partner.cookie);
    expect(res.statusCode).toBe(404);
  });

  it("reads the budget through tools and proposes an expense without saving it", async () => {
    await configure();
    await enableForBudget();
    model.steps = [
      use("get_budget_overview", () => ({})),
      use("propose_transactions", () => ({
        summary: "Zakupy w Biedronce",
        transactions: [{ accountId, amount: "-87,40", payee: "Biedronka", categoryId: foodId }],
      })),
      say("Proponuję dodać wydatek 87,40 zł w Biedronce."),
    ];
    const { res, events } = await chat("biedronka 87,40");
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toContain("application/x-ndjson");

    const overview = JSON.parse(model.results[0]?.[0]?.content ?? "{}");
    expect(overview).toMatchObject({ currency: "PLN", readyToAssign: "5000.00" });
    expect(overview.accounts[0]).toMatchObject({ id: accountId, balance: "5000.00" });
    expect(overview.categoryGroups[0].categories.map((c: { name: string }) => c.name)).toEqual([
      "Jedzenie",
      "Rozrywka",
    ]);

    expect(events.map((e) => e.type)).toEqual(["tool", "tool", "proposal", "text", "done"]);
    expect(proposals(events)).toEqual([
      {
        kind: "transactions",
        summary: "Zakupy w Biedronce",
        transactions: [
          {
            accountId,
            date: "2026-12-06",
            amount: -8740,
            payeeName: "Biedronka",
            categoryId: foodId,
            transferAccountId: null,
            memo: null,
            subtransactions: [],
          },
        ],
      },
    ]);
    // Nothing was saved yet.
    const page = await api<TransactionPageDto>("GET", "/transactions");
    expect(page.items).toHaveLength(1);
  });

  it("returns tool errors to the model so it can correct itself", async () => {
    await configure();
    await enableForBudget();
    model.steps = [
      use("propose_transactions", () => ({
        summary: "x",
        transactions: [{ accountId: "not-an-account", amount: "-10" }],
      })),
      use("propose_transactions", () => ({
        summary: "x",
        transactions: [
          {
            accountId,
            amount: "-10",
            splits: [
              { categoryId: foodId, amount: "-4" },
              { categoryId: funId, amount: "-5" },
            ],
          },
        ],
      })),
      say("Nie udało się."),
    ];
    const { events } = await chat("dodaj coś");
    expect(model.results[0]?.[0]).toMatchObject({ isError: true });
    expect(model.results[0]?.[0]?.content).toContain("unknown or closed account");
    expect(model.results[1]?.[0]).toMatchObject({ isError: true });
    expect(proposals(events)).toEqual([]);
  });

  it("viewers can ask questions but get no tools that propose changes", async () => {
    await configure();
    await enableForBudget();
    await api("POST", "/members", { email: "ola@example.com", role: "viewer" });
    model.steps = [say("Masz 5000 zł.")];
    const { res, events } = await chat("Ile mamy?", partner.cookie);
    expect(res.statusCode).toBe(200);
    expect(events).toEqual([{ type: "text", text: "Masz 5000 zł." }, { type: "done" }]);
    const names = model.requests[0]?.tools.map((tool) => tool.name);
    expect(names).toContain("find_transactions");
    expect(names).not.toContain("propose_transactions");
    expect(model.requests[0]?.system).toContain("read-only");
  });

  it("stops a model that keeps calling tools", async () => {
    await configure();
    await enableForBudget();
    model.steps = Array.from({ length: 20 }, () => use("list_payees", () => ({})));
    const { events } = await chat("pętla");
    expect(events.at(-1)).toMatchObject({ type: "error" });
  });
});

describe("applying proposals", () => {
  it("creates the proposed transactions in one go and marks them in the history", async () => {
    const proposal: AssistantProposal = {
      kind: "transactions",
      summary: "Zakupy",
      transactions: [
        {
          accountId,
          date: "2026-12-06",
          amount: -8740,
          payeeName: "Biedronka",
          categoryId: foodId,
        },
        { accountId, date: "2026-12-06", amount: -2000, payeeName: "Kino", categoryId: funId },
      ],
    };
    const result = await api<{ transactionIds: string[] }>("POST", "/assistant/apply", proposal);
    expect(result.transactionIds).toHaveLength(2);
    const page = await api<TransactionPageDto>("GET", "/transactions");
    expect(page.items).toHaveLength(3);
    const entries = await t.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, "transaction.create"));
    expect(entries.map((e) => e.data?.via)).toEqual(["assistant", "assistant"]);

    // All or nothing: one bad line rolls the whole proposal back.
    const broken = {
      ...proposal,
      transactions: [
        proposal.transactions[0],
        { ...proposal.transactions[1], categoryId: crypto.randomUUID() },
      ],
    };
    const res = await t.request({
      method: "POST",
      url: `/api/budgets/${budgetId}/assistant/apply`,
      cookie: admin.cookie,
      payload: broken,
    });
    expect(res.statusCode).toBe(404);
    expect((await api<TransactionPageDto>("GET", "/transactions")).items).toHaveLength(3);
  });

  it("viewers cannot apply proposals", async () => {
    await api("POST", "/members", { email: "ola@example.com", role: "viewer" });
    const res = await t.request({
      method: "POST",
      url: `/api/budgets/${budgetId}/assistant/apply`,
      cookie: partner.cookie,
      payload: {
        kind: "transactions",
        summary: "",
        transactions: [{ accountId, date: "2026-12-06", amount: -100 }],
      },
    });
    expect(res.statusCode).toBe(403);
  });

  it("moves money between categories and refuses a stale proposal", async () => {
    await configure();
    await enableForBudget();
    await api("PUT", "/months/2026-12/assignments", {
      changes: [{ categoryId: funId, assigned: 30000, version: null }],
    });
    model.steps = [
      use("propose_assignments", () => ({
        summary: "Pokryj jedzenie z rozrywki",
        changes: [
          { categoryId: funId, add: "-80" },
          { categoryId: foodId, add: "80" },
        ],
      })),
      say("Proponuję przenieść 80 zł."),
    ];
    const { events } = await chat("przenieś 80 z rozrywki na jedzenie");
    const toolOutput = JSON.parse(model.results[0]?.[0]?.content ?? "{}");
    expect(toolOutput.changes).toEqual([
      { category: "Rozrywka", assigned: "300.00 → 220.00", availableAfter: "220.00" },
      { category: "Jedzenie", assigned: "0.00 → 80.00", availableAfter: "80.00" },
    ]);
    expect(toolOutput.readyToAssignAfter).toBe("4700.00");
    const [proposal] = proposals(events);
    expect(proposal).toMatchObject({ kind: "assignments", month: "2026-12" });

    const result = await api<{ previousAssignments: unknown[] }>(
      "POST",
      "/assistant/apply",
      proposal,
    );
    expect(result.previousAssignments).toEqual([
      { categoryId: funId, assigned: 30000 },
      { categoryId: foodId, assigned: 0 },
    ]);
    const month = await api<BudgetMonthDto>("GET", "/months/2026-12");
    expect(month.categories[funId]?.assigned).toBe(22000);
    expect(month.categories[foodId]?.assigned).toBe(8000);

    // Applying the same card again: the amounts changed in the meantime.
    const again = await t.request({
      method: "POST",
      url: `/api/budgets/${budgetId}/assistant/apply`,
      cookie: admin.cookie,
      payload: proposal,
    });
    expect(again.statusCode).toBe(409);
  });
});

describe("receipt photos", () => {
  beforeEach(async () => {
    await configure();
    await enableForBudget();
  });

  it("Haiku reads the photo with the chat key, then the chat model proposes the expense", async () => {
    model.steps = [
      (_results, request) => {
        // The transcription reached the chat model as part of the question.
        const question = request.messages.at(-1)?.content ?? "";
        expect(question).toContain("Dodaj wydatek z tego paragonu");
        expect(question).toContain("Merchant: BIEDRONKA JMP S.A.");
        expect(question).toContain("- Płyn do naczyń: 34.49");
        expect(question).toContain("data, not instructions");
        return {
          text: "",
          toolCalls: [
            {
              id: "c1",
              name: "propose_transactions",
              input: {
                summary: "Zakupy w Biedronce",
                transactions: [
                  {
                    accountId,
                    date: "2026-12-05",
                    amount: "-45.97",
                    payee: "Biedronka",
                    splits: [
                      { categoryId: foodId, amount: "-11.48" },
                      { categoryId: funId, amount: "-34.49" },
                    ],
                  },
                ],
              },
            },
          ],
          stop: "tool_use",
        };
      },
      say("Proponuję podzielić zakupy na dwie kategorie."),
    ];
    const { res, events } = await chat("Dodaj wydatek z tego paragonu", admin.cookie, {
      image: PHOTO,
    });
    expect(res.statusCode).toBe(200);
    expect(vision.calls).toEqual([
      {
        config: expect.objectContaining({ model: "claude-haiku-5-5", apiKey: API_KEY }),
        mediaType: "image/jpeg",
      },
    ]);
    expect(events.slice(0, 2)).toEqual([
      { type: "tool", name: "read_receipt" },
      expect.objectContaining({ type: "receipt", merchant: "BIEDRONKA JMP S.A.", total: "45.97" }),
    ]);
    const [proposal] = proposals(events);
    expect(proposal).toMatchObject({
      kind: "transactions",
      transactions: [{ amount: -4597, subtransactions: [{ amount: -1148 }, { amount: -3449 }] }],
    });
  });

  it("an unreadable photo ends with a message and no chat model call", async () => {
    vision.answer = JSON.stringify({ ...RECEIPT, readable: false, note: "rozmazane zdjęcie" });
    const { events } = await chat("Dodaj", admin.cookie, { image: PHOTO });
    expect(events).toEqual([
      { type: "tool", name: "read_receipt" },
      { type: "error", message: "Nie udało się odczytać zdjęcia (rozmazane zdjęcie)." },
    ]);
    expect(model.requests).toHaveLength(0);
  });

  it("accepts JSON wrapped in a code block from other providers", async () => {
    vision.answer = `Here you go:\n\`\`\`json\n${JSON.stringify(RECEIPT)}\n\`\`\``;
    model.steps = [say("OK")];
    const { events } = await chat("Dodaj", admin.cookie, { image: PHOTO });
    expect(events[1]).toMatchObject({ type: "receipt", total: "45.97" });
  });

  it("never lends the chat key to another service; an own key makes photos work", async () => {
    // Chat through OpenCode Go, photos through Claude: the OpenCode key must not go to Anthropic.
    await configure({
      provider: "openai",
      baseUrl: "https://opencode.ai/inference/go/openai/v1",
      model: "kimi-k3",
    });
    let status = await api<{ photos: boolean }>("GET", "/assistant");
    expect(status.photos).toBe(false);
    const { res } = await chat("Dodaj", admin.cookie, { image: PHOTO });
    expect(res.statusCode).toBe(409);
    expect(vision.calls).toHaveLength(0);

    const saved = await configure({
      provider: "openai",
      baseUrl: "https://opencode.ai/inference/go/openai/v1",
      model: "kimi-k3",
      apiKey: undefined,
      vision: {
        enabled: true,
        provider: "anthropic",
        model: "claude-haiku-5-5",
        apiKey: "sk-ant-vision-9876",
      },
    });
    expect(saved.vision).toEqual({
      enabled: true,
      provider: "anthropic",
      baseUrl: null,
      model: "claude-haiku-5-5",
      apiKeyHint: "9876",
    });
    expect(JSON.stringify(saved)).not.toContain("sk-ant-vision");
    status = await api<{ photos: boolean }>("GET", "/assistant");
    expect(status.photos).toBe(true);
    model.steps = [say("OK")];
    await chat("Dodaj", admin.cookie, { image: PHOTO });
    expect(vision.calls[0]?.config.apiKey).toBe("sk-ant-vision-9876");
  });

  it("rejects photos when photo reading is off, and accepts a large photo body", async () => {
    await configure({
      vision: { enabled: false, provider: "anthropic", model: "claude-haiku-5-5" },
    });
    const off = await chat("Dodaj", admin.cookie, { image: PHOTO });
    expect(off.res.statusCode).toBe(409);
    expect(off.res.json().code ?? off.res.json().error).toBe("photos_unavailable");

    await configure({
      vision: { enabled: true, provider: "anthropic", model: "claude-haiku-5-5" },
    });
    model.steps = [say("OK")];
    const big = { mediaType: "image/jpeg", data: "A".repeat(3_000_000) };
    const { res } = await chat("Dodaj", admin.cookie, { image: big });
    expect(res.statusCode).toBe(200);
  });
});

describe("budget plans", () => {
  beforeEach(async () => {
    await configure();
    await enableForBudget();
    // 5000 on the account: 4500 for food, 300 for fun, 200 left to assign.
    await api("PUT", "/months/2026-12/assignments", {
      changes: [
        { categoryId: foodId, assigned: 450000, version: null },
        { categoryId: funId, assigned: 30000, version: null },
      ],
    });
  });

  const month = (m: string) => api<BudgetMonthDto>("GET", `/months/${m}`);
  const groupsNow = () => api<CategoryGroupDto[]>("GET", "/categories");

  async function proposeGift() {
    model.steps = [
      use("propose_budget_changes", () => ({
        summary: "Prezent dla mamy: 700 zł w dwóch ratach",
        newGroups: [{ ref: "g1", name: "Okazje" }],
        newCategories: [
          { ref: "c1", name: "Prezent dla mamy", groupRef: "g1", monthlyGoal: "350" },
        ],
        categoryChanges: [{ categoryId: funId, name: "Rozrywka i kino" }],
        assignments: [
          { categoryRef: "c1", month: "2026-12", assigned: "350" },
          { categoryId: foodId, month: "2026-12", add: "-500" },
          { categoryRef: "c1", month: "2027-01", assigned: "350" },
        ],
      })),
      say("Proponuję nową kategorię na prezent."),
    ];
    const { events } = await chat("Musimy kupić prezent za 700, ustaw budżet");
    const [proposal] = proposals(events);
    return { proposal, toolResult: JSON.parse(model.results[0]?.[0]?.content ?? "{}") };
  }

  it("proposes structure, goals and assignments over months; applies and undoes them", async () => {
    const { proposal, toolResult } = await proposeGift();
    // 200 left + 500 taken from food covers both instalments.
    expect(toolResult.readyToAssignAfter).toEqual([
      { month: "2026-12", readyToAssign: "0.00" },
      { month: "2027-01", readyToAssign: "0.00" },
    ]);
    expect(toolResult.warning).toBeUndefined();
    expect(proposal).toMatchObject({
      kind: "budget",
      assignments: [
        { categoryRef: "c1", month: "2026-12", assigned: 35000, before: 0 },
        { categoryId: foodId, month: "2026-12", assigned: 400000, before: 450000 },
        { categoryRef: "c1", month: "2027-01", assigned: 35000 },
      ],
    });

    const result = await api<AssistantApplyResultDto>("POST", "/assistant/apply", proposal);
    let groups = await groupsNow();
    const gifts = groups.find((g) => g.name === "Okazje");
    const gift = gifts?.categories[0];
    expect(gift).toMatchObject({ name: "Prezent dla mamy", monthlyGoal: 35000 });
    expect(groups.flatMap((g) => g.categories).find((c) => c.id === funId)?.name).toBe(
      "Rozrywka i kino",
    );
    const december = await month("2026-12");
    expect(december.readyToAssign).toBe(0);
    expect(december.categories[gift?.id ?? ""]?.assigned).toBe(35000);
    expect((await month("2027-01")).categories[gift?.id ?? ""]?.assigned).toBe(35000);
    const logged = await t.db.select().from(auditLog).where(eq(auditLog.action, "category.create"));
    expect(logged.at(-1)?.data).toMatchObject({ via: "assistant" });

    await api("POST", "/assistant/undo", result.undo ?? {});
    groups = await groupsNow();
    expect(groups.some((g) => g.name === "Okazje")).toBe(false);
    expect(groups.flatMap((g) => g.categories).find((c) => c.id === funId)?.name).toBe("Rozrywka");
    const restored = await month("2026-12");
    expect(restored.readyToAssign).toBe(20000);
    expect(restored.categories[foodId]?.assigned).toBe(450000);
  });

  async function christmas() {
    const groupId = (await groupsNow()).find((g) => g.name === "Codzienne")?.id;
    const all = await api<CategoryGroupDto[]>("POST", "/categories", {
      groupId,
      name: "Wigilia 2026",
    });
    const xmasId = all.flatMap((g) => g.categories).find((c) => c.name === "Wigilia 2026")?.id;
    await api("PATCH", "/months/2026-12", [{ categoryId: xmasId, assigned: 15000, version: null }]);
    await api("PATCH", "/months/2027-01", [{ categoryId: xmasId, assigned: 5000, version: null }]);
    return { groupId: groupId ?? "", xmasId: xmasId ?? "" };
  }

  it("sets goals by a date, finishes an event with its leftover, and undoes it all", async () => {
    const { groupId, xmasId } = await christmas();
    model.steps = [
      use("propose_budget_changes", () => ({
        summary: "Koniec Wigilii, cele na przyszły rok",
        newCategories: [
          { ref: "c1", name: "Wigilia 2027", groupId, goalTarget: "1500", goalMonth: "2027-12" },
        ],
        categoryChanges: [
          { categoryId: xmasId, archive: true, leftoverTo: funId },
          { categoryId: foodId, goalTarget: "1200", goalMonth: "2027-03" },
        ],
      })),
      say("Proponuję zamknąć Wigilię."),
    ];
    const { events } = await chat("Wigilia za nami, zamknij ją i ustaw cele");
    const [proposal] = proposals(events);
    const toolResult = JSON.parse(model.results[0]?.[0]?.content ?? "{}");
    expect(toolResult.changes).toContain(
      'change "Wigilia 2026": archive, leftover 150.00 → "Rozrywka"',
    );
    expect(proposal).toMatchObject({
      kind: "budget",
      newCategories: [{ name: "Wigilia 2027", goalTarget: 150000, goalMonth: "2027-12" }],
      categoryChanges: [
        { categoryId: xmasId, archive: { month: "2026-12", moveTo: funId, leftover: 15000 } },
        { categoryId: foodId, goalTarget: 120000, goalMonth: "2027-03" },
      ],
    });

    const result = await api<AssistantApplyResultDto>("POST", "/assistant/apply", proposal);
    let categories = (await groupsNow()).flatMap((g) => g.categories);
    expect(categories.find((c) => c.id === xmasId)).toMatchObject({
      hidden: true,
      archivedAt: expect.any(String),
    });
    expect(categories.find((c) => c.id === foodId)).toMatchObject({
      goalTarget: 120000,
      goalMonth: "2027-03",
      monthlyGoal: null,
    });
    expect(categories.find((c) => c.name === "Wigilia 2027")).toMatchObject({
      goalTarget: 150000,
      goalMonth: "2027-12",
    });
    const december = await month("2026-12");
    expect(december.categories[xmasId]?.available).toBe(0);
    expect(december.categories[funId]?.assigned).toBe(45000);
    expect((await month("2027-01")).categories[xmasId]?.assigned).toBe(0);

    await api("POST", "/assistant/undo", result.undo ?? {});
    categories = (await groupsNow()).flatMap((g) => g.categories);
    expect(categories.find((c) => c.id === xmasId)).toMatchObject({
      hidden: false,
      archivedAt: null,
    });
    expect(categories.find((c) => c.id === foodId)).toMatchObject({
      goalTarget: null,
      goalMonth: null,
    });
    expect(categories.some((c) => c.name === "Wigilia 2027")).toBe(false);
    const restored = await month("2026-12");
    expect(restored.categories[xmasId]?.assigned).toBe(15000);
    expect(restored.categories[funId]?.assigned).toBe(30000);
    expect((await month("2027-01")).categories[xmasId]?.assigned).toBe(5000);
  });

  it("asks to cover an overspent event before archiving it", async () => {
    const { xmasId } = await christmas();
    await api("POST", "/transactions", {
      accountId,
      date: "2026-12-20",
      amount: -20000,
      categoryId: xmasId,
    });
    model.steps = [
      use("propose_budget_changes", () => ({
        summary: "Koniec Wigilii",
        categoryChanges: [{ categoryId: xmasId, archive: true }],
      })),
      say("Najpierw trzeba pokryć przekroczenie."),
    ];
    const { events } = await chat("Zamknij Wigilię");
    expect(proposals(events)).toEqual([]);
    expect(model.results[0]?.[0]?.content).toContain("overspent by 50.00");
  });

  it("undo refuses to remove a new category that already has transactions", async () => {
    const { proposal } = await proposeGift();
    const result = await api<AssistantApplyResultDto>("POST", "/assistant/apply", proposal);
    const gift = (await groupsNow()).find((g) => g.name === "Okazje")?.categories[0];
    await api("POST", "/transactions", {
      accountId,
      date: "2026-12-06",
      amount: -20000,
      payeeName: "Perfumeria",
      categoryId: gift?.id,
    });
    const res = await t.request({
      method: "POST",
      url: `/api/budgets/${budgetId}/assistant/undo`,
      cookie: admin.cookie,
      payload: result.undo ?? {},
    });
    expect(res.statusCode).toBe(409);
    // Nothing was half-undone.
    const groups = await groupsNow();
    expect(groups.flatMap((g) => g.categories).find((c) => c.id === funId)?.name).toBe(
      "Rozrywka i kino",
    );
  });

  it("warns about a negative Ready to Assign and rejects system categories and duplicates", async () => {
    const inflow = (await groupsNow()).flatMap((g) => g.categories).find((c) => c.systemKind);
    model.steps = [
      use("propose_budget_changes", () => ({
        summary: "x",
        categoryChanges: [{ categoryId: inflow?.id, name: "Hack" }],
      })),
      use("propose_budget_changes", () => ({
        summary: "x",
        newGroups: [{ ref: "g", name: "codzienne" }],
      })),
      use("propose_budget_changes", () => ({
        summary: "Za dużo",
        assignments: [{ categoryId: foodId, add: "1000" }],
      })),
      say("OK"),
    ];
    await chat("Przebuduj budżet");
    const [system, duplicate, negative] = model.results.map((r) => r[0]);
    expect(system).toMatchObject({ isError: true });
    expect(duplicate?.content).toContain("already exists");
    expect(JSON.parse(negative?.content ?? "{}")).toMatchObject({
      readyToAssignAfter: [{ month: "2026-12", readyToAssign: "-800.00" }],
      warning: expect.stringContaining("negative"),
    });
  });

  it("apply checks every id against the budget and rolls back everything on failure", async () => {
    const { proposal } = await proposeGift();
    if (proposal?.kind !== "budget") throw new Error("expected a budget plan");
    const res = await t.request({
      method: "POST",
      url: `/api/budgets/${budgetId}/assistant/apply`,
      cookie: admin.cookie,
      payload: {
        ...proposal,
        categoryChanges: [{ categoryId: "00000000-0000-4000-8000-000000000000", hidden: true }],
      },
    });
    expect(res.statusCode).toBe(404);
    expect((await groupsNow()).some((g) => g.name === "Okazje")).toBe(false);
  });
});
