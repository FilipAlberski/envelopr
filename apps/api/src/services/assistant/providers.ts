import Anthropic from "@anthropic-ai/sdk";
import type { AssistantChatMessage, AssistantEffort, AssistantProvider } from "@envelopr/shared";

/** Provider settings with the decrypted key — never sent to the browser. */
export interface ModelConfig {
  provider: AssistantProvider;
  baseUrl: string | null;
  model: string;
  apiKey: string;
  effort: AssistantEffort | null;
}

export interface ToolSpec {
  name: string;
  description: string;
  /** JSON Schema of the tool input (an object). */
  parameters: Record<string, unknown>;
}

export interface ToolCall {
  id: string;
  name: string;
  /** Parsed JSON, or the raw text when the model sent invalid JSON. */
  input: unknown;
}

export interface ModelTurn {
  text: string;
  toolCalls: ToolCall[];
  stop: "end" | "tool_use" | "max_tokens" | "refusal";
}

export interface ToolResult {
  id: string;
  content: string;
  isError?: boolean;
}

/** One conversation with the model; keeps the provider's native message format inside. */
export interface ModelSession {
  next(): Promise<ModelTurn>;
  addToolResults(results: ToolResult[]): void;
}

export interface SessionRequest {
  system: string;
  messages: AssistantChatMessage[];
  tools: ToolSpec[];
}

export type ModelSessionFactory = (config: ModelConfig, request: SessionRequest) => ModelSession;

export interface ImageInput {
  mediaType: "image/jpeg" | "image/png" | "image/webp";
  /** Base64 without the data: prefix. */
  data: string;
}

/**
 * Sends one image with an instruction and returns the model's JSON answer as text.
 * `schema` is a strict JSON Schema; Claude enforces it, other providers are asked to follow it.
 */
export type ImageReader = (
  config: ModelConfig,
  request: { image: ImageInput; prompt: string; schema: Record<string, unknown> },
) => Promise<string>;

/** A provider failure with a message that can be shown to the user (Polish). */
export class ProviderError extends Error {
  override name = "ProviderError";
}

const TIMEOUT_MS = 120_000;

// ---------------------------------------------------------------------------
// Claude (Anthropic Messages API)
// ---------------------------------------------------------------------------

/** Models that accept server-side refusal fallbacks (`fallbacks: "default"`). */
const FALLBACK_MODELS = /^claude-(fable-5|mythos-5|opus-5|sonnet-5-5)/;

function anthropicError(error: unknown): never {
  if (error instanceof Anthropic.AuthenticationError) {
    throw new ProviderError("Dostawca AI odrzucił klucz API. Sprawdź ustawienia asystenta.");
  }
  if (error instanceof Anthropic.PermissionDeniedError) {
    throw new ProviderError("Klucz API nie ma dostępu do tego modelu.");
  }
  if (error instanceof Anthropic.NotFoundError) {
    throw new ProviderError("Dostawca AI nie zna tego modelu. Sprawdź nazwę modelu.");
  }
  if (error instanceof Anthropic.RateLimitError) {
    throw new ProviderError("Przekroczono limit zapytań u dostawcy AI. Spróbuj za chwilę.");
  }
  if (error instanceof Anthropic.APIConnectionError) {
    throw new ProviderError("Nie udało się połączyć z dostawcą AI.");
  }
  if (error instanceof Anthropic.APIError) {
    throw new ProviderError(`Dostawca AI zwrócił błąd ${error.status ?? ""}: ${error.message}`);
  }
  throw error;
}

function anthropicSession(config: ModelConfig, request: SessionRequest): ModelSession {
  const client = new Anthropic({
    apiKey: config.apiKey,
    baseURL: config.baseUrl ?? undefined,
    timeout: TIMEOUT_MS,
  });
  const messages: Anthropic.Beta.BetaMessageParam[] = request.messages.map((m) => ({
    role: m.role,
    content: m.content,
  }));
  const tools: Anthropic.Beta.BetaTool[] = request.tools.map((tool) => ({
    name: tool.name,
    description: tool.description,
    input_schema: tool.parameters as Anthropic.Beta.BetaTool.InputSchema,
  }));
  const fallback = FALLBACK_MODELS.test(config.model);

  return {
    async next() {
      const response = await client.beta.messages
        .create({
          model: config.model,
          max_tokens: 16000,
          // The system prompt and tools are stable within a conversation: cache them.
          system: [{ type: "text", text: request.system, cache_control: { type: "ephemeral" } }],
          tools,
          messages,
          ...(config.effort ? { output_config: { effort: config.effort } } : {}),
          ...(fallback
            ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const }
            : {}),
        })
        .catch(anthropicError);
      // Keep every block (thinking, fallback markers) unchanged for the next request.
      messages.push({ role: "assistant", content: response.content });
      const text = response.content
        .flatMap((block) => (block.type === "text" ? [block.text] : []))
        .join("");
      const toolCalls = response.content.flatMap((block) =>
        block.type === "tool_use" ? [{ id: block.id, name: block.name, input: block.input }] : [],
      );
      const stop =
        response.stop_reason === "refusal"
          ? "refusal"
          : response.stop_reason === "max_tokens"
            ? "max_tokens"
            : toolCalls.length > 0
              ? "tool_use"
              : "end";
      return { text, toolCalls, stop };
    },
    addToolResults(results) {
      messages.push({
        role: "user",
        content: results.map((result) => ({
          type: "tool_result" as const,
          tool_use_id: result.id,
          content: result.content,
          is_error: result.isError ?? false,
        })),
      });
    },
  };
}

