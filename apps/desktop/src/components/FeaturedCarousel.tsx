import { useEffect, useState } from "react";
import { Link } from "react-router";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { GameCard } from "@open-launcher/shared";
import { Countdown, PlatformIcons, ReviewBadge } from "./game-bits";
import { Skeleton } from "./ui";

/** Big rotating banner on the store home. Pauses on hover. */
export function FeaturedCarousel({ games, loading }: { games?: GameCard[]; loading?: boolean }) {
  const { t } = useTranslation();
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const count = games?.length ?? 0;

  useEffect(() => {
    if (paused || count < 2) return;
    const id = setInterval(() => setIndex((i) => (i + 1) % count), 7000);
    return () => clearInterval(id);
  }, [paused, count]);

  if (loading) return <Skeleton className="aspect-[1920/620] w-full" />;
  if (!games || count === 0) return null;
  const g = games[index % count]!;
  const go = (d: number) => setIndex((i) => (i + d + count) % count);

  return (
    <section aria-roledescription="carousel" aria-label={t("store.featured")} onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)}>
      <div className="relative overflow-hidden rounded-lg bg-surface">
        <Link to={`/store/game/${g.slug}`} className="grid grid-cols-1 md:grid-cols-[1fr_320px]">
          <div className="relative aspect-[1920/620] md:aspect-auto md:min-h-[320px]">
            {g.headerUrl && <img key={g.id} src={g.headerUrl} alt="" className="absolute inset-0 size-full object-cover" draggable={false} />}
            <div className="absolute inset-0 bg-gradient-to-t from-bg/80 via-transparent to-transparent md:bg-gradient-to-r md:from-transparent md:via-transparent md:to-surface" />
          </div>
          <div className="flex flex-col gap-3 p-5">
            <span className="text-xs font-semibold uppercase tracking-widest text-accent">{t("store.featured")}</span>
            <h3 className="text-2xl font-semibold leading-tight">{g.title}</h3>
            <p className="line-clamp-4 text-sm text-muted">{g.shortDescription}</p>
            <div className="flex flex-wrap gap-1.5">
              {g.tags.slice(0, 4).map((tag) => (
                <span key={tag} className="rounded-sm bg-surface-3 px-2 py-0.5 text-xs text-muted">{tag}</span>
              ))}
            </div>
            <div className="mt-auto flex items-center justify-between gap-2">
              {g.isUpcoming && g.releaseAt ? (
                <span className="text-sm text-accent">
                  {t("game.releasesIn")} <Countdown target={g.releaseAt} compact />
                </span>
              ) : (
                <ReviewBadge reviews={g.reviews} showCount={false} />
              )}
              <PlatformIcons platforms={g.platforms} />
            </div>
          </div>
        </Link>
        {count > 1 && (
          <>
            <button type="button" aria-label="Previous" onClick={() => go(-1)} className="absolute start-3 top-1/2 grid size-10 -translate-y-1/2 place-items-center rounded-full bg-bg/70 hover:bg-accent hover:text-accent-ink">
              <ChevronLeft className="size-5 rtl:rotate-180" aria-hidden />
            </button>
            <button type="button" aria-label="Next" onClick={() => go(1)} className="absolute end-3 top-1/2 grid size-10 -translate-y-1/2 place-items-center rounded-full bg-bg/70 hover:bg-accent hover:text-accent-ink md:end-[332px]">
              <ChevronRight className="size-5 rtl:rotate-180" aria-hidden />
            </button>
          </>
        )}
      </div>
      {count > 1 && (
        <div className="mt-3 flex justify-center gap-1.5">
          {games.map((x, i) => (
            <button
              key={x.id}
              type="button"
              aria-label={x.title}
              aria-current={i === index % count}
              onClick={() => setIndex(i)}
              className={`h-1.5 rounded-full transition-all ${i === index % count ? "w-6 bg-accent" : "w-3 bg-surface-3 hover:bg-line"}`}
            />
          ))}
        </div>
      )}
    </section>
  );
}
