import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useQueryClient } from "@tanstack/react-query";
import type { DownloadInfo, LibraryItem, UpdateInfo } from "@open-launcher/shared";
import { api } from "./api";
import { useAuth } from "./auth";
import { isTauri } from "./config";
import { currentPlatform } from "./format";
import { openUrl } from "./open";

export interface InstalledGame {
  gameId: string;
  slug: string;
  title: string;
  versionId: string;
  version: string;
  archiveType: string;
  installDir: string;
  launchPath: string;
  kind: "app" | "installer";
  sizeBytes: number;
  installedAt: number;
}

export interface Progress {
  gameId: string;
  title: string;
  phase: "queued" | "downloading" | "paused" | "verifying" | "installing" | "done" | "error" | "cancelled";
  received: number;
  total: number;
  bytesPerSec: number;
  error: string | null;
}

interface GameRun {
  gameId: string;
  startedAt: number;
  endedAt: number | null;
}

interface GamesState {
  supported: boolean;
  installed: Record<string, InstalledGame>;
  jobs: Record<string, Progress>;
  running: Set<string>;
  updates: Record<string, UpdateInfo>;
  install: (game: { id: string; slug: string; title: string }) => Promise<void>;
  launch: (gameId: string) => Promise<void>;
  uninstall: (gameId: string) => Promise<void>;
  verify: (gameId: string) => Promise<{ ok: boolean; checked: number; missing: number; changed: number }>;
  openFolder: (gameId: string) => Promise<void>;
  pause: (gameId: string) => Promise<void>;
  resume: (gameId: string) => Promise<void>;
  cancel: (gameId: string) => Promise<void>;
  dismiss: (gameId: string) => Promise<void>;
  checkUpdates: () => Promise<void>;
}

const Ctx = createContext<GamesState | null>(null);
const ACTIVE: Progress["phase"][] = ["queued", "downloading", "verifying", "installing"];
export const isActive = (p?: Progress) => !!p && ACTIVE.includes(p.phase);

// ---------- play session queue (survives offline / restarts) ----------
const QUEUE_KEY = "ol.playQueue";
interface QueuedSession {
  id: string;
  gameId: string;
  startedAt: number;
  endedAt: number;
}
const readQueue = (): QueuedSession[] => {
  try {
    return JSON.parse(localStorage.getItem(QUEUE_KEY) ?? "[]") as QueuedSession[];
  } catch {
    return [];
  }
};
const writeQueue = (q: QueuedSession[]) => {
  try {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(q.slice(-500)));
  } catch {
    /* storage full or blocked: drop silently */
  }
};

