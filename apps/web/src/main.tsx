import "./index.css";
import "./i18n";
import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { ThemeProvider } from "next-themes";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { toast } from "sonner";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ApiError } from "@/lib/api";
import { isConnectionError, setServerReachable } from "@/lib/outbox";
import { persistQueryCache } from "@/lib/persist";
import i18n from "./i18n";
import { createAppRouter } from "./router";

const reachability = {
  onSuccess: () => setServerReachable(true),
  onError: (error: unknown) => {
    if (isConnectionError(error)) setServerReachable(false);
    else if (error instanceof ApiError) setServerReachable(true);
  },
};

const queryClient = new QueryClient({
  queryCache: new QueryCache(reachability),
  mutationCache: new MutationCache(reachability),
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      // Fail instead of waiting for the network: saved data stays visible meanwhile.
      networkMode: "always",
      retry: (count, error) =>
        !(error instanceof ApiError && error.status >= 400 && error.status < 500) && count < 2,
    },
  },
});

// Open with the data saved on this device, so the app also works without the server.
await persistQueryCache(queryClient);

const router = createAppRouter(queryClient);

// biome-ignore lint/style/noNonNullAssertion: #root exists in index.html
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <RouterProvider router={router} />
          <Toaster position="top-center" richColors />
        </TooltipProvider>
      </QueryClientProvider>
    </ThemeProvider>
  </StrictMode>,
);

if (import.meta.env.PROD && "serviceWorker" in navigator) {
  // The app starts from the installed copy; offer a reload once a new version takes over.
  const hadController = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!hadController) return;
    toast(i18n.t("offline.updated"), {
      duration: Number.POSITIVE_INFINITY,
      action: { label: i18n.t("offline.reload"), onClick: () => window.location.reload() },
    });
  });
  const register = () =>
    void navigator.serviceWorker.register("/sw.js").catch((error: unknown) => {
      console.error("Service worker registration failed", error);
    });
  // Startup awaits saved data above, so the page may have finished loading already.
  if (document.readyState === "complete") register();
  else window.addEventListener("load", register, { once: true });
}
