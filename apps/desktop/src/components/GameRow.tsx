import { useRef, type ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { GameCard } from "@open-launcher/shared";
import { GameCapsule } from "./GameCapsule";
import { SectionTitle, Skeleton } from "./ui";

/** Horizontally scrolling row of capsules with arrow buttons. */
export function GameRow({ title, games, loading, action }: { title: string; games?: GameCard[]; loading?: boolean; action?: ReactNode }) {
  const scroller = useRef<HTMLDivElement>(null);
  const scroll = (dir: 1 | -1) => {
    const el = scroller.current;
    if (!el) return;
    const rtl = getComputedStyle(el).direction === "rtl" ? -1 : 1;
    el.scrollBy({ left: dir * rtl * el.clientWidth * 0.85, behavior: "smooth" });
  };

  if (!loading && (!games || games.length === 0)) return null;
  return (
    <section className="group/row relative">
      <SectionTitle action={action}>{title}</SectionTitle>
      <div ref={scroller} className="no-scrollbar -mx-1 flex snap-x gap-4 overflow-x-auto px-1 pb-2">
        {loading
          ? Array.from({ length: 7 }, (_, i) => <Skeleton key={i} className="aspect-[2/3] w-40 shrink-0" />)
          : games!.map((g) => <GameCapsule key={g.id} game={g} className="w-40 shrink-0 snap-start" />)}
      </div>
      {!loading && games!.length > 5 && (
        <>
          <ArrowButton side="start" onClick={() => scroll(-1)} />
          <ArrowButton side="end" onClick={() => scroll(1)} />
        </>
      )}
    </section>
  );
}

function ArrowButton({ side, onClick }: { side: "start" | "end"; onClick: () => void }) {
  const Icon = side === "start" ? ChevronLeft : ChevronRight;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={side === "start" ? "Scroll left" : "Scroll right"}
      className={`absolute top-[calc(50%-1rem)] z-10 grid size-10 place-items-center rounded-full bg-surface-3/90 text-text opacity-0 shadow-lg transition-opacity hover:bg-accent hover:text-accent-ink group-hover/row:opacity-100 ${side === "start" ? "-start-4" : "-end-4"}`}
    >
      <Icon className="size-5 rtl:rotate-180" aria-hidden />
    </button>
  );
}
