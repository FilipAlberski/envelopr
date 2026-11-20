import { api } from "./api";

/** Password and two-factor endpoints. WebAuthn loads its client on demand. */
export const authClient = {
  signIn: (input: { email: string; password: string; rememberMe?: boolean }) =>
    api<{ twoFactorRedirect?: boolean }>("/api/auth/sign-in/email", {
      method: "POST",
      body: input,
    }),
  verifySecondFactor: (code: string, recovery: boolean) =>
    api<unknown>(`/api/auth/two-factor/${recovery ? "verify-backup-code" : "verify-totp"}`, {
      method: "POST",
      body: { code },
    }),
  enableTotp: (password: string) =>
    api<{ totpURI: string; backupCodes: string[] }>("/api/auth/two-factor/enable", {
      method: "POST",
      body: { password },
    }),
  disableTotp: (password: string) =>
    api<unknown>("/api/auth/two-factor/disable", { method: "POST", body: { password } }),
  signOut: () => api<unknown>("/api/auth/sign-out", { method: "POST", body: {} }),
  changePassword: (input: {
    currentPassword: string;
    newPassword: string;
    revokeOtherSessions?: boolean;
  }) => api<unknown>("/api/auth/change-password", { method: "POST", body: input }),
};
