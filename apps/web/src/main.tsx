import "./index.css";
import "./i18n";
import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { ThemeProvider } from "next-themes";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ApiError } from "@/lib/api";
import { registerServiceWorker } from "@/lib/app-update";
import { isConnectionError, setServerReachable } from "@/lib/outbox";
import { persistQueryCache } from "@/lib/persist";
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
          <Toaster richColors />
        </TooltipProvider>
      </QueryClientProvider>
    </ThemeProvider>
  </StrictMode>,
);

registerServiceWorker();
