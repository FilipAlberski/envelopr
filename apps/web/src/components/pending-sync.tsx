import type { UserDto } from "@envelopr/shared";
import { useQueryClient } from "@tanstack/react-query";
import { CloudOff, RefreshCw, X } from "lucide-react";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { formatDate } from "@/lib/ledger";
import {
  discard,
  flushOutbox,
  loadOutbox,
  outboxSnapshot,
  reachabilitySnapshot,
  subscribeOutbox,
  subscribeReachability,
} from "@/lib/outbox";
import { invalidateLedger } from "@/lib/queries";
import { Money } from "./money";

const RETRY_MS = 30_000;

/**
 * Sends transactions queued offline (on start, when the network or the app comes back, and
 * every 30 s while something waits) and shows what is still pending or was rejected.
 */
export function PendingSync({ me }: { me: UserDto }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const all = useSyncExternalStore(subscribeOutbox, outboxSnapshot);
  const reachable = useSyncExternalStore(subscribeReachability, reachabilitySnapshot);
  const mine = all.filter((item) => item.userId === me.id);
  const waiting = mine.filter((item) => !item.error);
  const rejected = mine.filter((item) => item.error);
  const [sending, setSending] = useState(false);

  const flush = useCallback(async () => {
    setSending(true);
    try {
      const changed = await flushOutbox(me.id);
      await Promise.all(changed.map((budgetId) => invalidateLedger(qc, budgetId)));
    } finally {
      setSending(false);
    }
  }, [me.id, qc]);

  useEffect(() => {
    void loadOutbox().then(flush);
    const onVisible = () => document.visibilityState === "visible" && void flush();
    window.addEventListener("online", flush);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("online", flush);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [flush]);

  useEffect(() => {
    if (waiting.length === 0) return;
    const timer = setInterval(() => void flush(), RETRY_MS);
    return () => clearInterval(timer);
  }, [waiting.length, flush]);

  if (reachable && mine.length === 0) return null;

  return (
    <section
      aria-label={t("offline.title")}
      className="mb-5 grid gap-2 rounded-xl border border-amber-300/70 bg-amber-50 px-4 py-3 text-sm text-amber-950 dark:border-amber-500/40 dark:bg-amber-950/40 dark:text-amber-100"
    >
      {!reachable && (
        <p className="flex items-center gap-2 font-medium">
          <CloudOff className="size-4 shrink-0" aria-hidden="true" />
          {t("offline.savedData")}
        </p>
      )}
      {waiting.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p role="status">{t("offline.waiting", { count: waiting.length })}</p>
          <Button size="sm" variant="outline" onClick={() => void flush()} disabled={sending}>
            <RefreshCw className={sending ? "animate-spin" : undefined} aria-hidden="true" />
            {t("offline.sendNow")}
          </Button>
        </div>
      )}
      {rejected.map((item) => (
        <div key={item.id} className="flex items-start justify-between gap-2" role="alert">
          <p>
            {t("offline.rejected", {
              date: formatDate(item.input.date),
              payee: item.input.payeeName ?? "",
            })}{" "}
            <Money budgetId={item.budgetId} value={item.input.amount} colored={false} />
            {": "}
            {item.error}
          </p>
          <Button
            size="icon"
            variant="ghost"
            className="size-8 shrink-0"
            aria-label={t("offline.discard")}
            onClick={() => void discard(item.id)}
          >
            <X aria-hidden="true" />
          </Button>
        </div>
      ))}
    </section>
  );
}
