import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useQueryClient } from "@tanstack/react-query";
import { api, setTokenGetter } from "./api";
import { isTauri } from "./config";

export interface Me {
  id: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  bio: string;
  role: "user" | "admin";
}

interface AccessToken {
  access_token: string;
  access_expires_at: number;
}

type Status = "loading" | "signed-out" | "signing-in" | "signed-in";

interface AuthState {
  status: Status;
  user: Me | null;
  error: string | null;
  canSignIn: boolean;
  signIn: () => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

/**
 * Dev-only: lets the browser preview (`pnpm dev:web`) act as a signed-in user, using the token
 * that `pnpm --filter @open-launcher/api dev-token` writes to .env.local. Removed from production builds.
 */
function devBrowserToken(): string | null {
  if (!import.meta.env.DEV) return null;
  return (import.meta.env.VITE_DEV_ACCESS_TOKEN as string | undefined) || null;
}

const LOGIN_ERRORS: Record<string, string> = {
  access_denied: "You cancelled the GitHub sign-in.",
  banned: "This account is banned.",
  timeout: "Sign-in timed out. Try again.",
  github_error: "GitHub sign-in failed. Try again.",
};

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>(isTauri() || devBrowserToken() ? "loading" : "signed-out");
  const [user, setUser] = useState<Me | null>(null);
  const [error, setError] = useState<string | null>(null);
  const cached = useRef<AccessToken | null>(null);
  const qc = useQueryClient();

  /** Access token from memory, or from Rust (which refreshes it with the keychain refresh token). */
  const getToken = useCallback(async (): Promise<string | null> => {
    if (!isTauri()) return devBrowserToken();
    const c = cached.current;
    if (c && c.access_expires_at - Date.now() > 30_000) return c.access_token;
    const fresh = await invoke<AccessToken | null>("auth_access_token").catch(() => null);
    cached.current = fresh;
    return fresh?.access_token ?? null;
  }, []);

  // Register during render, not in an effect: child components' queries start in their own
  // effects, which run before this provider's effects would.
  setTokenGetter(getToken);

  const loadMe = useCallback(async () => {
    try {
      const me = await api<Me>("/me");
      setUser(me);
      setStatus("signed-in");
    } catch {
      setUser(null);
      setStatus("signed-out");
    }
  }, []);

  // Restore the session saved in the OS keychain.
  useEffect(() => {
    if (!isTauri()) {
      if (devBrowserToken()) void loadMe();
      return;
    }
    void (async () => {
      const token = await getToken();
      if (token) await loadMe();
      else setStatus("signed-out");
    })();
  }, [getToken, loadMe]);

  const signIn = useCallback(async () => {
    if (!isTauri()) return;
    setError(null);
    setStatus("signing-in");
    try {
      cached.current = await invoke<AccessToken>("auth_login");
      await loadMe();
      await qc.invalidateQueries();
    } catch (e) {
      const code = typeof e === "string" ? e : (e as Error).message;
      setError(LOGIN_ERRORS[code] ?? `Sign-in failed: ${code}`);
      setStatus("signed-out");
    }
  }, [loadMe, qc]);

  const signOut = useCallback(async () => {
    if (isTauri()) await invoke("auth_logout").catch(() => undefined);
    cached.current = null;
    setUser(null);
    setStatus("signed-out");
    await qc.invalidateQueries();
  }, [qc]);

  const value = useMemo<AuthState>(
    () => ({ status, user, error, canSignIn: isTauri(), signIn, signOut }),
    [status, user, error, signIn, signOut],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth outside AuthProvider");
  return ctx;
}
