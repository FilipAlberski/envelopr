import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from "node:crypto";

/**
 * Encrypts small secrets (provider API keys) stored in the database with AES-256-GCM.
 * The key is derived from AUTH_SECRET, so a database dump alone does not reveal them.
 * Changing AUTH_SECRET makes stored secrets unreadable: they have to be entered again.
 */
export function createSecretBox(secret: string, purpose: string) {
  const key = Buffer.from(hkdfSync("sha256", secret, "envelopr", purpose, 32));

  return {
    seal(plain: string): string {
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key, iv);
      const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
      const parts = [iv, cipher.getAuthTag(), body].map((part) => part.toString("base64url"));
      return ["v1", ...parts].join(".");
    },
    /** Null when the value was sealed with another secret or is damaged. */
    open(sealed: string): string | null {
      const [version, iv, tag, body] = sealed.split(".");
      if (version !== "v1" || !iv || !tag || !body) return null;
      try {
        const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"));
        decipher.setAuthTag(Buffer.from(tag, "base64url"));
        return Buffer.concat([
          decipher.update(Buffer.from(body, "base64url")),
          decipher.final(),
        ]).toString("utf8");
      } catch {
        return null;
      }
    },
  };
}
