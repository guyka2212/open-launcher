import { Link } from "react-router";
import { CheckCircle2, Download, Pause, Play, RotateCcw, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button, EmptyState } from "../../components/ui";
import { isActive, useGames, type Progress } from "../../lib/games";
import { formatBytes } from "../../lib/format";

export function DownloadsPage() {
  const { t } = useTranslation();
  const g = useGames();
  const jobs = Object.values(g.jobs);
  const active = jobs.filter((j) => isActive(j) || j.phase === "paused" || j.phase === "error");
  const done = jobs.filter((j) => j.phase === "done");
  const updates = Object.values(g.updates).filter((u) => g.installed[u.gameId] && !g.jobs[u.gameId]);

  if (!g.supported) {
    return <EmptyState icon={<Download className="size-12" />} title={t("downloads.desktopOnly")} body={t("downloads.desktopOnlyBody")} />;
  }
  if (!jobs.length && !updates.length) {
    return <EmptyState icon={<Download className="size-12" />} title={t("downloads.empty")} body={t("downloads.emptyBody")} />;
  }

  return (
    <div className="mx-auto max-w-4xl space-y-8 px-6 py-8">
      <h1 className="text-3xl font-semibold">{t("nav.downloads")}</h1>
      {active.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-muted">{t("downloads.active")}</h2>
          {active.map((j) => <JobRow key={j.gameId} job={j} />)}
        </section>
      )}
      {updates.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-muted">{t("downloads.updates")}</h2>
          {updates.map((u) => {
            const inst = g.installed[u.gameId]!;
            return (
              <div key={u.gameId} className="flex items-center gap-4 rounded-lg border border-line bg-surface p-4">
                <div className="min-w-0 flex-1">
                  <div className="font-semibold">{inst.title}</div>
                  <div className="text-sm text-muted">v{inst.version} → v{u.version}</div>
                </div>
                <Button variant="primary" size="sm" onClick={() => void g.install({ id: u.gameId, slug: inst.slug, title: inst.title })}>
                  {t("downloads.updateNow")}
                </Button>
              </div>
            );
          })}
        </section>
      )}
      {done.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-muted">{t("downloads.completed")}</h2>
          {done.map((j) => (
            <div key={j.gameId} className="flex items-center gap-3 rounded-lg bg-surface px-4 py-3">
              <CheckCircle2 className="size-5 text-accent" aria-hidden />
              <Link to={`/library/game/${j.gameId}`} className="flex-1 font-medium hover:text-accent">{j.title}</Link>
              <span className="text-sm text-faint">{formatBytes(j.total)}</span>
              <button type="button" onClick={() => void g.dismiss(j.gameId)} aria-label={t("downloads.dismiss")} className="text-faint hover:text-text">
                <X className="size-4" aria-hidden />
              </button>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}

function JobRow({ job }: { job: Progress }) {
  const { t } = useTranslation();
  const g = useGames();
  const pct = job.total ? Math.min(100, (job.received / job.total) * 100) : 0;
  const eta = job.bytesPerSec > 0 ? Math.ceil((job.total - job.received) / job.bytesPerSec) : null;
  return (
    <div className="rounded-lg border border-line bg-surface p-4">
      <div className="flex items-center gap-4">
        <div className="min-w-0 flex-1">
          <Link to={`/library/game/${job.gameId}`} className="font-semibold hover:text-accent">{job.title}</Link>
          <div className="mt-0.5 text-sm text-muted">
            {job.phase === "error" ? (
              <span className="text-negative">{job.error}</span>
            ) : job.phase === "downloading" ? (
              <>
                {formatBytes(job.received)} / {formatBytes(job.total)}
                {job.bytesPerSec > 0 && <> · {formatBytes(job.bytesPerSec)}/s</>}
                {eta !== null && <> · {t("downloads.eta", { time: formatEta(eta) })}</>}
              </>
            ) : (
              t(`play.${job.phase}`)
            )}
          </div>
        </div>
        <div className="flex gap-1">
          {job.phase === "downloading" && (
            <Button size="sm" variant="ghost" onClick={() => void g.pause(job.gameId)} aria-label={t("downloads.pause")}>
              <Pause className="size-4" aria-hidden />
            </Button>
          )}
          {(job.phase === "paused" || job.phase === "error") && (
            <Button size="sm" variant="ghost" onClick={() => void g.resume(job.gameId)} aria-label={job.phase === "error" ? t("play.retry") : t("play.resume")}>
              {job.phase === "error" ? <RotateCcw className="size-4" aria-hidden /> : <Play className="size-4" aria-hidden />}
            </Button>
          )}
          {job.phase !== "installing" && job.phase !== "verifying" && (
            <Button size="sm" variant="ghost" onClick={() => void g.cancel(job.gameId)} aria-label={t("downloads.cancel")}>
              <X className="size-4" aria-hidden />
            </Button>
          )}
        </div>
      </div>
      <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-surface-3" role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100} aria-label={job.title}>
        <div className={`h-full rounded-full transition-[width] ${job.phase === "error" ? "bg-negative" : job.phase === "paused" ? "bg-muted" : "bg-accent"}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

export function formatEta(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
  return `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`;
}
