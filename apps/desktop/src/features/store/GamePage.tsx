import { useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router";
import { Code2, ExternalLink, Globe, Heart, Lock, Maximize2, MessageCircle, Play, ThumbsDown, ThumbsUp } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import type { GameDetail, ReviewView } from "@open-launcher/shared";
import { GameRow } from "../../components/GameRow";
import { Countdown, PlatformIcons, ReviewBadge, TagChip, reviewTone } from "../../components/game-bits";
import { Lightbox, type LightboxItem } from "../../components/Lightbox";
import { Markdown } from "../../components/Markdown";
import { Button, EmptyState, ErrorState, Skeleton } from "../../components/ui";
import { api, ApiError } from "../../lib/api";
import { currentPlatform, formatBytes, formatDate, formatDateTime, formatHours, PLATFORM_LABEL } from "../../lib/format";
import { openUrl } from "../../lib/open";
import { useAuth } from "../../lib/auth";
import { PlayButton } from "../../components/PlayButton";
import { RemoteInstallButton } from "../../components/RemoteInstallButton";
import { ReviewActions, WriteReview } from "../../components/reviews";
import { AchievementsSection } from "../../components/Achievements";
import { useGame, useNews, useRelated, useReviews, useVersions } from "../../lib/queries";

export function GamePage() {
  const { slug = "" } = useParams();
  const { t } = useTranslation();
  const { data: game, isLoading, error, refetch } = useGame(slug);

  // Count one page view per visit (the server dedupes per viewer per day).
  useEffect(() => {
    if (game?.id) void api(`/games/${game.id}/view`, { method: "POST" }).catch(() => undefined);
  }, [game?.id]);

  if (isLoading) return <GameSkeleton />;
  if (error instanceof ApiError && error.status === 404) return <EmptyState title={t("game.notFound")} />;
  if (error || !game) return <ErrorState error={error} onRetry={() => void refetch()} />;
  return <GameView game={game} />;
}

function GameView({ game }: { game: GameDetail }) {
  const { t } = useTranslation();
  return (
    <article className="space-y-10">
      <header>
        <div className="mb-1 text-sm text-faint">
          <Link to="/store" className="hover:text-accent">{t("nav.store")}</Link>
          {game.genre && (
            <>
              {" / "}
              <Link to={`/store/browse?tags=${encodeURIComponent(game.genre.toLowerCase())}`} className="hover:text-accent">{game.genre}</Link>
            </>
          )}
        </div>
        <h1 className="text-4xl font-semibold">{game.title}</h1>
      </header>

      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <Gallery game={game} />
        <aside className="space-y-4">
          {game.headerUrl && <img src={game.headerUrl} alt="" className="aspect-[1920/620] w-full rounded-md object-cover" />}
          <p className="text-sm leading-relaxed text-muted">{game.shortDescription}</p>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
            <dt className="text-faint">{t("game.reviews")}</dt>
            <dd>{game.isUpcoming ? <span className="text-faint">—</span> : <ReviewBadge reviews={game.reviews} />}</dd>
            <dt className="text-faint">{t("game.releaseDate")}</dt>
            <dd>{game.releaseAt ? formatDate(game.releaseAt) : "—"}</dd>
            <dt className="text-faint">{t("game.developer")}</dt>
            <dd><Link to={`/store/developer/${game.developer.username}`} className="text-accent hover:underline">{game.developer.displayName}</Link></dd>
          </dl>
          <div className="flex flex-wrap gap-1.5">
            {game.tagsDetailed.map((tag) => <TagChip key={tag.slug} {...tag} />)}
          </div>
        </aside>
      </div>

      <div className="grid gap-10 lg:grid-cols-[1fr_340px]">
        <div className="min-w-0 space-y-10">
          <ActionBox game={game} />
          <Section title={t("game.about")}>
            <Markdown>{game.descriptionMd || game.shortDescription}</Markdown>
          </Section>
          {game.sysReq && <SystemRequirements game={game} />}
          <AchievementsSection game={game} />
          <ReviewsSection game={game} />
        </div>
        <aside className="space-y-8">
          <Details game={game} />
          <NewsSection gameId={game.id} />
          <Changelog gameId={game.id} />
        </aside>
      </div>

      <RelatedRow gameId={game.id} />
    </article>
  );
}

// ---------- gallery ----------
function Gallery({ game }: { game: GameDetail }) {
  const items = useMemo<(LightboxItem & { thumb: string })[]>(() => {
    const list: (LightboxItem & { thumb: string })[] = [];
    if (game.trailerYoutubeId) {
      list.push({
        kind: "video",
        src: `https://www.youtube-nocookie.com/embed/${game.trailerYoutubeId}?autoplay=1&rel=0`,
        thumb: `https://i.ytimg.com/vi/${game.trailerYoutubeId}/mqdefault.jpg`,
      });
    }
    for (const m of game.media) if (m.type === "screenshot") list.push({ kind: "image", src: m.url, thumb: m.url });
    return list;
  }, [game]);
  const [index, setIndex] = useState(0);
  const [full, setFull] = useState(false);
  const current = items[index];

  if (!current) return <div className="aspect-video rounded-md bg-surface-2" />;
  return (
    <div className="min-w-0 space-y-2">
      <div className="group relative aspect-video overflow-hidden rounded-md bg-black">
        {current.kind === "video" ? (
          <iframe key={current.src} src={current.src.replace("autoplay=1", "autoplay=0")} title={`${game.title} trailer`} className="size-full" allow="encrypted-media; fullscreen" allowFullScreen />
        ) : (
          <button type="button" onClick={() => setFull(true)} className="size-full" aria-label="Open fullscreen">
            <img src={current.src} alt="" className="size-full object-contain" draggable={false} />
            <Maximize2 className="absolute end-3 top-3 size-8 rounded-md bg-bg/70 p-1.5 opacity-0 transition-opacity group-hover:opacity-100" aria-hidden />
          </button>
        )}
      </div>
      <div className="no-scrollbar flex gap-2 overflow-x-auto">
        {items.map((it, i) => (
          <button
            key={it.src}
            type="button"
            onClick={() => setIndex(i)}
            aria-label={it.kind === "video" ? "Trailer" : `Screenshot ${i + 1}`}
            aria-current={i === index}
            className={`relative aspect-video w-28 shrink-0 overflow-hidden rounded-sm ring-2 transition ${i === index ? "ring-accent" : "ring-transparent opacity-70 hover:opacity-100"}`}
          >
            <img src={it.thumb} alt="" className="size-full object-cover" loading="lazy" draggable={false} />
            {it.kind === "video" && <Play className="absolute inset-0 m-auto size-6 fill-white text-white drop-shadow" aria-hidden />}
          </button>
        ))}
      </div>
      {full && <Lightbox items={items} index={index} onIndex={setIndex} onClose={() => setFull(false)} />}
    </div>
  );
}

// ---------- action box ----------
function ActionBox({ game }: { game: GameDetail }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const os = currentPlatform();
  const build = game.currentVersion?.builds.find((b) => b.os === os);

  return (
    <section className="flex flex-wrap items-center gap-6 rounded-lg border border-line bg-gradient-to-r from-surface-2 to-surface p-5">
      <div className="min-w-0 flex-1">
        <h2 className="text-xl font-semibold">{game.isUpcoming ? t("game.comingSoon") : `${t("game.get")} ${game.title}`}</h2>
        <div className="mt-1 flex flex-wrap items-center gap-3 text-sm text-muted">
          <PlatformIcons platforms={game.platforms} />
          {game.currentVersion && <span>v{game.currentVersion.version}</span>}
          {build && <span>{t("game.sizeOnDisk")}: {formatBytes(build.sizeBytes)}</span>}
          {!game.isUpcoming && !build && <span className="text-mixed">{t("game.notOnYourOs", { os: PLATFORM_LABEL[os] })}</span>}
        </div>
        {game.isUpcoming && <p className="mt-2 text-xs text-faint">{t("game.lockedHint")}</p>}
        {!game.isUpcoming && game.viewer?.inLibrary && <p className="mt-2 text-xs text-accent">{t("game.inLibrary")}</p>}
      </div>
      {game.isUpcoming && game.releaseAt ? (
        <div className="flex items-center gap-4">
          <Countdown target={game.releaseAt} onDone={() => void qc.invalidateQueries({ queryKey: ["game", game.slug] })} />
          <div className="flex flex-col gap-2">
            <WishlistButton game={game} />
            <Button variant="secondary" disabled>
              <Lock className="size-4" aria-hidden /> {t("game.comingSoon")}
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex items-start gap-2">
          {!game.viewer?.inLibrary && <WishlistButton game={game} />}
          <PlayButton game={{ id: game.id, slug: game.slug, title: game.title }} hasBuild={!!build} />
          <RemoteInstallButton gameId={game.id} platforms={game.platforms} />
        </div>
      )}
    </section>
  );
}

function WishlistButton({ game }: { game: GameDetail }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { status, signIn } = useAuth();
  const [busy, setBusy] = useState(false);
  const on = !!game.viewer?.wishlisted;
  if (game.viewer?.isOwner) return null;
  const toggle = async () => {
    if (status !== "signed-in") return void signIn();
    setBusy(true);
    try {
      await api(`/games/${game.id}/wishlist`, { method: on ? "DELETE" : "PUT" });
      await qc.invalidateQueries({ queryKey: ["game", game.slug] });
      void qc.invalidateQueries({ queryKey: ["wishlist"] });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Button variant="secondary" loading={busy} onClick={() => void toggle()} aria-pressed={on}>
      <Heart className={`size-4 ${on ? "fill-accent text-accent" : ""}`} aria-hidden /> {on ? t("game.wishlisted") : t("game.wishlist")}
    </Button>
  );
}

// ---------- details ----------
function Details({ game }: { game: GameDetail }) {
  const { t } = useTranslation();
  const links = [
    { href: game.links.website, label: t("game.website"), icon: Globe },
    { href: game.links.discord, label: t("game.discord"), icon: MessageCircle },
    { href: game.links.source, label: t("game.source"), icon: Code2 },
  ].filter((l) => l.href);
  return (
    <section className="space-y-4 rounded-lg bg-surface p-4 text-sm">
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2">
        {game.genre && (<><dt className="text-faint">{t("game.genre")}</dt><dd>{game.genre}</dd></>)}
        <dt className="text-faint">{t("game.platforms")}</dt>
        <dd>{game.platforms.map((p) => PLATFORM_LABEL[p]).join(", ")}</dd>
        {game.languages.length > 0 && (<><dt className="text-faint">{t("game.languages")}</dt><dd>{game.languages.join(", ")}</dd></>)}
        <dt className="text-faint">{t("game.ageRating")}</dt>
        <dd>{t(`ageRatings.${game.ageRating}`)}</dd>
      </dl>
      {links.length > 0 && (
        <div className="flex flex-col gap-1 border-t border-line pt-3">
          {links.map(({ href, label, icon: Icon }) => (
            <button key={label} type="button" onClick={() => void openUrl(href!)} className="flex items-center gap-2 rounded-md px-2 py-1.5 text-start text-muted hover:bg-surface-2 hover:text-text">
              <Icon className="size-4" aria-hidden /> {label}
              <ExternalLink className="ms-auto size-3.5 text-faint" aria-hidden />
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

function SystemRequirements({ game }: { game: GameDetail }) {
  const { t } = useTranslation();
  const keys = ["os", "cpu", "ram", "gpu", "storage"] as const;
  const col = (level: "min" | "rec", title: string) => (
    <div>
      <h3 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted">{title}</h3>
      <dl className="space-y-1 text-sm">
        {keys.filter((k) => game.sysReq![level][k]).map((k) => (
          <div key={k} className="flex gap-2">
            <dt className="w-24 shrink-0 text-faint">{t(`sysreq.${k}`)}</dt>
            <dd className="text-muted">{game.sysReq![level][k]}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
  return (
    <Section title={t("game.systemRequirements")}>
      <div className="grid gap-6 rounded-lg bg-surface p-4 sm:grid-cols-2">
        {col("min", t("game.minimum"))}
        {col("rec", t("game.recommended"))}
      </div>
    </Section>
  );
}

// ---------- reviews ----------
function ReviewsSection({ game }: { game: GameDetail }) {
  const { t } = useTranslation();
  const [sort, setSort] = useState<"helpful" | "recent">("helpful");
  const [filter, setFilter] = useState<"all" | "positive" | "negative">("all");
  const q = useReviews(game.id, sort, filter);
  const reviews = q.data?.pages.flatMap((p) => p.items) ?? [];

  const pill = (active: boolean) => `rounded-md px-3 py-1 text-sm ${active ? "bg-surface-3 text-text" : "text-muted hover:text-text"}`;
  return (
    <Section title={t("game.reviews")}>
      {game.viewer?.inLibrary && !game.viewer.isOwner && <WriteReview game={game} />}
      {game.reviews.total > 0 && (
        <div className="mb-4 flex items-center gap-3 rounded-lg bg-surface p-4">
          <span className="text-sm text-faint">{t("game.allReviews")}:</span>
          <ReviewBadge reviews={game.reviews} />
        </div>
      )}
      <div className="mb-4 flex flex-wrap gap-2">
        {(["helpful", "recent"] as const).map((s) => <button key={s} type="button" className={pill(sort === s)} onClick={() => setSort(s)}>{t(`game.${s}`)}</button>)}
        <span className="mx-1 w-px bg-line" />
        {(["all", "positive", "negative"] as const).map((f) => <button key={f} type="button" className={pill(filter === f)} onClick={() => setFilter(f)}>{t(`game.${f}`)}</button>)}
      </div>
      {q.isLoading ? (
        <div className="space-y-3">{[0, 1].map((i) => <Skeleton key={i} className="h-28" />)}</div>
      ) : reviews.length === 0 ? (
        <p className="text-sm text-faint">{t("game.noReviews")}</p>
      ) : (
        <div className="space-y-3">
          {reviews.map((r) => <ReviewCard key={r.id} review={r} game={game} />)}
          {q.hasNextPage && <Button onClick={() => void q.fetchNextPage()} loading={q.isFetchingNextPage}>{t("store.loadMore")}</Button>}
        </div>
      )}
    </Section>
  );
}

function ReviewCard({ review: r, game }: { review: ReviewView; game: GameDetail }) {
  const { t } = useTranslation();
  const Thumb = r.isPositive ? ThumbsUp : ThumbsDown;
  const tone = reviewTone({ percent: r.isPositive ? 100 : 0, positive: 0, total: 1, label: "Positive" });
  return (
    <div className="rounded-lg bg-surface p-4">
      <div className="flex items-center gap-3">
        {r.author.avatarUrl ? <img src={r.author.avatarUrl} alt="" className="size-9 rounded-md" /> : <div className="size-9 rounded-md bg-surface-3" />}
        <div className="min-w-0">
          <Link to={`/profile/${r.author.username}`} className="block truncate text-sm font-medium hover:text-accent">{r.author.displayName}</Link>
          <div className="text-xs text-faint">{t("game.hoursOnRecord", { h: formatHours(r.playtimeAtReview) })}</div>
        </div>
        <div className={`ms-auto flex items-center gap-2 text-sm font-medium ${tone}`}>
          <Thumb className="size-5" aria-hidden />
          {r.isPositive ? t("game.positive") : t("game.negative")}
        </div>
      </div>
      <p className="prose-game mt-3 whitespace-pre-line text-sm">{r.body}</p>
      <div className="mt-3 flex items-center gap-4 text-xs text-faint">
        <span>{formatDate(r.createdAt)}</span>
        {r.helpfulCount > 0 && <span>{r.helpfulCount} found this helpful</span>}
      </div>
      <ReviewActions review={r} game={game} />
      {r.reply && (
        <div className="mt-3 rounded-md border-s-2 border-accent bg-surface-2 p-3">
          <div className="mb-1 text-xs font-semibold text-accent">{t("game.devReply")} · {r.reply.author.displayName}</div>
          <p className="whitespace-pre-line text-sm text-muted">{r.reply.body}</p>
        </div>
      )}
    </div>
  );
}

// ---------- side sections ----------
function NewsSection({ gameId }: { gameId: string }) {
  const { t } = useTranslation();
  const { data } = useNews(gameId);
  return (
    <Section title={t("game.news")} small>
      {!data || data.items.length === 0 ? (
        <p className="text-sm text-faint">{t("game.noNews")}</p>
      ) : (
        <div className="space-y-3">
          {data.items.map((n) => (
            <details key={n.id} className="group rounded-lg bg-surface p-3">
              <summary className="cursor-pointer list-none">
                <div className="text-sm font-medium group-open:text-accent">{n.title}</div>
                <div className="text-xs text-faint">{formatDateTime(n.createdAt)}</div>
              </summary>
              <div className="mt-2 text-sm"><Markdown>{n.bodyMd}</Markdown></div>
            </details>
          ))}
        </div>
      )}
    </Section>
  );
}

function Changelog({ gameId }: { gameId: string }) {
  const { t } = useTranslation();
  const { data } = useVersions(gameId);
  return (
    <Section title={t("game.changelog")} small>
      {!data || data.length === 0 ? (
        <p className="text-sm text-faint">{t("game.noVersions")}</p>
      ) : (
        <ol className="space-y-3 border-s border-line ps-4">
          {data.map((v, i) => (
            <li key={v.id} className="relative">
              <span className={`absolute -start-[21px] top-1.5 size-2.5 rounded-full ${i === 0 ? "bg-accent" : "bg-line"}`} />
              <div className="flex items-baseline gap-2">
                <span className="font-display font-semibold">v{v.version}</span>
                <span className="text-xs text-faint">{formatDate(v.createdAt)}</span>
              </div>
              {v.patchNotesMd && <div className="text-sm"><Markdown>{v.patchNotesMd}</Markdown></div>}
            </li>
          ))}
        </ol>
      )}
    </Section>
  );
}

function RelatedRow({ gameId }: { gameId: string }) {
  const { t } = useTranslation();
  const { data, isLoading } = useRelated(gameId);
  return <GameRow title={t("game.moreLikeThis")} games={data} loading={isLoading} />;
}

function Section({ title, children, small }: { title: string; children: React.ReactNode; small?: boolean }) {
  return (
    <section>
      <h2 className={`mb-3 border-b border-line pb-2 font-semibold uppercase tracking-wide text-muted ${small ? "text-sm" : "text-base"}`}>{title}</h2>
      {children}
    </section>
  );
}

function GameSkeleton() {
  return (
    <div className="space-y-6">
      <Skeleton className="h-10 w-80" />
      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <Skeleton className="aspect-video" />
        <div className="space-y-3"><Skeleton className="aspect-[1920/620]" /><Skeleton className="h-24" /><Skeleton className="h-16" /></div>
      </div>
    </div>
  );
}
