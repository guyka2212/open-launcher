import { Link } from "react-router";
import { Clock } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { GameCard } from "@open-launcher/shared";
import { Countdown, PlatformIcons, ReviewBadge } from "./game-bits";

/** Portrait cover card used in rows and grids. */
export function GameCapsule({ game, className = "" }: { game: GameCard; className?: string }) {
  const { t } = useTranslation();
  return (
    <Link to={`/store/game/${game.slug}`} className={`group block ${className}`} title={game.title}>
      <div className="relative aspect-[2/3] overflow-hidden rounded-md bg-surface-2">
        {game.coverUrl ? (
          <img
            src={game.coverUrl}
            alt=""
            loading="lazy"
            draggable={false}
            className="size-full object-cover transition-transform duration-300 group-hover:scale-[1.04]"
          />
        ) : (
          <div className="grid size-full place-items-center p-3 text-center font-display text-muted">{game.title}</div>
        )}
        {game.isUpcoming && game.releaseAt && (
          <div className="absolute inset-x-0 bottom-0 flex items-center gap-1.5 bg-bg/85 px-2 py-1.5 text-xs text-accent backdrop-blur">
            <Clock className="size-3.5" aria-hidden />
            <span className="font-medium">{t("game.comingSoon")}</span>
            <span className="ms-auto text-muted">
              <Countdown target={game.releaseAt} compact />
            </span>
          </div>
        )}
        <div className="pointer-events-none absolute inset-0 rounded-md ring-1 ring-inset ring-white/5 transition group-hover:ring-accent/60" />
      </div>
      <div className="mt-2 space-y-0.5">
        <div className="truncate text-sm font-medium text-text group-hover:text-accent">{game.title}</div>
        <div className="flex items-center justify-between gap-2">
          {game.isUpcoming ? <span className="truncate text-xs text-faint">{t("game.comingSoon")}</span> : <span className="min-w-0 truncate text-xs"><ReviewBadge reviews={game.reviews} showCount={false} /></span>}
          <span className="shrink-0"><PlatformIcons platforms={game.platforms} className="size-3.5" /></span>
        </div>
      </div>
    </Link>
  );
}
