import { useEffect, useState } from "react";
import { Link } from "react-router";
import { Monitor, Smartphone, Terminal, Command } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { Platform, ReviewSummary } from "@open-launcher/shared";
import { countdownParts, PLATFORM_LABEL } from "../lib/format";

const PLATFORM_ICON: Record<Platform, typeof Monitor> = {
  windows: Monitor,
  macos: Command,
  linux: Terminal,
  android: Smartphone,
};

export function PlatformIcons({ platforms, className = "size-4" }: { platforms: Platform[]; className?: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-muted">
      {platforms.map((p) => {
        const Icon = PLATFORM_ICON[p];
        return <Icon key={p} className={className} aria-label={PLATFORM_LABEL[p]} role="img" />;
      })}
    </span>
  );
}

export function reviewTone(r: ReviewSummary): string {
  if (r.percent === null) return "text-faint";
  if (r.percent >= 70) return "text-positive";
  if (r.percent >= 40) return "text-mixed";
  return "text-negative";
}

export function ReviewBadge({ reviews, showCount = true }: { reviews: ReviewSummary; showCount?: boolean }) {
  return (
    <span className="text-sm">
      <span className={`font-medium ${reviewTone(reviews)}`}>{reviews.label}</span>
      {showCount && reviews.total > 0 && (
        <span className="text-faint">
          {" "}
          · {reviews.percent}% of {reviews.total.toLocaleString()}
        </span>
      )}
    </span>
  );
}

export function TagChip({ slug, name }: { slug: string; name: string }) {
  return (
    <Link
      to={`/store/browse?tags=${encodeURIComponent(slug)}`}
      className="rounded-sm bg-surface-3 px-2 py-0.5 text-xs text-muted transition-colors hover:bg-accent hover:text-accent-ink"
    >
      {name}
    </Link>
  );
}

function useNow(intervalMs: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}

/** Live countdown. Calls onDone once when it reaches zero. */
export function Countdown({ target, compact, onDone }: { target: number; compact?: boolean; onDone?: () => void }) {
  const { t } = useTranslation();
  const now = useNow(1000);
  const p = countdownParts(target, now);
  useEffect(() => {
    if (p.done) onDone?.();
  }, [p.done, onDone]);

  if (compact) {
    const text = p.days > 0 ? `${p.days}${t("countdown.d")} ${p.hours}${t("countdown.h")}` : `${p.hours}${t("countdown.h")} ${p.minutes}${t("countdown.m")} ${p.seconds}${t("countdown.s")}`;
    return <span className="tabular-nums">{text}</span>;
  }
  const cells: [number, string][] = [
    [p.days, t("countdown.d")],
    [p.hours, t("countdown.h")],
    [p.minutes, t("countdown.m")],
    [p.seconds, t("countdown.s")],
  ];
  return (
    <div className="flex gap-2" role="timer" aria-live="off">
      {cells.map(([v, unit]) => (
        <div key={unit} className="flex min-w-14 flex-col items-center rounded-md bg-surface-3 px-2 py-1.5">
          <span className="font-display text-2xl font-semibold tabular-nums">{String(v).padStart(2, "0")}</span>
          <span className="text-xs uppercase text-faint">{unit}</span>
        </div>
      ))}
    </div>
  );
}
