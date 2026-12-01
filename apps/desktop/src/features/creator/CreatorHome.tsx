import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { BookOpen, Download, Gamepad2, Heart, Plus, ThumbsUp } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import type { CreatorGameSummary } from "@open-launcher/shared";
import { Button, EmptyState, ErrorState, Skeleton, Spinner } from "../../components/ui";
import { Field, TextInput, errorText } from "../../components/form";
import { useAuth } from "../../lib/auth";
import { creatorApi, useMyGames } from "../../lib/creator";
import { compactNumber, formatDate } from "../../lib/format";
import { openUrl } from "../../lib/open";

export const PUBLISHING_GUIDE = "https://github.com/guyka2212/open-launcher/blob/main/docs/publishing-guide.md";

export function StatusBadge({ status, hidden }: { status: CreatorGameSummary["status"]; hidden?: boolean }) {
  const { t } = useTranslation();
  if (hidden) return <span className="rounded-sm bg-negative/15 px-2 py-0.5 text-xs font-semibold text-negative">{t("creator.status.hidden")}</span>;
  const tone = { draft: "bg-surface-3 text-muted", published: "bg-accent/15 text-accent", unlisted: "bg-mixed/15 text-mixed" }[status];
  return <span className={`rounded-sm px-2 py-0.5 text-xs font-semibold ${tone}`}>{t(`creator.status.${status}`)}</span>;
}

export function CreatorHome() {
  const { t } = useTranslation();
  const { status } = useAuth();
  const games = useMyGames(status === "signed-in");
  const [params] = useSearchParams();
  const [creating, setCreating] = useState(params.get("new") === "1");

  if (status === "loading") return <div className="grid h-64 place-items-center"><Spinner /></div>;
  if (status !== "signed-in") {
    return <EmptyState icon={<Gamepad2 className="size-12" />} title={t("creator.signInTitle")} body={t("creator.signInBody")} />;
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-6 py-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-semibold">{t("creator.title")}</h1>
          <p className="mt-1 text-muted">{t("creator.subtitle")}</p>
        </div>
        <div className="flex gap-2">
          <Button variant="ghost" onClick={() => void openUrl(PUBLISHING_GUIDE)}>
            <BookOpen className="size-4" aria-hidden /> {t("creator.guide")}
          </Button>
          <Button variant="primary" onClick={() => setCreating(true)}>
            <Plus className="size-4" aria-hidden /> {t("creator.newGame")}
          </Button>
        </div>
      </div>

      {creating && <NewGameForm onCancel={() => setCreating(false)} />}

      {games.error ? (
        <ErrorState error={games.error} onRetry={() => void games.refetch()} />
      ) : games.isLoading ? (
        <div className="space-y-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-24" />)}</div>
      ) : games.data?.length === 0 && !creating ? (
        <div className="rounded-lg border border-dashed border-line p-12 text-center">
          <Gamepad2 className="mx-auto size-12 text-faint" aria-hidden />
          <h2 className="mt-3 text-xl font-semibold">{t("creator.emptyTitle")}</h2>
          <p className="mx-auto mt-2 max-w-lg text-muted">{t("creator.emptyBody")}</p>
          <Button variant="primary" className="mt-5" onClick={() => setCreating(true)}>
            <Plus className="size-4" aria-hidden /> {t("creator.newGame")}
          </Button>
        </div>
      ) : (
        <ul className="space-y-3">
          {games.data?.map((g) => (
            <li key={g.id}>
              <Link to={`/creator/games/${g.id}`} className="flex items-center gap-4 rounded-lg border border-line bg-surface p-3 transition-colors hover:border-accent">
                <div className="aspect-[2/3] w-14 shrink-0 overflow-hidden rounded-sm bg-surface-2">
                  {g.coverUrl && <img src={g.coverUrl} alt="" className="size-full object-cover" />}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-lg font-semibold">{g.title}</span>
                    <StatusBadge status={g.status} hidden={g.isHidden} />
                  </div>
                  <div className="mt-1 text-xs text-faint">{t("creator.updated", { date: formatDate(g.updatedAt) })}</div>
                </div>
                <div className="hidden gap-6 text-sm text-muted sm:flex">
                  <span className="flex items-center gap-1.5" title={t("creator.stats.downloads")}><Download className="size-4" aria-hidden />{compactNumber(g.downloadCount)}</span>
                  <span className="flex items-center gap-1.5" title={t("creator.stats.wishlists")}><Heart className="size-4" aria-hidden />{compactNumber(g.wishlistCount)}</span>
                  <span className="flex items-center gap-1.5" title={t("creator.stats.reviews")}><ThumbsUp className="size-4" aria-hidden />{g.reviewTotal ? `${Math.round((g.reviewPositive / g.reviewTotal) * 100)}%` : "–"}</span>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function NewGameForm({ onCancel }: { onCancel: () => void }) {
  const { t } = useTranslation();
  const nav = useNavigate();
  const qc = useQueryClient();
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const g = await creatorApi.create(title.trim());
      void qc.invalidateQueries({ queryKey: ["creator", "games"] });
      void nav(`/creator/games/${g.id}`);
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };

  return (
    <form onSubmit={(e) => void submit(e)} className="flex flex-wrap items-end gap-3 rounded-lg border border-accent/40 bg-surface p-5">
      <div className="min-w-64 flex-1">
        <Field label={t("creator.fields.title")} hint={t("creator.newGameHint")} error={error}>
          {(id) => <TextInput id={id} autoFocus maxLength={100} value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t("creator.titlePlaceholder")} />}
        </Field>
      </div>
      <div className="flex gap-2 pb-6">
        <Button type="button" variant="ghost" onClick={onCancel}>{t("common.cancel")}</Button>
        <Button type="submit" variant="primary" loading={busy} disabled={!title.trim()}>{t("creator.createDraft")}</Button>
      </div>
    </form>
  );
}
