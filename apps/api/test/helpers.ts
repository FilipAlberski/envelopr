import { todayIso } from "@envelopr/shared";
import type { InjectOptions, LightMyRequestResponse } from "fastify";
import { buildApp } from "../src/app.ts";
import { createAuth } from "../src/auth/auth.ts";
import { loadConfig } from "../src/config.ts";
import { createDatabase } from "../src/db/index.ts";
import type { ImageReader, ModelSessionFactory } from "../src/services/assistant/providers.ts";

export const PASSWORD = "correct horse battery";
const APP_URL = "http://localhost:3000";

export async function createTestApp(
  env: Record<string, string> = {},
  options: { assistantModel?: ModelSessionFactory; assistantImageReader?: ImageReader } = {},
) {
  const config = loadConfig({
    NODE_ENV: "test",
    APP_URL,
    AUTH_SECRET: "test-secret-test-secret-test-secret-1234",
    ...env,
  });
  const database = createDatabase({ pgliteDir: "memory://" });
  await database.migrate();
  const auth = createAuth(database.db, config);
  const clock: { today: string } = { today: todayIso() };
  const app = await buildApp(
    {
      config,
      db: database.db,
      auth,
      today: () => clock.today,
      assistantModel: options.assistantModel,
      assistantImageReader: options.assistantImageReader,
    },
    { logger: false },
  );

  async function request(
    options: InjectOptions & { cookie?: string },
  ): Promise<LightMyRequestResponse> {
    const { cookie, headers, ...rest } = options;
    return app.inject({
      ...rest,
      headers: { origin: APP_URL, ...(cookie ? { cookie } : {}), ...headers },
    });
  }

  /** Registers a user and returns its session cookie header. */
  async function register(
    name: string,
    email: string,
    extra: { inviteToken?: string; password?: string } = {},
  ) {
    const res = await request({
      method: "POST",
      url: "/api/register",
      payload: { name, email, password: extra.password ?? PASSWORD, ...extra },
    });
    if (res.statusCode !== 201) {
      throw new Error(`register ${email} failed: ${res.statusCode} ${res.body}`);
    }
    return { cookie: cookieHeader(res), user: res.json().user as { id: string } };
  }

  async function login(email: string, password = PASSWORD) {
    return request({
      method: "POST",
      url: "/api/auth/sign-in/email",
      payload: { email, password },
    });
  }

  async function invite(adminCookie: string, email?: string) {
    const res = await request({
      method: "POST",
      url: "/api/admin/invites",
      cookie: adminCookie,
      payload: email ? { email } : {},
    });
    if (res.statusCode !== 201) throw new Error(`invite failed: ${res.body}`);
    return res.json().token as string;
  }

  /** Admin + one invited user — the typical couple setup. */
  async function setupCouple() {
    const admin = await register("Filip", "filip@example.com");
    const token = await invite(admin.cookie);
    const partner = await register("Ola", "ola@example.com", { inviteToken: token });
    return { admin, partner };
  }

  return {
    app,
    db: database.db,
    request,
    register,
    login,
    invite,
    setupCouple,
    /** Sets the date the API treats as today. */
    setToday: (date: string) => {
      clock.today = date;
    },
    close: async () => {
      await app.close();
      await database.close();
    },
  };
}

export type TestApp = Awaited<ReturnType<typeof createTestApp>>;

export function cookieHeader(res: LightMyRequestResponse): string {
  const raw = res.headers["set-cookie"];
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  return list.map((c) => c.split(";")[0]).join("; ");
}
