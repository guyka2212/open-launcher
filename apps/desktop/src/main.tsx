import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "react-router";
import "./styles.css";
import "./i18n";
import { AuthProvider } from "./lib/auth";
import { GamesProvider } from "./lib/games";
import { UpdaterProvider } from "./lib/updater";
import { ApiError } from "./lib/api";
import { router } from "./app/router";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      refetchOnWindowFocus: false,
      // Don't retry client errors (404, 400...), retry network/server errors twice.
      retry: (count, err) => !(err instanceof ApiError && err.status >= 400 && err.status < 500) && count < 2,
    },
  },
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <GamesProvider>
          <UpdaterProvider>
            <RouterProvider router={router} />
          </UpdaterProvider>
        </GamesProvider>
      </AuthProvider>
    </QueryClientProvider>
  </StrictMode>,
);
