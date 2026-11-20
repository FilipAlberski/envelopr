import type { CreateTransactionInput, TransactionDto } from "@envelopr/shared";
import { ApiError, api } from "./api";
import { idbDelete, idbSet, idbValues } from "./idb";

/**
 * New transactions that could not reach the server (no connection, phone away from home)
 * wait here and are sent later. Each one carries its own id, so the server creates it only
 * once even when a request is retried after a timeout.
 */
export interface OutboxItem {
  id: string;
  budgetId: string;
  userId: string;
  input: CreateTransactionInput & { id: string };
  createdAt: number;
  /** Set when the server rejected the transaction; it then waits for the user to discard it. */
  error?: string;
}

let items: OutboxItem[] = [];
let loaded: Promise<void> | undefined;
const listeners = new Set<() => void>();

function publish(next: OutboxItem[]) {
  items = next.toSorted((a, b) => a.createdAt - b.createdAt);
  for (const listener of listeners) listener();
}

export function loadOutbox() {
  loaded ??= idbValues<OutboxItem>("outbox")
    .then(publish)
    .catch(() => publish([]));
  return loaded;
}

export function subscribeOutbox(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const outboxSnapshot = () => items;

export async function enqueue(item: OutboxItem) {
  await loadOutbox();
  await idbSet("outbox", item.id, item);
  publish([...items.filter((other) => other.id !== item.id), item]);
}

export async function discard(id: string) {
  await idbDelete("outbox", id);
  publish(items.filter((item) => item.id !== id));
}

/** Network failures and gateway errors (server down behind a proxy) are worth retrying. */
export function isConnectionError(error: unknown) {
  if (error instanceof ApiError) return [502, 503, 504].includes(error.status);
  return (
    error instanceof TypeError || (error instanceof DOMException && error.name === "TimeoutError")
  );
}

/** Sends a new transaction; gives up quickly on a bad connection so it can be queued. */
export function postTransaction(budgetId: string, input: CreateTransactionInput) {
  return api<TransactionDto>(`/api/budgets/${budgetId}/transactions`, {
    method: "POST",
    body: input,
    timeout: 10_000,
  });
}

let flushing: Promise<string[]> | undefined;

/**
 * Sends the user's queued transactions in order. Stops at the first connection problem;
 * a rejected transaction is kept with its error message. Returns the budgets that changed.
 */
export function flushOutbox(userId: string): Promise<string[]> {
  flushing ??= (async () => {
    await loadOutbox();
    const changed = new Set<string>();
    for (const item of items) {
      if (item.userId !== userId || item.error) continue;
      try {
        await postTransaction(item.budgetId, item.input);
        await discard(item.id);
        changed.add(item.budgetId);
      } catch (error) {
        if (isConnectionError(error)) break;
        // Logged out or session expired: keep everything until the user signs in again.
        if (error instanceof ApiError && error.status === 401) break;
        const rejected = {
          ...item,
          error: error instanceof Error ? error.message : String(error),
        };
        await idbSet("outbox", item.id, rejected);
        publish(items.map((other) => (other.id === item.id ? rejected : other)));
      }
    }
    return [...changed];
  })().finally(() => {
    flushing = undefined;
  });
  return flushing;
}

// --- Server reachability ----------------------------------------------------

let reachable = true;
const reachabilityListeners = new Set<() => void>();

/** Called on every API result; drives the "showing saved data" notice. */
export function setServerReachable(next: boolean) {
  if (next === reachable) return;
  reachable = next;
  for (const listener of reachabilityListeners) listener();
}

export function subscribeReachability(listener: () => void) {
  reachabilityListeners.add(listener);
  return () => reachabilityListeners.delete(listener);
}

export const reachabilitySnapshot = () => reachable;
