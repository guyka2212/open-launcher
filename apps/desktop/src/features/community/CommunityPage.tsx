import { useState } from "react";
import { Link, NavLink, useParams } from "react-router";
import { Check, Gamepad2, Newspaper, ThumbsDown, ThumbsUp, UserPlus, Users, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import type { DeveloperSummary, FeedItem, FriendsView, UserSummary } from "@open-launcher/shared";
import { Button, EmptyState, ErrorState, Skeleton } from "../../components/ui";
import { TextInput, errorText } from "../../components/form";
import { api } from "../../lib/api";
import { ChatTab } from "./ChatTab";
import { useAuth } from "../../lib/auth";
import { formatDateTime, formatHours } from "../../lib/format";

export const useFriends = (enabled = true) =>
  useQuery({ queryKey: ["friends"], queryFn: () => api<FriendsView>("/friends"), enabled, refetchInterval: 60_000 });

export function Avatar({ user, size = "size-10", presence }: { user: DeveloperSummary; size?: string; presence?: UserSummary["presence"] }) {
  return (
    <span className={`relative inline-block shrink-0 ${size}`}>
      {user.avatarUrl ? <img src={user.avatarUrl} alt="" className="size-full rounded-md object-cover" /> : <span className="block size-full rounded-md bg-surface-3" />}
      {presence && (
        <span
          className={`absolute -bottom-0.5 -end-0.5 size-3 rounded-full border-2 border-surface ${presence.playing ? "bg-accent" : presence.online ? "bg-positive" : "bg-faint"}`}
          aria-hidden
        />
      )}
    </span>
  );
}

export function CommunityPage() {
  const { t } = useTranslation();
  const { tab = "activity" } = useParams();
  const { status, signIn } = useAuth();
  if (status === "loading") return null;
  if (status !== "signed-in") {
    return (
      <div>
        <EmptyState icon={<Users className="size-12" />} title={t("community.signInTitle")} body={t("community.signInBody")} />
        <div className="-mt-16 flex justify-center"><Button variant="primary" onClick={() => void signIn()}>{t("nav.signIn")}</Button></div>
      </div>
    );
  }
  const tabs = [
    { to: "/community", label: t("community.activity"), end: true },
    { to: "/community/friends", label: t("community.friends") },
    { to: "/community/chat", label: t("chat.title") },
  ];
  return (
    <div className="mx-auto max-w-6xl px-6 py-8">
      <div className="mb-6 flex items-center gap-1 border-b border-line">
        {tabs.map((x) => (
          <NavLink key={x.to} to={x.to} end={x.end} className={({ isActive }) => `-mb-px border-b-2 px-4 py-2 text-sm font-semibold ${isActive ? "border-accent text-text" : "border-transparent text-muted hover:text-text"}`}>
            {x.label}
          </NavLink>
        ))}
      </div>
      <div className="grid gap-8 lg:grid-cols-[1fr_300px]">
        <div className="min-w-0">{tab === "friends" ? <FriendsTab /> : tab === "chat" ? <ChatTab /> : <Feed />}</div>
        <FriendsSidebar />
      </div>
    </div>
  );
}

// ---------- feed ----------

function Feed() {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ["feed"], queryFn: () => api<FeedItem[]>("/feed"), refetchInterval: 120_000 });
  if (q.error) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  if (q.isLoading) return <div className="space-y-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-20" />)}</div>;
  if (!q.data?.length) {
    return (
      <div className="rounded-lg border border-dashed border-line p-10 text-center">
        <Newspaper className="mx-auto size-10 text-faint" aria-hidden />
        <h2 className="mt-3 text-lg font-semibold">{t("community.feedEmpty")}</h2>
        <p className="mt-1 text-sm text-muted">{t("community.feedEmptyBody")}</p>
        <Link to="/community/friends" className="mt-4 inline-flex text-sm text-accent hover:underline">{t("community.findFriends")}</Link>
      </div>
    );
  }
  return (
    <ul className="space-y-3">
      {q.data.map((item, i) => (
        <li key={`${item.kind}-${item.at}-${i}`} className="flex gap-3 rounded-lg bg-surface p-4">
          <Link to={`/profile/${item.user.username}`}><Avatar user={item.user} /></Link>
          <div className="min-w-0 flex-1">
            <p className="text-sm">
              <Link to={`/profile/${item.user.username}`} className="font-semibold hover:text-accent">{item.user.displayName}</Link>{" "}
              <span className="text-muted">{feedVerb(item, t)}</span>{" "}
              <Link to={`/store/game/${item.game.slug}`} className="font-semibold hover:text-accent">{item.game.title}</Link>
            </p>
            {item.kind === "review" && (
              <p className="mt-2 flex gap-2 text-sm text-muted">
                {item.isPositive ? <ThumbsUp className="size-4 shrink-0 text-positive" aria-hidden /> : <ThumbsDown className="size-4 shrink-0 text-negative" aria-hidden />}
                <span className="line-clamp-3">{item.body}</span>
              </p>
            )}
            {item.kind === "news" && <p className="mt-1 text-sm font-medium">{item.title}</p>}
            <p className="mt-1 text-xs text-faint">{formatDateTime(item.at)}</p>
          </div>
          <Link to={`/store/game/${item.game.slug}`} className="hidden aspect-[2/3] w-12 shrink-0 overflow-hidden rounded-sm bg-surface-2 sm:block">
            {item.game.coverUrl && <img src={item.game.coverUrl} alt="" className="size-full object-cover" />}
          </Link>
        </li>
      ))}
    </ul>
  );
}

