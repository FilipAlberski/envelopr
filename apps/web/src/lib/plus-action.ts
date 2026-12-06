import { useSyncExternalStore } from "react";

/** What the phone's + button does first; the other way stays one long press away. */
export type PlusAction = "ai" | "manual";

const STORAGE_KEY = "envelopr.plusAction";
const listeners = new Set<() => void>();

function read(): PlusAction {
  try {
    return localStorage.getItem(STORAGE_KEY) === "manual" ? "manual" : "ai";
  } catch {
    return "ai";
  }
}

export function setPlusAction(action: PlusAction) {
  try {
    localStorage.setItem(STORAGE_KEY, action);
  } catch {}
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

/** Stored per device: it is about the phone in your hand, not the account. */
export function usePlusAction(): PlusAction {
  return useSyncExternalStore(subscribe, read, () => "ai");
}