export function GamesProvider({ children }: { children: ReactNode }) {
  const supported = isTauri();
  const { status } = useAuth();
  const qc = useQueryClient();
  const [installed, setInstalled] = useState<Record<string, InstalledGame>>({});
  const [jobs, setJobs] = useState<Record<string, Progress>>({});
  const [running, setRunning] = useState<Set<string>>(new Set());
  const [updates, setUpdates] = useState<Record<string, UpdateInfo>>({});
  const installedRef = useRef(installed);
  installedRef.current = installed;
  const signedIn = status === "signed-in";

  const refreshInstalled = useCallback(async () => {
    const list = await invoke<InstalledGame[]>("games_installed");
    setInstalled(Object.fromEntries(list.map((g) => [g.gameId, g])));
  }, []);

  const flushPlaytime = useCallback(async () => {
    const q = readQueue();
    if (!q.length) return;
    try {
      await api("/library/playtime", { method: "POST", body: { sessions: q.slice(0, 50) } });
      writeQueue(readQueue().filter((s) => !q.slice(0, 50).some((x) => x.id === s.id)));
      void qc.invalidateQueries({ queryKey: ["library"] });
    } catch {
      /* offline: try again later */
    }
  }, [qc]);

  // Initial state + Rust events.
  useEffect(() => {
    if (!supported) return;
    void refreshInstalled();
    void invoke<Progress[]>("games_jobs").then((list) => setJobs(Object.fromEntries(list.map((p) => [p.gameId, p]))));
    void invoke<string[]>("games_running").then((ids) => setRunning(new Set(ids)));
    const unlisten = [
      listen<Progress>("install://progress", (e) => {
        setJobs((j) => ({ ...j, [e.payload.gameId]: e.payload }));
      }),
      listen<InstalledGame>("install://installed", (e) => {
        setInstalled((m) => ({ ...m, [e.payload.gameId]: e.payload }));
        setUpdates((u) => {
          const next = { ...u };
          delete next[e.payload.gameId];
          return next;
        });
      }),
      listen<GameRun>("game://started", (e) => {
        setRunning((r) => new Set(r).add(e.payload.gameId));
        void api("/me/presence", { method: "PUT", body: { gameId: e.payload.gameId } }).catch(() => undefined);
      }),
      listen<GameRun>("game://exited", (e) => {
        setRunning((r) => {
          const n = new Set(r);
          n.delete(e.payload.gameId);
          return n;
        });
        const { gameId, startedAt, endedAt } = e.payload;
        if (endedAt && endedAt - startedAt >= 10_000) {
          writeQueue([...readQueue(), { id: `${gameId.slice(-8)}-${startedAt}`, gameId, startedAt, endedAt }]);
        }
        void api("/me/presence", { method: "PUT", body: { gameId: null } }).catch(() => undefined);
        void flushPlaytime();
      }),
    ];
    return () => {
      for (const u of unlisten) void u.then((f) => f());
    };
  }, [supported, refreshInstalled, flushPlaytime]);

  const install = useCallback(
    async (game: { id: string; slug: string; title: string }) => {
      const download = await api<DownloadInfo>(`/games/${game.id}/download`, { query: { os: currentPlatform() } });
      void qc.invalidateQueries({ queryKey: ["library"] });
      void qc.invalidateQueries({ queryKey: ["game", game.slug] });
      if (!supported) {
        // Browser preview: hand the file to the browser.
        await openUrl(download.url);
        return;
      }
      setJobs((j) => ({
        ...j,
        [game.id]: { gameId: game.id, title: game.title, phase: "queued", received: 0, total: download.sizeBytes, bytesPerSec: 0, error: null },
      }));
      await invoke("games_install", { req: { slug: game.slug, title: game.title, download } });
    },
    [qc, supported],
  );

  const checkUpdates = useCallback(async () => {
    if (!supported || !signedIn) return;
    const list = Object.values(installedRef.current);
    if (!list.length) return setUpdates({});
    const found = await api<UpdateInfo[]>("/library/updates", {
      method: "POST",
      body: { installed: list.map((g) => ({ gameId: g.gameId, versionId: g.versionId })) },
    }).catch(() => [] as UpdateInfo[]);
    setUpdates(Object.fromEntries(found.map((u) => [u.gameId, u])));
    if (!found.length) return;
    // Auto-update games whose library setting says so.
    const lib = await qc.fetchQuery({ queryKey: ["library"], queryFn: () => api<LibraryItem[]>("/library"), staleTime: 60_000 }).catch(() => []);
    for (const u of found) {
      const entry = lib.find((l) => l.gameId === u.gameId);
      const g = installedRef.current[u.gameId];
      if (entry?.autoUpdate === "auto" && g) void install({ id: g.gameId, slug: g.slug, title: g.title }).catch(() => undefined);
    }
  }, [supported, signedIn, qc, install]);

  // Sync play time and look for updates when signed in, then every 30 minutes.
  const installedCount = Object.keys(installed).length;
  useEffect(() => {
    if (!signedIn) return;
    void flushPlaytime();
    void checkUpdates();
    const t = window.setInterval(() => {
      void flushPlaytime();
      void checkUpdates();
    }, 30 * 60_000);
    const online = () => void flushPlaytime();
    window.addEventListener("online", online);
    return () => {
      window.clearInterval(t);
      window.removeEventListener("online", online);
    };
    // Re-run when the number of installed games changes (checkUpdates reads the list from a ref).
  }, [signedIn, installedCount, flushPlaytime]);

  const value = useMemo<GamesState>(
    () => ({
      supported,
      installed,
      jobs,
      running,
      updates,
      install,
      checkUpdates,
      launch: async (gameId) => {
        await invoke("games_launch", { gameId });
      },
      uninstall: async (gameId) => {
        await invoke("games_uninstall", { gameId });
        await refreshInstalled();
      },
      verify: (gameId) => invoke("games_verify", { gameId }),
      openFolder: (gameId) => invoke("games_open_folder", { gameId }),
      pause: (gameId) => invoke("games_pause", { gameId }),
      resume: (gameId) => invoke("games_resume", { gameId }),
      cancel: async (gameId) => {
        await invoke("games_cancel", { gameId });
        setJobs((j) => {
          const n = { ...j };
          delete n[gameId];
          return n;
        });
      },
      dismiss: async (gameId) => {
        await invoke("games_dismiss", { gameId });
        setJobs((j) => {
          const n = { ...j };
          delete n[gameId];
          return n;
        });
      },
    }),
    [supported, installed, jobs, running, updates, install, checkUpdates, refreshInstalled],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useGames(): GamesState {
  const c = useContext(Ctx);
  if (!c) throw new Error("useGames outside GamesProvider");
  return c;
}
