import { api } from "./api";

/**
 * Thin client for the better-auth endpoints we use. Kept dependency-free on purpose
 * (the official client adds a lot of bundle weight for three calls).
 */
export const authClient = {
  signIn: (input: { email: string; password: string; rememberMe?: boolean }) =>
    api<unknown>("/api/auth/sign-in/email", { method: "POST", body: input }),
  signOut: () => api<unknown>("/api/auth/sign-out", { method: "POST", body: {} }),
  changePassword: (input: {
    currentPassword: string;
    newPassword: string;
    revokeOtherSessions?: boolean;
  }) => api<unknown>("/api/auth/change-password", { method: "POST", body: input }),
};
