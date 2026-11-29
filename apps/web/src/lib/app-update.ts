import { toast } from "sonner";
import i18n from "@/i18n";

/** When this build was made (ISO), or null in development. */
export const buildTime: string | null = import.meta.env.VITE_BUILD_ID ?? null;

/** A newer service worker took over while this page still runs the old code. */
let newVersionActive = false;

/** Registers the service worker; offers a reload once a new version takes over. */
export function registerServiceWorker() {
  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
  const hadController = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!hadController) return;
    newVersionActive = true;
    toast(i18n.t("offline.updated"), {
      duration: Number.POSITIVE_INFINITY,
      action: { label: i18n.t("offline.reload"), onClick: () => window.location.reload() },
    });
  });
  const register = () =>
    void navigator.serviceWorker.register("/sw.js").catch((error: unknown) => {
      console.error("Service worker registration failed", error);
    });
  // Startup awaits saved data, so the page may have finished loading already.
  if (document.readyState === "complete") register();
  else window.addEventListener("load", register, { once: true });
}

function activated(worker: ServiceWorker) {
  return new Promise<void>((resolve) => {
    if (worker.state === "activated") return resolve();
    worker.addEventListener("statechange", () => {
      if (worker.state === "activated" || worker.state === "redundant") resolve();
    });
  });
}

/**
 * Asks the server for a newer version (the installed PWA otherwise checks only now and then).
 * Reloads into it when there is one; resolves "latest" when this already is the newest build.
 */
export async function checkForUpdate(): Promise<"reloading" | "latest" | "unsupported"> {
  if (newVersionActive) {
    window.location.reload();
    return "reloading";
  }
  const registration =
    "serviceWorker" in navigator ? await navigator.serviceWorker.getRegistration() : undefined;
  if (!registration) return "unsupported";
  await registration.update();
  const incoming = registration.installing ?? registration.waiting;
  if (!incoming) return "latest";
  await activated(incoming);
  window.location.reload();
  return "reloading";
}
