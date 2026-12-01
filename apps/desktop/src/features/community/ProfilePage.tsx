import { useState } from "react";
import { Link, useParams } from "react-router";
import { Ban, Check, Gamepad2, MessageCircle, Pencil, ThumbsDown, ThumbsUp, UserMinus, UserPlus } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { LIMITS, type ProfileView } from "@open-launcher/shared";
import { Button, EmptyState, ErrorState, SectionTitle, Spinner } from "../../components/ui";
import { Card, Field, TextArea, TextInput, errorText } from "../../components/form";
import { GameCapsule } from "../../components/GameCapsule";
import { ReportButton } from "../../components/reviews";
import { api, ApiError } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { formatDate, formatHours } from "../../lib/format";
import { Avatar } from "./CommunityPage";

export function ProfilePage() {
  const { t } = useTranslation();
  const { username = "" } = useParams();
  const q = useQuery({ queryKey: ["profile", username], queryFn: () => api<ProfileView>(`/users/${encodeURIComponent(username)}`) });
  if (q.isLoading) return <div className="grid h-64 place-items-center"><Spinner /></div>;
  if (q.error instanceof ApiError && q.error.status === 404) return <EmptyState title={t("profile.notFound")} />;
  if (q.error || !q.data) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  return <Profile p={q.data} />;
}

