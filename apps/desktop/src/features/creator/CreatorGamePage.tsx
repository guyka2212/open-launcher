import { useState } from "react";
import { Link, NavLink, Outlet, useNavigate, useOutletContext, useParams } from "react-router";
import { Trophy, ArrowLeft, BarChart3, CheckCircle2, Circle, ExternalLink, FileText, Image, Megaphone, Package, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import type { CreatorGame } from "@open-launcher/shared";
import { Button, ErrorState, Spinner } from "../../components/ui";
import { errorText } from "../../components/form";
import { creatorApi, useCreatorGame, useGameMutation } from "../../lib/creator";
import { CreatorHome, StatusBadge } from "./CreatorHome";
import { useAuth } from "../../lib/auth";

export interface EditorContext {
  game: CreatorGame;
}
export const useEditor = () => useOutletContext<EditorContext>();

export function CreatorGamePage() {
  const { status } = useAuth();
  if (status === "loading") return <div className="grid h-full place-items-center"><Spinner /></div>;
  if (status !== "signed-in") return <CreatorHome />;
  return <Editor />;
}

function Editor() {
  const { id = "" } = useParams();
  const { t } = useTranslation();
  const q = useCreatorGame(id);

  if (q.isLoading) return <div className="grid h-full place-items-center"><Spinner /></div>;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  const game = q.data;

  const tabs = [
    { to: "", end: true, label: t("creator.tabs.page"), icon: FileText },
    { to: "images", label: t("creator.tabs.images"), icon: Image },
    { to: "versions", label: t("creator.tabs.versions"), icon: Package },
    { to: "news", label: t("creator.tabs.news"), icon: Megaphone },
    { to: "achievements", label: t("creator.tabs.achievements"), icon: Trophy },
    { to: "stats", label: t("creator.tabs.stats"), icon: BarChart3 },
  ];

  return (
    <div className="mx-auto max-w-7xl px-6 py-6">
      <Link to="/creator" className="inline-flex items-center gap-1 text-sm text-muted hover:text-accent">
        <ArrowLeft className="size-4" aria-hidden /> {t("creator.title")}
      </Link>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <h1 className="text-3xl font-semibold">{game.title}</h1>
        <StatusBadge status={game.status} hidden={game.isHidden} />
      </div>
      {game.isHidden && game.hiddenReason && (
        <p className="mt-2 rounded-md bg-negative/10 px-3 py-2 text-sm text-negative">{t("creator.hiddenByAdmin", { reason: game.hiddenReason })}</p>
      )}

      <div className="mt-6 grid gap-6 lg:grid-cols-[200px_1fr_280px]">
        <nav className="flex gap-1 overflow-x-auto lg:flex-col" aria-label={t("creator.editor")}>
          {tabs.map((tab) => (
            <NavLink
              key={tab.to}
              to={tab.to}
              end={tab.end}
              className={({ isActive }) =>
                `flex items-center gap-2 whitespace-nowrap rounded-md px-3 py-2 text-sm font-medium transition-colors ${
                  isActive ? "bg-surface-3 text-text" : "text-muted hover:bg-surface-2 hover:text-text"
                }`
              }
            >
              <tab.icon className="size-4" aria-hidden /> {tab.label}
            </NavLink>
          ))}
        </nav>

        <div className="min-w-0">
          <Outlet context={{ game } satisfies EditorContext} />
        </div>

        <PublishPanel game={game} />
      </div>
    </div>
  );
}

function PublishPanel({ game }: { game: CreatorGame }) {
  const { t } = useTranslation();
  const nav = useNavigate();
  const qc = useQueryClient();
  const status = useGameMutation(game.id, (a: "publish" | "unlist" | "unpublish") => creatorApi.status(game.id, a));
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const ready = game.publishIssues.length === 0;

  const checks = [
    { ok: !!game.shortDescription.trim(), label: t("creator.check.description") },
    { ok: game.media.some((m) => m.type === "cover"), label: t("creator.check.cover") },
    { ok: game.media.some((m) => m.type === "header"), label: t("creator.check.header") },
    { ok: game.media.filter((m) => m.type === "screenshot").length >= 3, label: t("creator.check.screenshots") },
    { ok: game.versions.length > 0, label: t("creator.check.version") },
  ];

  const remove = async () => {
    setDeleting(true);
    try {
      await creatorApi.remove(game.id);
      await qc.invalidateQueries({ queryKey: ["creator", "games"] });
      void qc.invalidateQueries({ queryKey: ["store"] });
      void nav("/creator");
    } catch {
      setDeleting(false);
    }
  };

  return (
    <aside className="space-y-4">
      <section className="rounded-lg border border-line bg-surface p-4">
        <h2 className="font-semibold">{game.status === "draft" ? t("creator.readyTitle") : t("creator.liveTitle")}</h2>
        <ul className="mt-3 space-y-2 text-sm">
          {checks.map((c) => (
            <li key={c.label} className={`flex items-center gap-2 ${c.ok ? "text-muted" : "text-text"}`}>
              {c.ok ? <CheckCircle2 className="size-4 text-accent" aria-hidden /> : <Circle className="size-4 text-faint" aria-hidden />}
              {c.label}
            </li>
          ))}
        </ul>
        {status.error && <p className="mt-3 text-xs text-negative">{errorText(status.error)}</p>}
        <div className="mt-4 flex flex-col gap-2">
          {game.status !== "published" && (
            <Button variant={ready ? "primary" : "secondary"} disabled={!ready} loading={status.isPending && status.variables === "publish"} onClick={() => status.mutate("publish")}>
              {t("creator.publish")}
            </Button>
          )}
          {game.status !== "unlisted" && (
            <Button variant="secondary" disabled={!ready} loading={status.isPending && status.variables === "unlist"} onClick={() => status.mutate("unlist")} title={t("creator.unlistHint")}>
              {t("creator.unlist")}
            </Button>
          )}
          {game.status !== "draft" && (
            <Button variant="ghost" loading={status.isPending && status.variables === "unpublish"} onClick={() => status.mutate("unpublish")}>
              {t("creator.unpublish")}
            </Button>
          )}
          {game.status !== "draft" && (
            <Link to={`/store/game/${game.slug}`} className="flex items-center justify-center gap-2 py-1 text-sm text-muted hover:text-accent">
              <ExternalLink className="size-4" aria-hidden /> {t("creator.viewInStore")}
            </Link>
          )}
        </div>
        {!ready && game.status === "draft" && <p className="mt-3 text-xs text-faint">{t("creator.notReadyHint")}</p>}
      </section>

      <section className="rounded-lg border border-line bg-surface p-4">
        {confirmDelete ? (
          <div className="space-y-3 text-sm">
            <p>{t("creator.deleteConfirm", { title: game.title })}</p>
            <div className="flex gap-2">
              <Button size="sm" variant="ghost" onClick={() => setConfirmDelete(false)}>{t("common.cancel")}</Button>
              <Button size="sm" className="bg-negative/20 text-negative hover:bg-negative/30" loading={deleting} onClick={() => void remove()}>
                {t("creator.deleteForever")}
              </Button>
            </div>
          </div>
        ) : (
          <button type="button" onClick={() => setConfirmDelete(true)} className="flex items-center gap-2 text-sm text-faint hover:text-negative">
            <Trash2 className="size-4" aria-hidden /> {t("creator.delete")}
          </button>
        )}
      </section>
    </aside>
  );
}
