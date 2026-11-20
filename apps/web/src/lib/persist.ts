import {
  type PersistedClient,
  type Persister,
  persistQueryClientRestore,
  persistQueryClientSubscribe,
} from "@tanstack/query-persist-client-core";
import type { QueryClient } from "@tanstack/react-query";
import { idbDelete, idbGet, idbSet } from "./idb";

/**
 * Keeps the last fetched budget data on the device so the app opens without a connection
 * to the server (e.g. away from home). Cleared on logout.
 */
const KEY = "query-cache";
const MAX_AGE = 30 * 24 * 60 * 60 * 1000;
// A new build may change the shape of API responses; start from fresh data then.
const BUSTER = import.meta.env.VITE_BUILD_ID ?? "dev";

function throttled(write: (client: PersistedClient) => Promise<unknown>, wait: number) {
  let scheduled = false;
  let latest: PersistedClient | undefined;
  return (client: PersistedClient) => {
    latest = client;
    if (scheduled) return;
    scheduled = true;
    setTimeout(() => {
      scheduled = false;
      if (latest) void write(latest).catch(() => {});
    }, wait);
  };
}

const persister: Persister = {
  persistClient: throttled((client) => idbSet("cache", KEY, client), 1000),
  restoreClient: () => idbGet<PersistedClient>("cache", KEY),
  removeClient: () => idbDelete("cache", KEY),
};

const options = (queryClient: QueryClient) => ({
  queryClient,
  persister,
  maxAge: MAX_AGE,
  buster: BUSTER,
});

/** Restores saved data (bounded wait, never fails) and keeps saving changes afterwards. */
export async function persistQueryCache(queryClient: QueryClient) {
  if (typeof indexedDB === "undefined") return;
  try {
    await Promise.race([
      persistQueryClientRestore(options(queryClient)),
      new Promise((resolve) => setTimeout(resolve, 2000)),
    ]);
  } catch {
    // Unreadable or outdated data: start empty.
  }
  // Saved data is shown at once but always refreshed from the server when it is reachable.
  void queryClient.invalidateQueries({ refetchType: "none" });
  persistQueryClientSubscribe(options(queryClient));
}

export async function clearPersistedQueryCache() {
  if (typeof indexedDB === "undefined") return;
  await idbDelete("cache", KEY).catch(() => {});
}
