import { BUDGET_ROLES } from "@envelopr/shared";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { auditLog, budgetRole, twoFactor, user } from "../src/db/schema.ts";
import { cookieHeader, createTestApp, PASSWORD, type TestApp } from "./helpers.ts";

let t: TestApp;
beforeEach(async () => {
  t = await createTestApp();
});
afterEach(async () => {
  await t.close();
});

describe("instance setup & registration", () => {
  it("first user becomes instance admin", async () => {
    let status = await t.request({ method: "GET", url: "/api/instance" });
    expect(status.json()).toMatchObject({ needsSetup: true, allowRegistration: false });

    const { cookie } = await t.register("Filip", "Filip@Example.com");
    const me = await t.request({ method: "GET", url: "/api/me", cookie });
    expect(me.statusCode).toBe(200);
    expect(me.json()).toMatchObject({
      name: "Filip",
      email: "filip@example.com",
      isInstanceAdmin: true,
    });

    status = await t.request({ method: "GET", url: "/api/instance" });
    expect(status.json().needsSetup).toBe(false);
  });

  it("requires an invite after setup", async () => {
    await t.register("Filip", "filip@example.com");
    const res = await t.request({
      method: "POST",
      url: "/api/register",
      payload: { name: "Ola", email: "ola@example.com", password: PASSWORD },
    });
    expect(res.statusCode).toBe(403);
  });

  it("allows open registration when enabled", async () => {
    await t.close();
    t = await createTestApp({ ALLOW_REGISTRATION: "true" });
    await t.register("Filip", "filip@example.com");
    const { cookie } = await t.register("Ola", "ola@example.com");
    const me = await t.request({ method: "GET", url: "/api/me", cookie });
    expect(me.json().isInstanceAdmin).toBe(false);
  });

  it("invites are single-use and can be locked to an email", async () => {
    const admin = await t.register("Filip", "filip@example.com");
    const token = await t.invite(admin.cookie, "ola@example.com");

    const check = await t.request({ method: "GET", url: `/api/invites/${token}` });
    expect(check.json()).toEqual({ valid: true, email: "ola@example.com" });

    const wrongEmail = await t.request({
      method: "POST",
      url: "/api/register",
      payload: { name: "X", email: "x@example.com", password: PASSWORD, inviteToken: token },
    });
    expect(wrongEmail.statusCode).toBe(400);

    const { cookie } = await t.register("Ola", "ola@example.com", { inviteToken: token });
    const me = await t.request({ method: "GET", url: "/api/me", cookie });
    expect(me.json().isInstanceAdmin).toBe(false);

    const reuse = await t.request({
      method: "POST",
      url: "/api/register",
      payload: { name: "Y", email: "ola2@example.com", password: PASSWORD, inviteToken: token },
    });
    expect(reuse.statusCode).toBe(400);
    expect((await t.request({ method: "GET", url: `/api/invites/${token}` })).json().valid).toBe(
      false,
    );
  });

  it("releases the invite when the email is already taken", async () => {
    const admin = await t.register("Filip", "filip@example.com");
    const token = await t.invite(admin.cookie);
    const dup = await t.request({
      method: "POST",
      url: "/api/register",
      payload: { name: "F", email: "filip@example.com", password: PASSWORD, inviteToken: token },
    });
    expect(dup.statusCode).toBe(409);
    expect((await t.request({ method: "GET", url: `/api/invites/${token}` })).json().valid).toBe(
      true,
    );
  });

  it("validates input", async () => {
    const res = await t.request({
      method: "POST",
      url: "/api/register",
      payload: { name: "F", email: "not-an-email", password: "short" },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toBe("validation_error");
  });

  it("public sign-up endpoint of better-auth is disabled", async () => {
    await t.register("Filip", "filip@example.com");
    const res = await t.request({
      method: "POST",
      url: "/api/auth/sign-up/email",
      payload: { name: "Evil", email: "evil@example.com", password: PASSWORD },
    });
    expect(res.statusCode).toBeGreaterThanOrEqual(400);
    const login = await t.login("evil@example.com");
    expect(login.statusCode).toBe(401);
  });
});

describe("login & sessions", () => {
  it("logs in with email and password and logs out", async () => {
    await t.register("Filip", "filip@example.com");
    expect((await t.login("filip@example.com", "wrong password!!")).statusCode).toBe(401);

    const res = await t.login("filip@example.com");
    expect(res.statusCode).toBe(200);
    const cookie = cookieHeader(res);
    expect((await t.request({ method: "GET", url: "/api/me", cookie })).statusCode).toBe(200);

    const out = await t.request({ method: "POST", url: "/api/auth/sign-out", cookie });
    expect(out.statusCode).toBe(200);
    expect((await t.request({ method: "GET", url: "/api/me", cookie })).statusCode).toBe(401);
  });

  it("rejects anonymous access", async () => {
    expect((await t.request({ method: "GET", url: "/api/me" })).statusCode).toBe(401);
    expect((await t.request({ method: "GET", url: "/api/budgets" })).statusCode).toBe(401);
  });
});

describe("admin", () => {
  it("only instance admins can manage users and invites", async () => {
    const { partner } = await t.setupCouple();
    for (const url of ["/api/admin/users", "/api/admin/invites"]) {
      const res = await t.request({ method: "GET", url, cookie: partner.cookie });
      expect(res.statusCode).toBe(403);
    }
  });

  it("admin password reset logs the user out and sets a new password", async () => {
    const { admin, partner } = await t.setupCouple();
    const res = await t.request({
      method: "POST",
      url: `/api/admin/users/${partner.user.id}/reset-password`,
      cookie: admin.cookie,
      payload: { newPassword: "a brand new password" },
    });
    expect(res.statusCode).toBe(204);
    const me = await t.request({ method: "GET", url: "/api/me", cookie: partner.cookie });
    expect(me.statusCode).toBe(401);
    expect((await t.login("ola@example.com")).statusCode).toBe(401);
    expect((await t.login("ola@example.com", "a brand new password")).statusCode).toBe(200);
  });

  it("only an admin can disable 2FA, revoking every login and recording an instance audit entry", async () => {
    const { admin, partner } = await t.setupCouple();
    const secondSession = cookieHeader(await t.login("ola@example.com"));
    // Seed the verified factor that Better Auth would store after setup.
    await t.db.insert(twoFactor).values({
      id: crypto.randomUUID(),
      userId: partner.user.id,
      secret: "unused",
      backupCodes: "unused",
      verified: true,
    });
    await t.db.update(user).set({ twoFactorEnabled: true }).where(eq(user.id, partner.user.id));
    const url = `/api/admin/users/${partner.user.id}/disable-2fa`;
    const before = await t.login("ola@example.com");
    expect(before.json()).toMatchObject({ twoFactorRedirect: true });
    expect((await t.request({ method: "POST", url, cookie: partner.cookie })).statusCode).toBe(403);
    expect((await t.login("ola@example.com")).json()).toMatchObject({ twoFactorRedirect: true });

    expect((await t.request({ method: "POST", url, cookie: admin.cookie })).statusCode).toBe(204);
    for (const cookie of [partner.cookie, secondSession]) {
      expect((await t.request({ method: "GET", url: "/api/me", cookie })).statusCode).toBe(401);
    }
    const login = await t.login("ola@example.com");
    expect(login.statusCode).toBe(200);
    expect(login.json().twoFactorRedirect).toBeUndefined();
    const me = await t.request({ method: "GET", url: "/api/me", cookie: cookieHeader(login) });
    expect(me.json()).toMatchObject({ id: partner.user.id, twoFactorEnabled: false });
    expect(
      await t.db.select().from(twoFactor).where(eq(twoFactor.userId, partner.user.id)),
    ).toHaveLength(0);
    const entries = await t.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, "user.two_factor_disabled"));
    expect(entries).toEqual([
      expect.objectContaining({ budgetId: null, userId: admin.user.id, entityId: partner.user.id }),
    ]);
  });
});

it("budget_role enum matches shared roles", () => {
  expect([...budgetRole.enumValues].sort()).toEqual([...BUDGET_ROLES].sort());
});
