import { useMemo } from "react";
import { useSearchParams } from "react-router";
import { SlidersHorizontal, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { PLATFORMS, SEARCH_SORTS, type GameSearchQuery, type SearchSort } from "@open-launcher/shared";
import { GameCapsule } from "../../components/GameCapsule";
import { Button, EmptyState, ErrorState, Skeleton } from "../../components/ui";
import { PLATFORM_LABEL } from "../../lib/format";
import { useGameSearch, useTags } from "../../lib/queries";

const RATING_STEPS = [0, 50, 70, 80, 95];

/** Search results + filters. All state lives in the URL so links and Back work. */
export function BrowsePage() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const q = params.get("q") ?? "";
  const tags = useMemo(() => (params.get("tags") ?? "").split(",").filter(Boolean), [params]);
  const platform = (params.get("platform") ?? "") as GameSearchQuery["platform"] | "";
  const release = (params.get("release") ?? "") as "released" | "upcoming" | "";
  const minRating = Number(params.get("minRating") ?? 0);
  const sort = (SEARCH_SORTS as readonly string[]).includes(params.get("sort") ?? "") ? (params.get("sort") as SearchSort) : "relevance";

  const query: Omit<GameSearchQuery, "cursor"> = {
    q: q || undefined,
    tags: tags.length ? tags : undefined,
    platform: platform || undefined,
    release: release || undefined,
    minRating: minRating || undefined,
    sort,
    limit: 24,
  };
  const search = useGameSearch(query);
  const { data: allTags } = useTags();

  const update = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v === null || v === "") next.delete(k);
      else next.set(k, v);
    }
    setParams(next, { replace: true });
  };
  const toggleTag = (slug: string) => {
    const set = new Set(tags);
    if (set.has(slug)) set.delete(slug);
    else set.add(slug);
    update({ tags: [...set].join(",") || null });
  };

  const games = search.data?.pages.flatMap((p) => p.items) ?? [];
  const total = search.data?.pages[0]?.total ?? 0;
  const hasFilters = q || tags.length || platform || release || minRating;

  return (
    <div className="grid gap-8 lg:grid-cols-[240px_1fr]">
      <aside className="space-y-6">
        <div className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-muted">
          <SlidersHorizontal className="size-4" aria-hidden /> {t("filters.title")}
          {hasFilters ? (
            <button type="button" onClick={() => setParams(new URLSearchParams(), { replace: true })} className="ms-auto text-xs font-normal normal-case text-faint hover:text-accent">
              {t("filters.clear")}
            </button>
          ) : null}
        </div>

        <FilterGroup title={t("filters.release")}>
          {(["", "released", "upcoming"] as const).map((v) => (
            <Radio key={v || "any"} checked={release === v} onChange={() => update({ release: v || null })} label={v ? t(`filters.${v}`) : t("filters.any")} name="release" />
          ))}
        </FilterGroup>

        <FilterGroup title={t("filters.platform")}>
          {(["", ...PLATFORMS] as const).map((p) => (
            <Radio key={p || "any"} checked={platform === p} onChange={() => update({ platform: p || null })} label={p ? PLATFORM_LABEL[p] : t("filters.any")} name="platform" />
          ))}
        </FilterGroup>

        <FilterGroup title={t("filters.rating")}>
          {RATING_STEPS.map((n) => (
            <Radio key={n} checked={minRating === n} onChange={() => update({ minRating: n ? String(n) : null })} label={n ? t("filters.minRating", { n }) : t("filters.anyRating")} name="rating" />
          ))}
        </FilterGroup>

        <FilterGroup title={t("filters.tags")}>
          <div className="flex flex-wrap gap-1.5">
            {(allTags ?? []).map((tag) => {
              const on = tags.includes(tag.slug);
              return (
                <button
                  key={tag.slug}
                  type="button"
                  aria-pressed={on}
                  onClick={() => toggleTag(tag.slug)}
                  className={`rounded-sm px-2 py-1 text-xs transition-colors ${on ? "bg-accent text-accent-ink" : "bg-surface-3 text-muted hover:text-text"}`}
                >
                  {tag.name} <span className="opacity-60">{tag.count}</span>
                </button>
              );
            })}
          </div>
        </FilterGroup>
      </aside>

      <section>
        <div className="mb-4 flex flex-wrap items-center gap-3">
          {q && (
            <span className="flex items-center gap-1 rounded-md bg-surface-2 px-2 py-1 text-sm">
              "{q}"
              <button type="button" aria-label="Clear search" onClick={() => update({ q: null })} className="text-faint hover:text-text"><X className="size-3.5" /></button>
            </span>
          )}
          <span className="text-sm text-muted">{search.isLoading ? "…" : t("store.results", { count: total })}</span>
          <label className="ms-auto flex items-center gap-2 text-sm text-muted">
            {t("filters.sort")}
            <select
              value={sort}
              onChange={(e) => update({ sort: e.target.value === "relevance" ? null : e.target.value })}
              className="h-9 rounded-md border border-line bg-surface px-2 text-text focus:border-accent focus:outline-none"
            >
              {SEARCH_SORTS.map((s) => <option key={s} value={s}>{t(`filters.sorts.${s}`)}</option>)}
            </select>
          </label>
        </div>

        {search.error ? (
          <ErrorState error={search.error} onRetry={() => void search.refetch()} />
        ) : search.isLoading ? (
          <Grid>{Array.from({ length: 12 }, (_, i) => <Skeleton key={i} className="aspect-[2/3]" />)}</Grid>
        ) : games.length === 0 ? (
          <EmptyState title={t("store.noResults")} />
        ) : (
          <>
            <Grid>{games.map((g) => <GameCapsule key={g.id} game={g} />)}</Grid>
            {search.hasNextPage && (
              <div className="mt-8 flex justify-center">
                <Button onClick={() => void search.fetchNextPage()} loading={search.isFetchingNextPage}>{t("store.loadMore")}</Button>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}

const Grid = ({ children }: { children: React.ReactNode }) => (
  <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5">{children}</div>
);

function FilterGroup({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <fieldset className="space-y-1.5">
      <legend className="mb-2 text-xs font-semibold uppercase tracking-wider text-faint">{title}</legend>
      {children}
    </fieldset>
  );
}

function Radio({ checked, onChange, label, name }: { checked: boolean; onChange: () => void; label: string; name: string }) {
  return (
    <label className="flex cursor-pointer items-center gap-2 text-sm text-muted hover:text-text">
      <input type="radio" name={name} checked={checked} onChange={onChange} className="accent-[var(--color-accent)]" />
      <span className={checked ? "text-text" : ""}>{label}</span>
    </label>
  );
}
