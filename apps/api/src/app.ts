import { existsSync } from "node:fs";
import path from "node:path";
import fastifyStatic from "@fastify/static";
import { sql } from "drizzle-orm";
import Fastify, { type FastifyServerOptions } from "fastify";
import { ZodError } from "zod";
import type { AppDeps } from "./context.ts";
import { createGuards } from "./guards.ts";
import { HttpError } from "./lib/errors.ts";
import { authHeaders, sendFetchResponse } from "./lib/http.ts";
import { accountRoutes } from "./routes/accounts.ts";
import { adminRoutes } from "./routes/admin.ts";
import { assistantRoutes } from "./routes/assistant.ts";
import { budgetMonthRoutes } from "./routes/budget-months.ts";
import { budgetRoutes } from "./routes/budgets.ts";
import { categoryRoutes } from "./routes/categories.ts";
import { dataRoutes } from "./routes/data.ts";
import { insightsRoutes } from "./routes/insights.ts";
import { instanceRoutes } from "./routes/instance.ts";
import { scheduleRoutes } from "./routes/schedules.ts";
import { transactionRoutes } from "./routes/transactions.ts";

export async function buildApp(deps: AppDeps, options: FastifyServerOptions = {}) {
  const app = Fastify({ trustProxy: true, ...options });
  const guards = createGuards(deps);

  app.decorateRequest("user", null);
  app.decorateRequest("budget", null);

  // Accept empty JSON bodies (e.g. POST /api/auth/sign-out from some clients).
  app.removeContentTypeParser("application/json");
  app.addContentTypeParser("application/json", { parseAs: "string" }, (_req, body, done) => {
    if (body === "") return done(null, undefined);
    try {
      done(null, JSON.parse(body as string));
    } catch {
      done(new HttpError(400, "invalid_json", "Nieprawidłowy JSON"), undefined);
    }
  });

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof ZodError) {
      return reply.status(400).send({
        error: "validation_error",
        message: error.issues[0]?.message ?? "Nieprawidłowe dane",
        issues: error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
      });
    }
    if (error instanceof HttpError) {
      return reply.status(error.statusCode).send({ error: error.code, message: error.message });
    }
    const statusCode = (error as { statusCode?: number }).statusCode;
    if (statusCode && statusCode < 500) {
      return reply
        .status(statusCode)
        .send({ error: "bad_request", message: (error as Error).message });
    }
    request.log.error(error);
    return reply.status(500).send({ error: "internal", message: "Wewnętrzny błąd serwera" });
  });

  app.get("/healthz", async (_request, reply) => {
    try {
      await deps.db.execute(sql`select 1`);
      return { status: "ok" };
    } catch {
      return reply.status(503).send({ status: "db_unavailable" });
    }
  });

  // better-auth: /api/auth/sign-in/email, /api/auth/sign-out, /api/auth/get-session, ...
  app.route({
    method: ["GET", "POST"],
    url: "/api/auth/*",
    async handler(request, reply) {
      const url = new URL(request.url, deps.config.APP_URL);
      const body =
        request.method === "POST" && request.body !== undefined
          ? JSON.stringify(request.body)
          : undefined;
      const fetchRequest = new Request(url, {
        method: request.method,
        headers: authHeaders(request),
        body,
      });
      return sendFetchResponse(reply, await deps.auth.handler(fetchRequest));
    },
  });

  const routeDeps = { ...deps, guards };
  await app.register(async (scope) => instanceRoutes(scope, routeDeps));
  await app.register(async (scope) => insightsRoutes(scope, routeDeps));
  await app.register(async (scope) => dataRoutes(scope, routeDeps));
  await app.register(async (scope) => budgetRoutes(scope, routeDeps));
  await app.register(async (scope) => accountRoutes(scope, routeDeps));
  await app.register(async (scope) => categoryRoutes(scope, routeDeps));
  await app.register(async (scope) => budgetMonthRoutes(scope, routeDeps));
  await app.register(async (scope) => transactionRoutes(scope, routeDeps));
  await app.register(async (scope) => scheduleRoutes(scope, routeDeps));
  await app.register(async (scope) => adminRoutes(scope, routeDeps));
  await app.register(async (scope) => assistantRoutes(scope, routeDeps));

  // Serve the built SPA (single container deployment).
  const webDist = deps.config.WEB_DIST ? path.resolve(deps.config.WEB_DIST) : null;
  if (webDist && existsSync(path.join(webDist, "index.html"))) {
    await app.register(fastifyStatic, { root: webDist, wildcard: false });
    app.setNotFoundHandler((request, reply) => {
      if (request.method === "GET" && !request.url.startsWith("/api/")) {
        return reply.type("text/html").sendFile("index.html");
      }
      return reply.status(404).send({ error: "not_found", message: "Nie znaleziono" });
    });
  } else {
    app.setNotFoundHandler((_request, reply) =>
      reply.status(404).send({ error: "not_found", message: "Nie znaleziono" }),
    );
  }

  return app;
}