function feedVerb(item: FeedItem, t: TFunction) {
  switch (item.kind) {
    case "played":
      return t("community.verbPlayed", { time: formatHours(item.minutes) });
    case "review":
      return t("community.verbReviewed");
    case "published":
      return t("community.verbPublished");
    case "news":
      return t("community.verbNews");
  }
}

// ---------- friends ----------

function FriendsTab() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const friends = useFriends();
  const [name, setName] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const search = useQuery({
    queryKey: ["user-search", name],
    queryFn: () => api<DeveloperSummary[]>("/users/search", { query: { q: name.trim() } }),
    enabled: name.trim().length >= 2,
    placeholderData: keepPreviousData,
  });

  const send = async (username: string) => {
    setMsg(null);
    try {
      const r = await api<{ state: string }>("/friends/requests", { method: "POST", body: { username } });
      setMsg(r.state === "friends" ? t("community.nowFriends", { name: username }) : t("community.requestSent", { name: username }));
      setName("");
      await qc.invalidateQueries({ queryKey: ["friends"] });
    } catch (e) {
      setMsg(errorText(e));
    }
  };
  const act = async (path: string, method: "POST" | "DELETE") => {
    await api(path, { method });
    await qc.invalidateQueries({ queryKey: ["friends"] });
    void qc.invalidateQueries({ queryKey: ["feed"] });
  };

  return (
    <div className="space-y-8">
      <section>
        <h2 className="mb-3 text-lg font-semibold">{t("community.addFriend")}</h2>
        <form onSubmit={(e) => { e.preventDefault(); if (name.trim()) void send(name.trim()); }} className="flex gap-2">
          <TextInput value={name} onChange={(e) => setName(e.target.value)} placeholder={t("community.usernamePlaceholder")} aria-label={t("community.addFriend")} />
          <Button type="submit" variant="primary" disabled={!name.trim()} className="shrink-0 whitespace-nowrap"><UserPlus className="size-4" aria-hidden /> {t("community.send")}</Button>
        </form>
        {msg && <p className="mt-2 text-sm text-muted">{msg}</p>}
        {name.trim().length >= 2 && !!search.data?.length && (
          <ul className="mt-2 divide-y divide-line rounded-md border border-line bg-surface">
            {search.data.map((u) => (
              <li key={u.id} className="flex items-center gap-3 px-3 py-2">
                <Avatar user={u} size="size-8" />
                <Link to={`/profile/${u.username}`} className="flex-1 text-sm hover:text-accent">{u.displayName} <span className="text-faint">@{u.username}</span></Link>
                <Button size="sm" onClick={() => void send(u.username)}><UserPlus className="size-4" aria-hidden /></Button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {!!friends.data?.incoming.length && (
        <section>
          <h2 className="mb-3 text-lg font-semibold">{t("community.requests")}</h2>
          <ul className="space-y-2">
            {friends.data.incoming.map((u) => (
              <li key={u.id} className="flex items-center gap-3 rounded-lg bg-surface p-3">
                <Avatar user={u} />
                <Link to={`/profile/${u.username}`} className="flex-1 font-medium hover:text-accent">{u.displayName}</Link>
                <Button size="sm" variant="primary" onClick={() => void act(`/friends/${u.id}/accept`, "POST")}><Check className="size-4" aria-hidden /> {t("community.accept")}</Button>
                <Button size="sm" variant="ghost" onClick={() => void act(`/friends/${u.id}`, "DELETE")} aria-label={t("community.decline")}><X className="size-4" aria-hidden /></Button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {!!friends.data?.outgoing.length && (
        <section>
          <h2 className="mb-3 text-lg font-semibold">{t("community.sent")}</h2>
          <ul className="space-y-2">
            {friends.data.outgoing.map((u) => (
              <li key={u.id} className="flex items-center gap-3 rounded-lg bg-surface p-3">
                <Avatar user={u} />
                <Link to={`/profile/${u.username}`} className="flex-1 font-medium hover:text-accent">{u.displayName}</Link>
                <Button size="sm" variant="ghost" onClick={() => void act(`/friends/${u.id}`, "DELETE")}>{t("community.cancelRequest")}</Button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function FriendsSidebar() {
  const { t } = useTranslation();
  const friends = useFriends();
  const list = friends.data?.friends ?? [];
  return (
    <aside className="space-y-3">
      <h2 className="flex items-center justify-between text-sm font-semibold uppercase tracking-wide text-muted">
        {t("community.friends")} <span className="font-normal text-faint">{list.length}</span>
      </h2>
      {friends.isLoading ? (
        <Skeleton className="h-32" />
      ) : list.length === 0 ? (
        <p className="text-sm text-faint">{t("community.noFriends")}</p>
      ) : (
        <ul className="space-y-1">
          {list.map((u) => (
            <li key={u.id}>
              <Link to={`/profile/${u.username}`} className="flex items-center gap-3 rounded-md p-2 hover:bg-surface-2">
                <Avatar user={u} size="size-9" presence={u.presence} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{u.displayName}</span>
                  <span className={`block truncate text-xs ${u.presence?.playing ? "text-accent" : "text-faint"}`}>
                    {u.presence?.playing ? (
                      <><Gamepad2 className="me-1 inline size-3" aria-hidden />{u.presence.playing.title}</>
                    ) : u.presence?.online ? t("community.online") : t("community.offline")}
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </aside>
  );
}

