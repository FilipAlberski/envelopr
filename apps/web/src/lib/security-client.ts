import { passkeyClient } from "@better-auth/passkey/client";
import { createAuthClient } from "better-auth/client";

export const passkeys = createAuthClient({ plugins: [passkeyClient()] });