function Profile({ p }: { p: ProfileView }) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState(false);
  const [reporting, setReporting] = useState(false);
  const { status } = useAuth();
  return (
    <div className="mx-auto max-w-6xl space-y-8 px-6 py-8">
      <header className="flex flex-wrap items-start gap-5 rounded-lg bg-gradient-to-r from-surface-2 to-surface p-6">
        <Avatar user={p} size="size-28" presence={p.friendState === "friends" || p.friendState === "self" ? p.presence : undefined} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-3xl font-semibold">{p.displayName}</h1>
            {p.role === "admin" && <span className="rounded-sm bg-accent/15 px-2 py-0.5 text-xs font-semibold text-accent">{t("profile.admin")}</span>}
          </div>
          <div className="text-sm text-faint">@{p.username} · {t("profile.joined", { date: formatDate(p.createdAt) })}</div>
          {p.presence.playing ? (
            <div className="mt-2 flex items-center gap-1.5 text-sm text-accent"><Gamepad2 className="size-4" aria-hidden />{t("profile.playing")} <Link to={`/store/game/${p.presence.playing.slug}`} className="font-semibold hover:underline">{p.presence.playing.title}</Link></div>
          ) : (p.friendState === "friends" || p.friendState === "self") && (
            <div className={`mt-2 text-sm ${p.presence.online ? "text-positive" : "text-faint"}`}>{p.presence.online ? t("community.online") : t("community.offline")}</div>
          )}
          {p.bio && <p className="mt-3 max-w-2xl whitespace-pre-line text-sm text-muted">{p.bio}</p>}
        </div>
        <div className="flex flex-col items-end gap-2">
          {p.friendState === "self" ? (
            <Button variant="secondary" onClick={() => setEditing((e) => !e)}><Pencil className="size-4" aria-hidden /> {t("profile.edit")}</Button>
          ) : status === "signed-in" ? (
            <div className="flex gap-2">
              {p.friendState === "friends" && (
                <Link to={`/community/chat?with=${p.id}`} className="inline-flex h-10 items-center gap-2 rounded-md bg-surface-3 px-4 text-sm hover:bg-line">
                  <MessageCircle className="size-4" aria-hidden /> {t("chat.message")}
                </Link>
              )}
              <FriendButton p={p} />
            </div>
          ) : null}
          {status === "signed-in" && p.friendState !== "self" && <ReportButton targetType="user" targetId={p.id} open={reporting} setOpen={setReporting} />}
        </div>
      </header>

      {editing && <EditProfile p={p} onDone={() => setEditing(false)} />}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        <Stat label={t("profile.games")} value={p.stats.games} />
        <Stat label={t("profile.playtime")} value={formatHours(p.stats.playtimeMinutes)} />
        <Stat label={t("profile.friends")} value={p.stats.friends} />
        <Stat label={t("profile.reviews")} value={p.stats.reviews} />
        <Stat label={t("profile.published")} value={p.stats.published} />
      </div>

      <div className="grid gap-8 lg:grid-cols-[1fr_360px]">
        <div className="space-y-8">
          {p.showcase.length > 0 && (
            <section>
              <SectionTitle>{t("profile.showcase")}</SectionTitle>
              <div className="grid grid-cols-3 gap-4 md:grid-cols-6">{p.showcase.map((g) => <GameCapsule key={g.id} game={g} />)}</div>
            </section>
          )}
          <section>
            <SectionTitle>{t("profile.recent")}</SectionTitle>
            {p.recentlyPlayed.length === 0 ? (
              <p className="text-sm text-faint">{t("profile.noRecent")}</p>
            ) : (
              <ul className="space-y-2">
                {p.recentlyPlayed.map((r) => (
                  <li key={r.game.id}>
                    <Link to={`/store/game/${r.game.slug}`} className="flex items-center gap-4 rounded-lg bg-surface p-3 hover:bg-surface-2">
                      <span className="aspect-[1920/620] w-40 shrink-0 overflow-hidden rounded-sm bg-surface-2">
                        {r.game.headerUrl && <img src={r.game.headerUrl} alt="" className="size-full object-cover" />}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-semibold">{r.game.title}</span>
                        <span className="block text-xs text-faint">{t("profile.onRecord", { time: formatHours(r.playtimeMinutes) })} · {t("profile.lastPlayed", { date: formatDate(r.lastPlayedAt) })}</span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
        <section>
          <SectionTitle>{t("profile.reviews")}</SectionTitle>
          {p.reviews.length === 0 ? (
            <p className="text-sm text-faint">{t("profile.noReviews")}</p>
          ) : (
            <ul className="space-y-3">
              {p.reviews.map((r) => (
                <li key={r.game.id} className="rounded-lg bg-surface p-3">
                  <Link to={`/store/game/${r.game.slug}`} className="flex items-center gap-2 text-sm font-semibold hover:text-accent">
                    {r.isPositive ? <ThumbsUp className="size-4 text-positive" aria-hidden /> : <ThumbsDown className="size-4 text-negative" aria-hidden />}
                    {r.game.title}
                  </Link>
                  <p className="mt-1 line-clamp-4 text-sm text-muted">{r.body}</p>
                  <p className="mt-1 text-xs text-faint">{formatDate(r.createdAt)}</p>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-lg bg-surface p-4 text-center">
      <div className="font-display text-2xl font-semibold">{value}</div>
      <div className="text-xs uppercase tracking-wide text-faint">{label}</div>
    </div>
  );
}

function FriendButton({ p }: { p: ProfileView }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const run = async (path: string, method: "POST" | "DELETE", body?: unknown) => {
    setBusy(true);
    try {
      await api(path, { method, body });
      await Promise.all([qc.invalidateQueries({ queryKey: ["profile", p.username] }), qc.invalidateQueries({ queryKey: ["friends"] })]);
    } finally {
      setBusy(false);
      setConfirm(false);
    }
  };
  switch (p.friendState) {
    case "friends":
      return confirm ? (
        <Button variant="secondary" loading={busy} onClick={() => void run(`/friends/${p.id}`, "DELETE")} className="text-negative"><UserMinus className="size-4" aria-hidden /> {t("profile.confirmUnfriend")}</Button>
      ) : (
        <Button variant="secondary" onClick={() => setConfirm(true)}><Check className="size-4" aria-hidden /> {t("profile.friends")}</Button>
      );
    case "request_sent":
      return <Button variant="secondary" loading={busy} onClick={() => void run(`/friends/${p.id}`, "DELETE")}>{t("community.cancelRequest")}</Button>;
    case "request_received":
      return <Button variant="primary" loading={busy} onClick={() => void run(`/friends/${p.id}/accept`, "POST")}><Check className="size-4" aria-hidden /> {t("community.accept")}</Button>;
    case "blocked":
      return <Button variant="secondary" loading={busy} onClick={() => void run(`/friends/${p.id}/unblock`, "POST")}><Ban className="size-4" aria-hidden /> {t("profile.unblock")}</Button>;
    default:
      return (
        <div className="flex gap-2">
          <Button variant="primary" loading={busy} onClick={() => void run("/friends/requests", "POST", { username: p.username })}><UserPlus className="size-4" aria-hidden /> {t("profile.addFriend")}</Button>
          <Button variant="ghost" onClick={() => void run(`/friends/${p.id}/block`, "POST")} title={t("profile.block")} aria-label={t("profile.block")}><Ban className="size-4" aria-hidden /></Button>
        </div>
      );
  }
}

function EditProfile({ p, onDone }: { p: ProfileView; onDone: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [name, setName] = useState(p.displayName);
  const [bio, setBio] = useState(p.bio);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api("/me", { method: "PATCH", body: { displayName: name, bio } });
      await qc.invalidateQueries({ queryKey: ["profile", p.username] });
      onDone();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card title={t("profile.edit")}>
      <form onSubmit={(e) => void save(e)} className="space-y-4">
        <Field label={t("profile.displayName")} counter={[name.length, LIMITS.displayNameMax]}>
          {(id) => <TextInput id={id} required maxLength={LIMITS.displayNameMax} value={name} onChange={(e) => setName(e.target.value)} />}
        </Field>
        <Field label={t("profile.bio")} counter={[bio.length, LIMITS.bioMax]} error={error}>
          {(id) => <TextArea id={id} rows={4} maxLength={LIMITS.bioMax} value={bio} onChange={(e) => setBio(e.target.value)} />}
        </Field>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onDone}>{t("common.cancel")}</Button>
          <Button type="submit" variant="primary" loading={busy}>{t("common.save")}</Button>
        </div>
      </form>
    </Card>
  );
}
