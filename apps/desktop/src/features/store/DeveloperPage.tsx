import { useParams } from "react-router";
import { useTranslation } from "react-i18next";
import { GameCapsule } from "../../components/GameCapsule";
import { EmptyState, ErrorState, SectionTitle, Skeleton } from "../../components/ui";
import { ApiError } from "../../lib/api";
import { useDeveloper } from "../../lib/queries";

export function DeveloperPage() {
  const { username = "" } = useParams();
  const { t } = useTranslation();
  const { data, isLoading, error, refetch } = useDeveloper(username);

  if (isLoading) return <Skeleton className="h-40" />;
  if (error instanceof ApiError && error.status === 404) return <EmptyState title="Developer not found" />;
  if (error || !data) return <ErrorState error={error} onRetry={() => void refetch()} />;

  return (
    <div className="space-y-8">
      <header className="flex items-center gap-5 rounded-lg bg-surface p-6">
        {data.avatarUrl ? <img src={data.avatarUrl} alt="" className="size-20 rounded-lg" /> : <div className="size-20 rounded-lg bg-surface-3" />}
        <div className="min-w-0">
          <h1 className="text-3xl font-semibold">{data.displayName}</h1>
          <div className="text-sm text-faint">@{data.username} · {t("developer.followers", { count: data.followerCount })}</div>
          {data.bio && <p className="mt-2 max-w-2xl text-sm text-muted">{data.bio}</p>}
        </div>
      </header>
      <section>
        <SectionTitle>{t("developer.games")}</SectionTitle>
        <div className="grid grid-cols-2 gap-5 sm:grid-cols-3 md:grid-cols-5 xl:grid-cols-6">
          {data.games.map((g) => <GameCapsule key={g.id} game={g} />)}
        </div>
      </section>
    </div>
  );
}
