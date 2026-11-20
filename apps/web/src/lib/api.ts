import type { ApiErrorDto } from "@envelopr/shared";

export class ApiError extends Error {
  override name = "ApiError";
  readonly status: number;
  readonly code: string;
  readonly issues: ApiErrorDto["issues"];

  constructor(status: number, body: Partial<ApiErrorDto>) {
    super(body.message ?? `HTTP ${status}`);
    this.status = status;
    this.code = body.error ?? "unknown";
    this.issues = body.issues;
  }
}

type Method = "GET" | "POST" | "PATCH" | "PUT" | "DELETE";

export async function api<T>(
  path: string,
  options: { method?: Method; body?: unknown /** Milliseconds. */; timeout?: number } = {},
) {
  const res = await fetch(path, {
    method: options.method ?? "GET",
    credentials: "same-origin",
    headers: options.body !== undefined ? { "content-type": "application/json" } : undefined,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    signal: options.timeout ? AbortSignal.timeout(options.timeout) : undefined,
  });
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  if (!res.ok) {
    // A reverse proxy may answer with an HTML error page when the app is down.
    let body: Partial<ApiErrorDto> = {};
    try {
      body = text ? JSON.parse(text) : {};
    } catch {}
    throw new ApiError(res.status, body);
  }
  return (text ? JSON.parse(text) : undefined) as T;
}

/** The server's (Polish) message, or the fallback for network failures and unknown errors. */
export const errorMessage = (err: unknown, fallback: string) =>
  err instanceof ApiError && err.message ? err.message : fallback;
