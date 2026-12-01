import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { isTauri } from "./config";

export interface LauncherSettings {
  installDir: string | null;
  closeToTray: boolean;
  startMinimized: boolean;
  checkUpdates: boolean;
  language: string | null;
}

type UpdateState =
  | { status: "idle" | "checking" | "none" }
  | { status: "available"; version: string; notes: string }
  | { status: "downloading"; version: string; progress: number }
  | { status: "ready"; version: string }
  | { status: "error"; message: string };

interface UpdaterCtx {
  state: UpdateState;
  check: (manual?: boolean) => Promise<void>;
  install: () => Promise<void>;
}

const Ctx = createContext<UpdaterCtx | null>(null);

type PendingUpdate = Awaited<ReturnType<typeof import("@tauri-apps/plugin-updater").check>>;

/** Checks GitHub Releases for a newer signed launcher build and installs it on request. */
export function UpdaterProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<UpdateState>({ status: "idle" });
  const [pending, setPending] = useState<PendingUpdate>(null);

  const check = useCallback(async (manual = false) => {
    if (!isTauri()) return;
    if (!manual) {
      const s = await invoke<LauncherSettings>("settings_get").catch(() => null);
      if (s && !s.checkUpdates) return;
    }
    setState({ status: "checking" });
    try {
      const { check: checkUpdate } = await import("@tauri-apps/plugin-updater");
      const update = await checkUpdate();
      setPending(update);
      setState(update ? { status: "available", version: update.version, notes: update.body ?? "" } : { status: "none" });
    } catch (e) {
      setState(manual ? { status: "error", message: String(e) } : { status: "idle" });
    }
  }, []);

  const install = useCallback(async () => {
    if (!pending) return;
    let total = 0;
    let got = 0;
    setState({ status: "downloading", version: pending.version, progress: 0 });
    try {
      await pending.downloadAndInstall((ev) => {
        if (ev.event === "Started") total = ev.data.contentLength ?? 0;
        if (ev.event === "Progress") {
          got += ev.data.chunkLength;
          setState({ status: "downloading", version: pending.version, progress: total ? got / total : 0 });
        }
      });
      setState({ status: "ready", version: pending.version });
      const { relaunch } = await import("@tauri-apps/plugin-process");
      await relaunch();
    } catch (e) {
      setState({ status: "error", message: String(e) });
    }
  }, [pending]);

  // Check shortly after start, then every 6 hours.
  useEffect(() => {
    if (!isTauri()) return;
    const first = window.setTimeout(() => void check(), 8_000);
    const every = window.setInterval(() => void check(), 6 * 3_600_000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(every);
    };
  }, [check]);

  const value = useMemo(() => ({ state, check, install }), [state, check, install]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useUpdater(): UpdaterCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error("useUpdater outside UpdaterProvider");
  return c;
}
