import { Link } from "react-router";
import { useTranslation } from "react-i18next";
import { FeaturedCarousel } from "../../components/FeaturedCarousel";
import { GameRow } from "../../components/GameRow";
import { Gamepad2 } from "lucide-react";
import { EmptyState, ErrorState, SectionTitle } from "../../components/ui";
import { useStoreHome } from "../../lib/queries";

export function HomePage() {
  const { t } = useTranslation();
  const { data, isLoading, error, refetch } = useStoreHome();
  if (error) return <ErrorState error={error} onRetry={() => void refetch()} />;
  const empty =
    data &&
    [data.featured, data.newReleases, data.comingSoon, data.popularThisWeek, data.topRated].every((s) => s.length === 0);
  if (empty) {
    return (
      <div>
        <EmptyState icon={<Gamepad2 className="size-12" />} title={t("store.emptyTitle")} body={t("store.emptyBody")} />
        <div className="-mt-16 flex justify-center">
          <Link to="/creator?new=1" className="inline-flex h-10 items-center gap-2 rounded-md bg-accent px-4 text-sm font-semibold text-accent-ink hover:bg-accent-strong">
            {t("store.publishFirst")}
          </Link>
        </div>
      </div>
    );
  }

  const seeAll = (qs: string) => (
    <Link to={`/store/browse?${qs}`} className="text-sm text-muted hover:text-accent">{t("store.seeAll")}</Link>
  );

  return (
    <div className="space-y-10">
      <FeaturedCarousel games={data?.featured} loading={isLoading} />
      <GameRow title={t("store.newReleases")} games={data?.newReleases} loading={isLoading} action={seeAll("sort=release_date&release=released")} />
      <GameRow title={t("store.comingSoon")} games={data?.comingSoon} loading={isLoading} action={seeAll("release=upcoming")} />
      <GameRow title={t("store.popularThisWeek")} games={data?.popularThisWeek} loading={isLoading} action={seeAll("sort=downloads")} />
      <GameRow title={t("store.topRated")} games={data?.topRated} loading={isLoading} action={seeAll("sort=rating")} />
      {data && data.tags.length > 0 && (
        <section>
          <SectionTitle>{t("store.browseByTag")}</SectionTitle>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            {data.tags.slice(0, 18).map((tag) => (
              <Link
                key={tag.slug}
                to={`/store/browse?tags=${encodeURIComponent(tag.slug)}`}
                className="group flex items-center justify-between rounded-md border border-line bg-surface px-4 py-3 transition-colors hover:border-accent"
              >
                <span className="font-medium group-hover:text-accent">{tag.name}</span>
                <span className="text-xs text-faint">{tag.count}</span>
              </Link>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
