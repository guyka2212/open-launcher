import { useEffect, useState } from "react";
import { FolderOpen, LogOut, RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";
import { invoke } from "@tauri-apps/api/core";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "../../components/ui";
import { Card, Select, errorText } from "../../components/form";
import { api } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { canInstallLocally, API_URL } from "../../lib/config";
import { formatBytes } from "../../lib/format";
import { useUpdater, type LauncherSettings } from "../../lib/updater";
import { LANGUAGES, savedLanguage, setLanguage, type LanguageCode } from "../../i18n";

const VERSION = import.meta.env.VITE_APP_VERSION as string | undefined;

function Toggle({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <label className="flex cursor-pointer items-start justify-between gap-6 py-2">
      <span>
        <span className="block text-sm font-medium">{label}</span>
        {hint && <span className="block text-xs text-faint">{hint}</span>}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative mt-0.5 h-6 w-11 shrink-0 rounded-full transition-colors ${checked ? "bg-accent" : "bg-surface-3"}`}
      >
        <span className={`absolute top-0.5 size-5 rounded-full bg-white transition-all ${checked ? "start-[22px]" : "start-0.5"}`} />
      </button>
    </label>
  );
}

export function SettingsPage() {
  const { t } = useTranslation();
  const desktop = canInstallLocally();
  return (
    <div className="mx-auto max-w-3xl space-y-6 px-6 py-8">
      <h1 className="text-3xl font-semibold">{t("settings.title")}</h1>
      <LanguageCard />
      {desktop && <LauncherCard />}
      {desktop && <UpdatesCard />}
      <AccountCard />
      <Card title={t("settings.about")}>
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1 text-sm">
          <dt className="text-faint">{t("settings.version")}</dt>
          <dd>{VERSION ?? "dev"}</dd>
          <dt className="text-faint">{t("settings.server")}</dt>
          <dd className="truncate">{API_URL}</dd>
        </dl>
        <p className="mt-3 text-xs text-faint">{t("settings.license")}</p>
      </Card>
    </div>
  );
}

function LanguageCard() {
  const { t } = useTranslation();
  const [value, setValue] = useState<LanguageCode | "">(savedLanguage() ?? "");
  return (
    <Card title={t("settings.language")}>
      <Select
        value={value}
        onChange={(e) => {
          const v = e.target.value as LanguageCode | "";
          setValue(v);
          void setLanguage(v || null);
        }}
        aria-label={t("settings.language")}
      >
        <option value="">{t("settings.systemLanguage")}</option>
        {LANGUAGES.map((l) => <option key={l.code} value={l.code}>{l.name}</option>)}
      </Select>
    </Card>
  );
}

function LauncherCard() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const settings = useQuery({ queryKey: ["settings"], queryFn: () => invoke<LauncherSettings>("settings_get") });
  const dir = useQuery({ queryKey: ["settings", "dir"], queryFn: () => invoke<string>("games_dir_default") });
  const free = useQuery({ queryKey: ["settings", "free"], queryFn: () => invoke<number>("games_free_space") });
  const [autostart, setAutostart] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void import("@tauri-apps/plugin-autostart").then((m) => m.isEnabled()).then(setAutostart).catch(() => setAutostart(null));
  }, []);

  const save = async (patch: Partial<LauncherSettings>) => {
    if (!settings.data) return;
    setError(null);
    try {
      const next = await invoke<LauncherSettings>("settings_set", { settings: { ...settings.data, ...patch } });
      qc.setQueryData(["settings"], next);
      void qc.invalidateQueries({ queryKey: ["settings", "dir"] });
      void qc.invalidateQueries({ queryKey: ["settings", "free"] });
    } catch (e) {
      setError(typeof e === "string" ? e : errorText(e));
    }
  };
  const pickFolder = async () => {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const picked = await open({ directory: true, multiple: false, title: t("settings.pickFolder") });
    if (typeof picked === "string") await save({ installDir: picked });
  };
  const toggleAutostart = async (on: boolean) => {
    const m = await import("@tauri-apps/plugin-autostart");
    await (on ? m.enable() : m.disable());
    setAutostart(await m.isEnabled());
  };

  if (!settings.data) return null;
  const s = settings.data;
  return (
    <Card title={t("settings.launcher")}>
      <div className="space-y-1 divide-y divide-line">
        <div className="pb-3">
          <div className="text-sm font-medium">{t("settings.installFolder")}</div>
          <div className="mt-1 flex items-center gap-2">
            <code className="min-w-0 flex-1 truncate rounded bg-bg px-2 py-1.5 text-xs text-muted" title={dir.data}>{dir.data}</code>
            <Button size="sm" onClick={() => void pickFolder()}><FolderOpen className="size-4" aria-hidden /> {t("settings.change")}</Button>
            {s.installDir && <Button size="sm" variant="ghost" onClick={() => void save({ installDir: null })}>{t("settings.reset")}</Button>}
          </div>
          <p className="mt-1 text-xs text-faint">
            {free.data !== undefined && t("settings.freeSpace", { size: formatBytes(free.data) })} {t("settings.folderHint")}
          </p>
        </div>
        <Toggle checked={s.closeToTray} onChange={(v) => void save({ closeToTray: v })} label={t("settings.closeToTray")} hint={t("settings.closeToTrayHint")} />
        {autostart !== null && <Toggle checked={autostart} onChange={(v) => void toggleAutostart(v)} label={t("settings.autostart")} />}
        {autostart && <Toggle checked={s.startMinimized} onChange={(v) => void save({ startMinimized: v })} label={t("settings.startMinimized")} />}
      </div>
      {error && <p className="mt-2 text-sm text-negative">{error}</p>}
    </Card>
  );
}

function UpdatesCard() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const u = useUpdater();
  const settings = useQuery({ queryKey: ["settings"], queryFn: () => invoke<LauncherSettings>("settings_get") });
  const s = u.state;
  return (
    <Card title={t("settings.updates")}>
      {settings.data && (
        <Toggle
          checked={settings.data.checkUpdates}
          onChange={(v) =>
            void invoke<LauncherSettings>("settings_set", { settings: { ...settings.data, checkUpdates: v } }).then((n) => qc.setQueryData(["settings"], n))
          }
          label={t("settings.autoCheck")}
        />
      )}
      <div className="mt-3 flex flex-wrap items-center gap-3">
        {s.status === "available" ? (
          <Button variant="primary" onClick={() => void u.install()}>{t("settings.installUpdate", { version: s.version })}</Button>
        ) : (
          <Button loading={s.status === "checking"} onClick={() => void u.check(true)}><RefreshCw className="size-4" aria-hidden /> {t("settings.checkNow")}</Button>
        )}
        <span className="text-sm text-muted">
          {s.status === "none" && t("settings.upToDate")}
          {s.status === "downloading" && t("settings.downloadingUpdate", { pct: Math.round(s.progress * 100) })}
          {s.status === "ready" && t("settings.restarting")}
          {s.status === "error" && <span className="text-negative">{s.message}</span>}
        </span>
      </div>
    </Card>
  );
}

function AccountCard() {
  const { t } = useTranslation();
  const { status, user, signOut } = useAuth();
  const [done, setDone] = useState(false);
  if (status !== "signed-in" || !user) return null;
  return (
    <Card title={t("settings.account")}>
      <p className="text-sm text-muted">{t("settings.signedInAs", { name: user.username })}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button onClick={() => void signOut()}><LogOut className="size-4" aria-hidden /> {t("nav.signOut")}</Button>
        <Button
          variant="ghost"
          onClick={() => void api("/auth/logout", { method: "POST", body: { all_devices: true } }).then(() => setDone(true)).then(() => signOut())}
          disabled={done}
        >
          {t("settings.signOutEverywhere")}
        </Button>
      </div>
    </Card>
  );
}
