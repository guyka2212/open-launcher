import { Lock, Trophy } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import type { AchievementView, GameDetail } from "@open-launcher/shared";
import { api } from "../lib/api";
import { formatDate } from "../lib/format";

/** Achievements on a store page: global unlock rates, and the viewer's progress when signed in. */
export function AchievementsSection({ game }: { game: GameDetail }) {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ["game", game.id, "achievements"], queryFn: () => api<AchievementView[]>(`/games/${game.id}/achievements`) });
  if (!q.data?.length) return null;
  const done = q.data.filter((a) => a.unlockedAt).length;
  const signedIn = q.data.some((a) => a.unlockedAt !== undefined);
  return (
    <section>
      <div className="mb-3 flex items-end justify-between">
        <h2 className="text-lg font-semibold uppercase tracking-wide text-muted">{t("achievements.title")}</h2>
        {signedIn && <span className="text-sm text-faint">{t("achievements.progress", { done, total: q.data.length })}</span>}
      </div>
      {signedIn && (
        <div className="mb-3 h-1.5 overflow-hidden rounded-full bg-surface-3">
          <div className="h-full rounded-full bg-mixed" style={{ width: `${(done / q.data.length) * 100}%` }} />
        </div>
      )}
      <ul className="grid gap-2 sm:grid-cols-2">
        {q.data.map((a, i) => (
          <li key={a.apiName || `hidden-${i}`} className={`flex items-center gap-3 rounded-lg bg-surface p-3 ${signedIn && !a.unlockedAt ? "opacity-60" : ""}`}>
            <span className={`grid size-10 shrink-0 place-items-center rounded-md ${a.unlockedAt ? "bg-mixed/20 text-mixed" : "bg-surface-3 text-faint"}`}>
              {a.name === "???" ? <Lock className="size-5" aria-hidden /> : <Trophy className="size-5" aria-hidden />}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">{a.name === "???" ? t("achievements.secret") : a.name}</span>
              {a.description && <span className="block truncate text-xs text-muted">{a.description}</span>}
              <span className="block text-xs text-faint">
                {t("achievements.percent", { pct: a.percent })}
                {a.unlockedAt ? ` · ${formatDate(a.unlockedAt)}` : ""}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