/** Claude 5 models take `effort`; low effort is plenty for reading a receipt. */
const EFFORT_MODELS = /^claude-[a-z]+-5/;

const anthropicImageReader: ImageReader = async (config, { image, prompt, schema }) => {
  const client = new Anthropic({
    apiKey: config.apiKey,
    baseURL: config.baseUrl ?? undefined,
    timeout: TIMEOUT_MS,
  });
  const response = await client.messages
    .create({
      model: config.model,
      max_tokens: 8000,
      output_config: {
        format: { type: "json_schema", schema },
        ...(EFFORT_MODELS.test(config.model) ? { effort: "low" as const } : {}),
      },
      messages: [
        {
          role: "user",
          content: [
            {
              type: "image",
              source: { type: "base64", media_type: image.mediaType, data: image.data },
            },
            { type: "text", text: prompt },
          ],
        },
      ],
    })
    .catch(anthropicError);
  if (response.stop_reason === "refusal") {
    throw new ProviderError("Model odmówił odczytania tego zdjęcia.");
  }
  if (response.stop_reason === "max_tokens") {
    throw new ProviderError("Paragon jest za długi do odczytania w całości.");
  }
  return response.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join("");
};

// ---------------------------------------------------------------------------
// OpenAI-compatible Chat Completions (OpenCode Go, OpenRouter, Ollama, LM Studio, …)
// ---------------------------------------------------------------------------

interface OpenAiToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

interface OpenAiMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  tool_calls?: OpenAiToolCall[];
  tool_call_id?: string;
}

interface OpenAiResponse {
  choices?: { message?: OpenAiMessage; finish_reason?: string | null }[];
  error?: { message?: string };
}

function parseArguments(raw: string): unknown {
  if (!raw.trim()) return {};
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

async function openAiRequest(config: ModelConfig, body: unknown): Promise<OpenAiResponse> {
  const url = `${(config.baseUrl ?? "").replace(/\/+$/, "")}/chat/completions`;
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${config.apiKey}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new ProviderError("Nie udało się połączyć z dostawcą AI. Sprawdź adres API.");
  }
  const text = await res.text();
  let json: OpenAiResponse = {};
  try {
    json = text ? (JSON.parse(text) as OpenAiResponse) : {};
  } catch {}
  if (res.status === 401 || res.status === 403) {
    throw new ProviderError("Dostawca AI odrzucił klucz API. Sprawdź ustawienia asystenta.");
  }
  if (res.status === 404) {
    throw new ProviderError("Nie znaleziono API lub modelu. Sprawdź adres i nazwę modelu.");
  }
  if (res.status === 429) {
    throw new ProviderError("Przekroczono limit zapytań u dostawcy AI. Spróbuj za chwilę.");
  }
  if (!res.ok) {
    const detail = json.error?.message ?? text.slice(0, 200);
    throw new ProviderError(`Dostawca AI zwrócił błąd ${res.status}: ${detail}`);
  }
  return json;
}

function openAiSession(config: ModelConfig, request: SessionRequest): ModelSession {
  const messages: OpenAiMessage[] = [
    { role: "system", content: request.system },
    ...request.messages.map((m) => ({ role: m.role, content: m.content })),
  ];
  const tools = request.tools.map((tool) => ({
    type: "function" as const,
    function: { name: tool.name, description: tool.description, parameters: tool.parameters },
  }));

  return {
    async next() {
      const response = await openAiRequest(config, {
        model: config.model,
        messages,
        tools,
        ...(config.effort ? { reasoning_effort: config.effort } : {}),
      });
      const choice = response.choices?.[0];
      const message = choice?.message;
      if (!message) throw new ProviderError("Dostawca AI zwrócił pustą odpowiedź.");
      const calls = message.tool_calls ?? [];
      messages.push({ role: "assistant", content: message.content ?? null, tool_calls: calls });
      if (calls.length === 0) delete messages.at(-1)?.tool_calls;
      const toolCalls = calls.map((call) => ({
        id: call.id,
        name: call.function.name,
        input: parseArguments(call.function.arguments ?? ""),
      }));
      const stop =
        choice.finish_reason === "length"
          ? "max_tokens"
          : choice.finish_reason === "content_filter"
            ? "refusal"
            : toolCalls.length > 0
              ? "tool_use"
              : "end";
      return { text: message.content ?? "", toolCalls, stop };
    },
    addToolResults(results) {
      for (const result of results) {
        messages.push({
          role: "tool",
          tool_call_id: result.id,
          content: result.isError ? `Error: ${result.content}` : result.content,
        });
      }
    },
  };
}

const openAiImageReader: ImageReader = async (config, { image, prompt, schema }) => {
  const response = await openAiRequest(config, {
    model: config.model,
    messages: [
      {
        role: "user",
        content: [
          { type: "image_url", image_url: { url: `data:${image.mediaType};base64,${image.data}` } },
          {
            type: "text",
            text: `${prompt}\n\nAnswer with JSON only, matching this JSON Schema:\n${JSON.stringify(schema)}`,
          },
        ],
      },
    ],
  });
  const content = response.choices?.[0]?.message?.content;
  if (!content) throw new ProviderError("Model nie odczytał zdjęcia (pusta odpowiedź).");
  return content;
};

export const readImage: ImageReader = (config, request) =>
  config.provider === "anthropic"
    ? anthropicImageReader(config, request)
    : openAiImageReader(config, request);

export const createModelSession: ModelSessionFactory = (config, request) =>
  config.provider === "anthropic"
    ? anthropicSession(config, request)
    : openAiSession(config, request);
