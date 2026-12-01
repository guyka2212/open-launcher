import { useState } from "react";
import { Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import { LIMITS, type DailyStat } from "@open-launcher/shared";
import { Button, Skeleton } from "../../components/ui";
import { Card, Field, TextArea, TextInput, errorText } from "../../components/form";
import { Markdown } from "../../components/Markdown";
import { creatorApi, useCreatorNews, useCreatorStats } from "../../lib/creator";
import { compactNumber, formatDate, formatHours } from "../../lib/format";
import { useEditor } from "./CreatorGamePage";

// ---------- news ----------

export function NewsTab() {
  const { t } = useTranslation();
  const { game } = useEditor();
  const qc = useQueryClient();
  const news = useCreatorNews(game.id);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (game.status === "draft") return <Card><p className="text-muted">{t("creator.news.publishFirst")}</p></Card>;

  const refresh = () => qc.invalidateQueries({ queryKey: ["game", game.id, "news"] });
  const post = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await creatorApi.addNews(game.id, { title, bodyMd: body });
      setTitle("");
      setBody("");
      await refresh();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <Card title={t("creator.news.new")}>
        <form onSubmit={(e) => void post(e)} className="space-y-4">
          <p className="text-sm text-muted">{t("creator.news.hint")}</p>
          <Field label={t("creator.news.title")} counter={[title.length, LIMITS.newsTitleMax]}>
            {(id) => <TextInput id={id} required maxLength={LIMITS.newsTitleMax} value={title} onChange={(e) => setTitle(e.target.value)} />}
          </Field>
          <Field label={t("creator.news.body")} hint={t("creator.hints.markdown")}>
            {(id) => <TextArea id={id} required rows={6} maxLength={LIMITS.newsBodyMax} value={body} onChange={(e) => setBody(e.target.value)} />}
          </Field>
          {error && <p className="text-sm text-negative">{error}</p>}
          <div className="flex justify-end">
            <Button type="submit" variant="primary" loading={busy} disabled={!title.trim() || !body.trim()}>{t("creator.news.post")}</Button>
          </div>
        </form>
      </Card>
      {news.data?.items.map((n) => (
        <Card
          key={n.id}
          title={n.title}
          action={
            <div className="flex items-center gap-3 text-sm text-faint">
              {formatDate(n.createdAt)}
              <button type="button" aria-label={t("creator.news.delete")} className="hover:text-negative" onClick={() => void creatorApi.deleteNews(game.id, n.id).then(refresh)}>
                <Trash2 className="size-4" aria-hidden />
              </button>
            </div>
          }
        >
          <div className="text-sm"><Markdown>{n.bodyMd}</Markdown></div>
        </Card>
      ))}
    </div>
  );
}

// ---------- stats ----------

const METRICS = ["views", "downloads", "wishlists", "followers", "playtimeMinutes"] as const;
type Metric = (typeof METRICS)[number];

export function StatsTab() {
  const { t } = useTranslation();
  const { game } = useEditor();
  const [days, setDays] = useState(30);
  const [metric, setMetric] = useState<Metric>("views");
  const stats = useCreatorStats(game.id, days);

  const fmt = (m: Metric, v: number) => (m === "playtimeMinutes" ? formatHours(v) : compactNumber(v));
  const reviews = game.reviewTotal ? `${Math.round((game.reviewPositive / game.reviewTotal) * 100)}%` : "–";

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Tile label={t("creator.stats.downloads")} value={compactNumber(game.downloadCount)} />
        <Tile label={t("creator.stats.wishlists")} value={compactNumber(game.wishlistCount)} />
        <Tile label={t("creator.stats.reviews")} value={`${reviews}`} sub={t("creator.stats.reviewCount", { count: game.reviewTotal })} />
        <Tile label={t("creator.stats.playtime")} value={formatHours(game.totalPlaytimeMinutes)} />
      </div>

      <Card
        title={t("creator.stats.overTime")}
        action={
          <div className="flex gap-1" role="group" aria-label={t("creator.stats.range")}>
            {[7, 30, 90].map((d) => (
              <button key={d} type="button" aria-pressed={days === d} onClick={() => setDays(d)} className={`rounded px-2 py-1 text-xs ${days === d ? "bg-surface-3 text-text" : "text-muted hover:text-text"}`}>
                {t("creator.stats.days", { count: d })}
              </button>
            ))}
          </div>
        }
      >
        <div className="mb-4 flex flex-wrap gap-2" role="group" aria-label={t("creator.stats.metric")}>
          {METRICS.map((m) => (
            <button key={m} type="button" aria-pressed={metric === m} onClick={() => setMetric(m)} className={`rounded-md border px-3 py-1.5 text-start text-sm ${metric === m ? "border-accent" : "border-line text-muted hover:text-text"}`}>
              <div className="text-xs">{t(`creator.stats.metrics.${m}`)}</div>
              <div className="font-semibold text-text">{stats.data ? fmt(m, stats.data.totals[m]) : "…"}</div>
            </button>
          ))}
        </div>
        {stats.isLoading || !stats.data ? <Skeleton className="h-48" /> : <BarChart days={stats.data.days} metric={metric} format={(v) => fmt(metric, v)} />}
      </Card>
    </div>
  );
}

function Tile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-lg border border-line bg-surface p-4">
      <div className="text-xs uppercase tracking-wide text-faint">{label}</div>
      <div className="mt-1 font-display text-2xl font-semibold">{value}</div>
      {sub && <div className="text-xs text-faint">{sub}</div>}
    </div>
  );
}

function BarChart({ days, metric, format }: { days: DailyStat[]; metric: Metric; format: (v: number) => string }) {
  const { t } = useTranslation();
  const [hover, setHover] = useState<number | null>(null);
  const values = days.map((d) => Math.max(0, d[metric]));
  const max = Math.max(1, ...values);
  const h = 180;
  const gap = days.length > 60 ? 1 : 2;
  const bw = 100 / days.length;
  const active = hover ?? days.length - 1;
  const d = days[active]!;
  return (
    <div>
      <div className="mb-2 flex items-baseline justify-between text-sm">
        <span className="text-muted">{formatDate(Date.parse(d.day))}</span>
        <span className="font-semibold">{format(values[active]!)}</span>
      </div>
      <svg viewBox={`0 0 100 ${h}`} preserveAspectRatio="none" className="h-48 w-full" role="img" aria-label={t("creator.stats.chartLabel")} onMouseLeave={() => setHover(null)}>
        <line x1="0" x2="100" y1={h - 0.5} y2={h - 0.5} stroke="var(--color-line)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
        {values.map((v, i) => {
          const bh = v === 0 ? 0 : Math.max(2, (v / max) * (h - 4));
          return (
            <g key={days[i]!.day} onMouseEnter={() => setHover(i)}>
              <rect x={i * bw} y="0" width={bw} height={h} fill="transparent" />
              <rect
                x={i * bw + (gap * bw) / 10}
                y={h - bh}
                width={Math.max(0.2, bw - (gap * bw) / 5)}
                height={bh}
                rx="0.4"
                fill={i === active ? "var(--color-accent)" : "color-mix(in oklab, var(--color-accent) 55%, transparent)"}
              />
            </g>
          );
        })}
      </svg>
      <div className="mt-1 flex justify-between text-xs text-faint">
        <span>{formatDate(Date.parse(days[0]!.day))}</span>
        <span>{formatDate(Date.parse(days[days.length - 1]!.day))}</span>
      </div>
    </div>
  );
}
