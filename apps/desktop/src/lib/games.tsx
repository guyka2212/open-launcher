import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useQueryClient } from "@tanstack/react-query";
import type { DeviceView, DownloadInfo, LibraryItem, RemoteInstallView, UpdateInfo } from "@open-launcher/shared";
import { accessToken, api } from "./api";
import { toast } from "./toast";
import i18n from "../i18n";
import { useAuth } from "./auth";
import { canInstallLocally } from "./config";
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
  /** "setup" runs a setup program once; "external" is a game a setup installed outside our folder. */
  kind: "app" | "installer" | "setup" | "external";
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
  /** Games whose setup program is running. */
  settingUp: Set<string>;
  /** Games whose setup finished but the launcher couldn't find the game's .exe. */
  needsLocate: Set<string>;
  updates: Record<string, UpdateInfo>;
  install: (game: { id: string; slug: string; title: string }) => Promise<void>;
  launch: (gameId: string) => Promise<void>;
  /** Asks the player for the game's .exe; resolves false when they cancel. */
  locate: (gameId: string) => Promise<boolean>;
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

async function uploadSave(gameId: string, savePath: string) {
  try {
    const token = await accessToken();
    if (!token) return;
    const info = await invoke<{ name: string }>("system_info");
    const uploaded = await invoke<boolean>("saves_upload", { gameId, savePath, token, deviceName: info.name });
    if (uploaded) toast({ title: i18n.t("cloudSaves.uploaded") });
  } catch (e) {
    toast({ kind: "error", title: i18n.t("cloudSaves.uploadFailed"), body: String(e) });
  }
}

/** Before launch: take the cloud save if it's newer and the local one hasn't changed since the last sync. */
async function downloadSaveIfNewer(gameId: string, savePath: string) {
  const token = await accessToken();
  if (!token) return;
  const cloud = await api<{ sha256: string; deviceName: string } | null>(`/library/${gameId}/cloud-save`);
  if (!cloud) return;
  const local = await invoke<{ contentSha: string | null; syncedSha: string | null }>("saves_state", { gameId, savePath });
  if (cloud.sha256 === local.contentSha) return;
  const localUnchanged = local.contentSha === null || local.contentSha === local.syncedSha;
  if (!localUnchanged) return; // both changed: keep the local save; it uploads after this session
  await invoke("saves_download", { gameId, savePath, token });
  toast({ title: i18n.t("cloudSaves.restored"), body: cloud.deviceName ? i18n.t("cloudSaves.from", { name: cloud.deviceName }) : undefined });
}

