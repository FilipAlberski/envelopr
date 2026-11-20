import type { InstanceStatusDto, UserDto } from "@envelopr/shared";
import { registerSchema } from "@envelopr/shared";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import pkg from "../../package.json" with { type: "json" };
import type { SessionUser } from "../auth/auth.ts";
import type { AppDeps } from "../context.ts";
import { invites } from "../db/schema.ts";
import type { Guards } from "../guards.ts";
import { audit } from "../lib/audit.ts";
import { badRequest, forbidden } from "../lib/errors.ts";
import { authHeaders, forwardCookies } from "../lib/http.ts";
import { countUsers, createUserWithPassword } from "../lib/users.ts";

export function toUserDto(u: SessionUser): UserDto {
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    isInstanceAdmin: Boolean(u.isInstanceAdmin),
    twoFactorEnabled: Boolean(u.twoFactorEnabled),
  };
}

export async function instanceRoutes(app: FastifyInstance, deps: AppDeps & { guards: Guards }) {
  const { db, auth, config, guards } = deps;

  app.get("/api/instance", async (): Promise<InstanceStatusDto> => {
    return {
      needsSetup: (await countUsers(db)) === 0,
      allowRegistration: config.ALLOW_REGISTRATION,
      version: pkg.version,
    };
  });

  app.get("/api/me", { preHandler: guards.requireUser }, async (request) => {
    // biome-ignore lint/style/noNonNullAssertion: guaranteed by requireUser
    return toUserDto(request.user!);
  });

  /** Public: lets the registration page check an invite link before showing the form. */
  app.get<{ Params: { token: string } }>("/api/invites/:token", async (request) => {
    const [invite] = await db
      .select({ email: invites.email })
      .from(invites)
      .where(
        and(
          eq(invites.token, request.params.token),
          isNull(invites.usedAt),
          gt(invites.expiresAt, new Date()),
        ),
      )
      .limit(1);
    return invite ? { valid: true, email: invite.email } : { valid: false, email: null };
  });

  /**
   * Registration. Allowed when:
   *  - no user exists yet (first-run setup → the new user becomes instance admin), or
   *  - a valid invite token is supplied, or
   *  - ALLOW_REGISTRATION=true.
   * On success the user is logged in (session cookie is set).
   */
  app.post("/api/register", async (request, reply) => {
    const input = registerSchema.parse(request.body);
    const isFirstUser = (await countUsers(db)) === 0;

    let claimedInviteId: string | null = null;
    if (!isFirstUser && input.inviteToken) {
      // Atomically claim the invite so it can't be used twice.
      const [claimed] = await db
        .update(invites)
        .set({ usedAt: new Date() })
        .where(
          and(
            eq(invites.token, input.inviteToken),
            isNull(invites.usedAt),
            gt(invites.expiresAt, new Date()),
            sql`(${invites.email} is null or ${invites.email} = ${input.email})`,
          ),
        )
        .returning({ id: invites.id });
      if (!claimed) {
        throw badRequest(
          "Zaproszenie jest nieważne, wygasło lub dotyczy innego adresu email",
          "invalid_invite",
        );
      }
      claimedInviteId = claimed.id;
    } else if (!isFirstUser && !config.ALLOW_REGISTRATION) {
      throw forbidden("Rejestracja jest możliwa tylko z zaproszeniem");
    }

    let created: Awaited<ReturnType<typeof createUserWithPassword>>;
    try {
      created = await createUserWithPassword(db, auth, {
        name: input.name,
        email: input.email,
        password: input.password,
        isInstanceAdmin: isFirstUser,
      });
    } catch (err) {
      if (claimedInviteId) {
        // Give the invite back if account creation failed.
        await db.update(invites).set({ usedAt: null }).where(eq(invites.id, claimedInviteId));
      }
      throw err;
    }

    if (claimedInviteId) {
      await db.update(invites).set({ usedBy: created.id }).where(eq(invites.id, claimedInviteId));
    }
    await audit(db, {
      userId: created.id,
      action: isFirstUser ? "instance.setup" : "user.register",
      entityType: "user",
      entityId: created.id,
      data: claimedInviteId ? { inviteId: claimedInviteId } : undefined,
    });

    const response = await auth.api.signInEmail({
      body: { email: input.email, password: input.password, rememberMe: true },
      headers: authHeaders(request),
      asResponse: true,
    });
    forwardCookies(reply, response);
    reply.status(201);
    return {
      user: {
        id: created.id,
        name: created.name,
        email: created.email,
        isInstanceAdmin: isFirstUser,
      } satisfies UserDto,
    };
  });
}
