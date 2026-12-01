import { useState } from "react";
import { useNavigate } from "react-router";
import { AlertTriangle, Download, FolderSearch, Loader2, Pause, Play, RefreshCw, Square } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "./ui";
import { useAuth } from "../lib/auth";
import { isActive, useGames } from "../lib/games";
import { errorText } from "./form";

/** One button that knows the game's whole state: install, progress, resume, update, play, running. */
export function PlayButton({
  game,
  size = "lg",
  hasBuild = true,
  className = "",
}: {
  game: { id: string; slug: string; title: string };
  size?: "md" | "lg";
  hasBuild?: boolean;
  className?: string;
}) {
  const { t } = useTranslation();
  const nav = useNavigate();
  const { status, signIn } = useAuth();
  const g = useGames();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const job = g.jobs[game.id];
  const installed = g.installed[game.id];
  const update = g.updates[game.id];

  const run = async (fn: () => Promise<unknown>) => {
    setError(null);
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setError(typeof e === "string" ? e : errorText(e));
    } finally {
      setBusy(false);
    }
  };

  let button;
  if (g.settingUp.has(game.id)) {
    button = (
      <Button size={size} variant="secondary" disabled className="min-w-36">
        <Loader2 className="size-4 animate-spin" aria-hidden /> {t("play.settingUp")}
      </Button>
    );
  } else if (g.running.has(game.id)) {
    button = (
      <Button size={size} variant="secondary" disabled className="border border-accent text-accent">
        <Square className="size-4 fill-current" aria-hidden /> {t("play.running")}
      </Button>
    );
  } else if (isActive(job)) {
    const pct = job!.total ? Math.floor((job!.received / job!.total) * 100) : 0;
    button = (
      <Button size={size} variant="secondary" onClick={() => void nav("/downloads")} className="relative overflow-hidden">
        <span className="absolute inset-y-0 start-0 bg-accent/25" style={{ width: `${pct}%` }} aria-hidden />
        <Loader2 className="relative size-4 animate-spin" aria-hidden />
        <span className="relative">
          {job!.phase === "downloading" ? t("play.downloading", { pct }) : t(`play.${job!.phase}`)}
        </span>
      </Button>
    );
  } else if (job?.phase === "paused") {
    button = (
      <Button size={size} variant="secondary" loading={busy} onClick={() => void run(() => g.resume(game.id))}>
        <Pause className="size-4" aria-hidden /> {t("play.resume")}
      </Button>
    );
  } else if (installed && update) {
    button = (
      <Button size={size} variant="primary" loading={busy} onClick={() => void run(() => g.install(game))}>
        <RefreshCw className="size-4" aria-hidden /> {t("play.update", { version: update.version })}
      </Button>
    );
  } else if (installed) {
    button = (
      <Button size={size} variant="primary" loading={busy} onClick={() => void run(() => g.launch(game.id))} className="min-w-36">
        <Play className="size-5 fill-current" aria-hidden /> {installed.kind === "installer" ? t("play.runInstaller") : installed.kind === "setup" ? t("play.setUpAndPlay") : t("play.play")}
      </Button>
    );
  } else if (!hasBuild) {
    button = (
      <Button size={size} variant="secondary" disabled>
        {t("play.noBuild")}
      </Button>
    );
  } else {
    button = (
      <Button
        size={size}
        variant="primary"
        loading={busy}
        onClick={() => void (status === "signed-in" ? run(() => g.install(game)) : signIn())}
        className="min-w-36"
      >
        {job?.phase === "error" ? <AlertTriangle className="size-4" aria-hidden /> : <Download className="size-5" aria-hidden />}
        {job?.phase === "error" ? t("play.retry") : g.supported ? t("play.install") : t("play.download")}
      </Button>
    );
  }

  const shownError = error ?? (job?.phase === "error" ? job.error : null);
  const locating = installed && g.needsLocate.has(game.id);
  return (
    <div className={`flex flex-col items-start gap-1 ${className}`}>
      {button}
      {locating && (
        <div className="flex max-w-80 flex-col items-start gap-1">
          <p className="text-xs text-muted">{t("play.locateHint")}</p>
          <Button size="md" variant="secondary" onClick={() => void run(() => g.locate(game.id))}>
            <FolderSearch className="size-4" aria-hidden /> {t("play.locate")}
          </Button>
        </div>
      )}
      {shownError && <p className="max-w-80 text-xs text-negative">{shownError}</p>}
    </div>
  );
}