export function GamesProvider({ children }: { children: ReactNode }) {
  const supported = canInstallLocally();
  const { status } = useAuth();
  const qc = useQueryClient();
  const [installed, setInstalled] = useState<Record<string, InstalledGame>>({});
  const [jobs, setJobs] = useState<Record<string, Progress>>({});
  const [running, setRunning] = useState<Set<string>>(new Set());
  const [settingUp, setSettingUp] = useState<Set<string>>(new Set());
  const [needsLocate, setNeedsLocate] = useState<Set<string>>(new Set());
  const [updates, setUpdates] = useState<Record<string, UpdateInfo>>({});
  const remoteByGame = useRef(new Map<string, string>());
  /** Save folder of each running game, synced to the cloud when it exits. */
  const savePathByGame = useRef(new Map<string, string>());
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
    void invoke<string[]>("games_setups").then((ids) => setSettingUp(new Set(ids)));
    const unlisten = [
      listen<Progress>("install://progress", (e) => {
        setJobs((j) => ({ ...j, [e.payload.gameId]: e.payload }));
        // Report back to the phone that asked for this install.
        const remoteId = remoteByGame.current.get(e.payload.gameId);
        const final = e.payload.phase === "done" ? "done" : e.payload.phase === "error" || e.payload.phase === "cancelled" ? "failed" : null;
        if (remoteId && final) {
          remoteByGame.current.delete(e.payload.gameId);
          void api(`/remote-installs/${remoteId}`, { method: "PATCH", body: { status: final } }).catch(() => undefined);
        }
      }),
      listen<InstalledGame>("install://installed", (e) => {
        setInstalled((m) => ({ ...m, [e.payload.gameId]: e.payload }));
        setUpdates((u) => {
          const next = { ...u };
          delete next[e.payload.gameId];
          return next;
        });
      }),
      listen<{ gameId: string; phase: "running" | "done" | "locate" | "error"; error: string | null }>("game://setup", (e) => {
        const { gameId, phase, error } = e.payload;
        setSettingUp((s) => {
          const n = new Set(s);
          if (phase === "running") n.add(gameId);
          else n.delete(gameId);
          return n;
        });
        setNeedsLocate((s) => {
          const n = new Set(s);
          if (phase === "locate") n.add(gameId);
          else n.delete(gameId);
          return n;
        });
        if (phase === "done") void refreshInstalled();
        if (phase === "error") toast({ kind: "error", title: i18n.t("play.setupFailed"), body: error ?? undefined });
      }),
      listen<GameRun>("game://started", (e) => {
        setRunning((r) => new Set(r).add(e.payload.gameId));
        void api("/me/presence", { method: "PUT", body: { gameId: e.payload.gameId } }).catch(() => undefined);
      }),
      listen<{ gameId: string; apiName: string }>("sdk://achievement", (e) => {
        void api<{ newlyUnlocked: boolean; name: string; description: string }>(
          `/games/${e.payload.gameId}/achievements/${encodeURIComponent(e.payload.apiName)}/unlock`,
          { method: "POST" },
        )
          .then((r) => {
            if (r.newlyUnlocked) toast({ kind: "achievement", title: i18n.t("achievements.unlocked", { name: r.name }), body: r.description });
          })
          .catch(() => undefined);
      }),
      listen<GameRun>("game://exited", (e) => {
        const savePath = savePathByGame.current.get(e.payload.gameId);
        savePathByGame.current.delete(e.payload.gameId);
        if (savePath) void uploadSave(e.payload.gameId, savePath);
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

  // This PC registers itself and picks up "install on my PC" requests sent from the phone app.
  useEffect(() => {
    if (!supported || !signedIn) return;
    let deviceId: string | null = null;
    let stopped = false;
    const register = async () => {
      const info = await invoke<{ name: string; platform: DeviceView["platform"] }>("system_info");
      let saved: string | null = null;
      try {
        saved = localStorage.getItem("ol.deviceId");
      } catch {
        /* ignore */
      }
      const d = await api<DeviceView>("/devices", { method: "POST", body: { id: saved ?? undefined, name: info.name, platform: info.platform } });
      deviceId = d.id;
      try {
        localStorage.setItem("ol.deviceId", d.id);
      } catch {
        /* ignore */
      }
    };
    const poll = async () => {
      if (stopped) return;
      if (!deviceId) await register();
      const queue = await api<RemoteInstallView[]>(`/devices/${deviceId}/remote-installs`);
      for (const r of queue) {
        await api(`/remote-installs/${r.id}`, { method: "PATCH", body: { status: "started" } });
        if (installedRef.current[r.game.id]) {
          await api(`/remote-installs/${r.id}`, { method: "PATCH", body: { status: "done" } });
          continue;
        }
        remoteByGame.current.set(r.game.id, r.id);
        await install({ id: r.game.id, slug: r.game.slug, title: r.game.title }).catch(async () => {
          remoteByGame.current.delete(r.game.id);
          await api(`/remote-installs/${r.id}`, { method: "PATCH", body: { status: "failed" } }).catch(() => undefined);
        });
      }
    };
    const tick = () => void poll().catch(() => undefined);
    tick();
    const t = window.setInterval(tick, 60_000);
    return () => {
      stopped = true;
      window.clearInterval(t);
    };
  }, [supported, signedIn, install]);

  const value = useMemo<GamesState>(
    () => ({
      supported,
      installed,
      jobs,
      running,
      settingUp,
      needsLocate,
      updates,
      install,
      checkUpdates,
      locate: async (gameId) => {
        const { open } = await import("@tauri-apps/plugin-dialog");
        const path = await open({ multiple: false, directory: false, filters: [{ name: i18n.t("play.gameProgram"), extensions: ["exe"] }] });
        if (typeof path !== "string") return false;
        await invoke("games_set_executable", { gameId, path });
        setNeedsLocate((s) => {
          const n = new Set(s);
          n.delete(gameId);
          return n;
        });
        await refreshInstalled();
        return true;
      },
      launch: async (gameId) => {
        const lib = qc.getQueryData<LibraryItem[]>(["library"]);
        const savePath = lib?.find((l) => l.gameId === gameId)?.cloudSavePath ?? null;
        if (savePath && signedIn) {
          await downloadSaveIfNewer(gameId, savePath).catch((e) => toast({ kind: "error", title: i18n.t("cloudSaves.downloadFailed"), body: String(e) }));
          savePathByGame.current.set(gameId, savePath);
        }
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
    [supported, installed, jobs, running, settingUp, needsLocate, updates, install, checkUpdates, refreshInstalled, qc, signedIn],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useGames(): GamesState {
  const c = useContext(Ctx);
  if (!c) throw new Error("useGames outside GamesProvider");
  return c;
}
