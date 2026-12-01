import { useState } from "react";
import { Link, NavLink, useParams } from "react-router";
import { Ban, Eye, EyeOff, Shield, Star } from "lucide-react";
import { useTranslation } from "react-i18next";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import type { AdminAction, AdminGame, AdminOverview, AdminReport, AdminUser } from "@open-launcher/shared";
import { Button, EmptyState, ErrorState, Skeleton } from "../../components/ui";
import { TextInput, errorText } from "../../components/form";
import { api } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { formatDateTime } from "../../lib/format";

const TABS = ["reports", "games", "users", "log"] as const;

export function AdminPage() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { tab = "reports" } = useParams();
  const overview = useQuery({ queryKey: ["admin", "overview"], queryFn: () => api<AdminOverview>("/admin/overview"), enabled: user?.role === "admin" });
  if (user?.role !== "admin") return <EmptyState icon={<Shield className="size-12" />} title={t("admin.only")} />;

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-6 py-8">
      <h1 className="flex items-center gap-2 text-3xl font-semibold"><Shield className="size-7 text-accent" aria-hidden /> {t("admin.title")}</h1>
      {overview.data && (
        <div className="grid grid-cols-3 gap-3 md:grid-cols-6">
          {(Object.entries(overview.data) as [keyof AdminOverview, number][]).map(([k, v]) => (
            <div key={k} className={`rounded-lg bg-surface p-3 ${k === "openReports" && v > 0 ? "ring-1 ring-mixed" : ""}`}>
              <div className="font-display text-2xl font-semibold">{v}</div>
              <div className="text-xs text-faint">{t(`admin.stats.${k}`)}</div>
            </div>
          ))}
        </div>
      )}
      <div className="flex gap-1 border-b border-line">
        {TABS.map((x) => (
          <NavLink key={x} to={x === "reports" ? "/admin" : `/admin/${x}`} end className={() => `-mb-px border-b-2 px-4 py-2 text-sm font-semibold ${tab === x ? "border-accent text-text" : "border-transparent text-muted hover:text-text"}`}>
            {t(`admin.tabs.${x}`)}
          </NavLink>
        ))}
      </div>
      {tab === "games" ? <Games /> : tab === "users" ? <Users /> : tab === "log" ? <Log /> : <Reports />}
    </div>
  );
}

function useRefresh() {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: ["admin"] });
}

/** Asks for a reason inline, then runs the action. */
function ReasonAction({ label, icon, onConfirm, danger }: { label: string; icon: React.ReactNode; onConfirm: (reason: string) => Promise<unknown>; danger?: boolean }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  if (!open) return <Button size="sm" variant="ghost" className={danger ? "text-negative" : ""} onClick={() => setOpen(true)}>{icon} {label}</Button>;
  return (
    <form
      className="flex items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        void onConfirm(reason).then(() => setOpen(false), (err) => setError(errorText(err)));
      }}
    >
      <TextInput autoFocus value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t("admin.reason")} className="w-56" />
      <Button size="sm" type="submit" disabled={reason.trim().length < 3}>{label}</Button>
      <Button size="sm" variant="ghost" type="button" onClick={() => setOpen(false)}>{t("common.cancel")}</Button>
      {error && <span className="text-xs text-negative">{error}</span>}
    </form>
  );
}

function Reports() {
  const { t } = useTranslation();
  const refresh = useRefresh();
  const [status, setStatus] = useState<"open" | "resolved" | "dismissed">("open");
  const q = useQuery({ queryKey: ["admin", "reports", status], queryFn: () => api<AdminReport[]>("/admin/reports", { query: { status } }) });
  const resolve = (id: string, s: "resolved" | "dismissed") => api(`/admin/reports/${id}/resolve`, { method: "POST", body: { status: s } }).then(refresh);

  return (
    <div className="space-y-4">
      <div className="flex gap-1">
        {(["open", "resolved", "dismissed"] as const).map((s) => (
          <button key={s} type="button" aria-pressed={status === s} onClick={() => setStatus(s)} className={`rounded-md px-3 py-1 text-sm ${status === s ? "bg-surface-3" : "text-muted hover:text-text"}`}>{t(`admin.reportStatus.${s}`)}</button>
        ))}
      </div>
      {q.error ? <ErrorState error={q.error} /> : q.isLoading ? <Skeleton className="h-32" /> : !q.data?.length ? (
        <p className="text-sm text-faint">{t("admin.noReports")}</p>
      ) : (
        <ul className="space-y-3">
          {q.data.map((r) => (
            <li key={r.id} className="rounded-lg border border-line bg-surface p-4">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="rounded-sm bg-negative/15 px-2 py-0.5 text-xs font-semibold text-negative">{t(`reports.reasons.${r.reason}`)}</span>
                <span className="text-faint">{t(`admin.target.${r.targetType}`)}</span>
                {r.target ? (
                  r.target.slug ? <Link to={`/store/game/${r.target.slug}`} className="font-semibold hover:text-accent">{r.target.label}</Link>
                  : r.target.username ? <Link to={`/profile/${r.target.username}`} className="font-semibold hover:text-accent">{r.target.label}</Link>
                  : <span className="font-semibold">{r.target.label}</span>
                ) : <span className="text-faint">{t("admin.targetGone")}</span>}
                {r.target?.hidden && <span className="text-xs text-mixed">{t("admin.alreadyHidden")}</span>}
                <span className="ms-auto text-xs text-faint">{t("admin.reportedBy", { name: r.reporter.username })} · {formatDateTime(r.createdAt)}</span>
              </div>
              {r.details && <p className="mt-2 text-sm text-muted">“{r.details}”</p>}
              {r.target?.body && <p className="mt-2 rounded bg-bg p-2 text-sm text-muted">{r.target.body}</p>}
              {status === "open" && (
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  {r.targetType === "game" && r.target && !r.target.hidden && (
                    <ReasonAction label={t("admin.hideGame")} icon={<EyeOff className="size-4" aria-hidden />} onConfirm={(reason) => api(`/admin/games/${r.targetId}/hide`, { method: "POST", body: { reason } }).then(() => resolve(r.id, "resolved"))} danger />
                  )}
                  {r.targetType === "review" && r.target && !r.target.hidden && (
                    <Button size="sm" variant="ghost" className="text-negative" onClick={() => void api(`/admin/reviews/${r.targetId}/hide`, { method: "POST" }).then(() => resolve(r.id, "resolved"))}><EyeOff className="size-4" aria-hidden /> {t("admin.hideReview")}</Button>
                  )}
                  {r.targetType === "user" && r.target && !r.target.hidden && (
                    <ReasonAction label={t("admin.ban")} icon={<Ban className="size-4" aria-hidden />} onConfirm={(reason) => api(`/admin/users/${r.targetId}/ban`, { method: "POST", body: { reason } }).then(() => resolve(r.id, "resolved"))} danger />
                  )}
                  <Button size="sm" variant="ghost" onClick={() => void resolve(r.id, "resolved")}>{t("admin.markResolved")}</Button>
                  <Button size="sm" variant="ghost" onClick={() => void resolve(r.id, "dismissed")}>{t("admin.dismiss")}</Button>
                </div>
              )}
              {r.resolutionNote && <p className="mt-2 text-xs text-faint">{r.resolutionNote}</p>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Games() {
  const { t } = useTranslation();
  const refresh = useRefresh();
  const [q, setQ] = useState("");
  const list = useQuery({ queryKey: ["admin", "games", q], queryFn: () => api<AdminGame[]>("/admin/games", { query: { q: q || undefined } }), placeholderData: keepPreviousData });
  return (
    <div className="space-y-4">
      <TextInput value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("admin.searchGames")} aria-label={t("admin.searchGames")} />
      <div className="overflow-x-auto rounded-lg border border-line">
        <table className="w-full text-sm">
          <thead className="bg-surface text-xs text-faint">
            <tr><th className="p-3 text-start font-medium">{t("admin.game")}</th><th className="p-3 text-start font-medium">{t("admin.owner")}</th><th className="p-3 text-start font-medium">{t("admin.status")}</th><th className="p-3 text-start font-medium">{t("admin.featured")}</th><th className="p-3" /></tr>
          </thead>
          <tbody>
            {list.data?.map((g) => (
              <tr key={g.id} className="border-t border-line align-middle">
                <td className="p-3"><Link to={`/store/game/${g.slug}`} className="font-medium hover:text-accent">{g.title}</Link></td>
                <td className="p-3 text-muted"><Link to={`/profile/${g.owner.username}`} className="hover:text-accent">@{g.owner.username}</Link></td>
                <td className="p-3">{g.isHidden ? <span className="text-negative" title={g.hiddenReason ?? ""}>{t("admin.hidden")}</span> : t(`creator.status.${g.status}`)}</td>
                <td className="p-3">
                  <input
                    type="number"
                    min={1}
                    max={100}
                    defaultValue={g.featuredRank ?? ""}
                    placeholder="–"
                    aria-label={t("admin.featuredRank", { title: g.title })}
                    className="w-16 rounded border border-line bg-bg px-2 py-1"
                    onBlur={(e) => {
                      const v = e.target.value ? Number(e.target.value) : null;
                      if (v !== g.featuredRank) void api(`/admin/games/${g.id}/feature`, { method: "PUT", body: { rank: v } }).then(refresh);
                    }}
                  />
                </td>
                <td className="p-3 text-end">
                  {g.isHidden ? (
                    <Button size="sm" variant="ghost" onClick={() => void api(`/admin/games/${g.id}/unhide`, { method: "POST" }).then(refresh)}><Eye className="size-4" aria-hidden /> {t("admin.unhide")}</Button>
                  ) : (
                    <ReasonAction label={t("admin.hideGame")} icon={<EyeOff className="size-4" aria-hidden />} onConfirm={(reason) => api(`/admin/games/${g.id}/hide`, { method: "POST", body: { reason } }).then(refresh)} danger />
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="flex items-center gap-1 text-xs text-faint"><Star className="size-3" aria-hidden /> {t("admin.featuredHint")}</p>
    </div>
  );
}

function Users() {
  const { t } = useTranslation();
  const refresh = useRefresh();
  const { user: me } = useAuth();
  const [q, setQ] = useState("");
  const list = useQuery({ queryKey: ["admin", "users", q], queryFn: () => api<AdminUser[]>("/admin/users", { query: { q: q || undefined } }), placeholderData: keepPreviousData });
  return (
    <div className="space-y-4">
      <TextInput value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("admin.searchUsers")} aria-label={t("admin.searchUsers")} />
      <ul className="divide-y divide-line rounded-lg border border-line">
        {list.data?.map((u) => (
          <li key={u.id} className="flex flex-wrap items-center gap-3 p-3">
            {u.avatarUrl ? <img src={u.avatarUrl} alt="" className="size-8 rounded" /> : <span className="size-8 rounded bg-surface-3" />}
            <Link to={`/profile/${u.username}`} className="min-w-0 flex-1 hover:text-accent">
              <span className="font-medium">{u.displayName}</span> <span className="text-faint">@{u.username}</span>
              {u.role === "admin" && <span className="ms-2 text-xs text-accent">{t("profile.admin")}</span>}
              {u.isBanned && <span className="ms-2 text-xs text-negative" title={u.banReason ?? ""}>{t("admin.banned")}</span>}
            </Link>
            {u.id !== me?.id && (
              <>
                <Button size="sm" variant="ghost" onClick={() => void api(`/admin/users/${u.id}/role`, { method: "PUT", body: { role: u.role === "admin" ? "user" : "admin" } }).then(refresh)}>
                  {u.role === "admin" ? t("admin.removeAdmin") : t("admin.makeAdmin")}
                </Button>
                {u.isBanned ? (
                  <Button size="sm" variant="ghost" onClick={() => void api(`/admin/users/${u.id}/unban`, { method: "POST" }).then(refresh)}>{t("admin.unban")}</Button>
                ) : (
                  <ReasonAction label={t("admin.ban")} icon={<Ban className="size-4" aria-hidden />} onConfirm={(reason) => api(`/admin/users/${u.id}/ban`, { method: "POST", body: { reason } }).then(refresh)} danger />
                )}
              </>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Log() {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ["admin", "log"], queryFn: () => api<AdminAction[]>("/admin/log") });
  if (!q.data?.length) return <p className="text-sm text-faint">{t("admin.noLog")}</p>;
  return (
    <ul className="divide-y divide-line rounded-lg border border-line text-sm">
      {q.data.map((a) => (
        <li key={a.id} className="flex flex-wrap gap-3 p-3">
          <span className="text-faint">{formatDateTime(a.createdAt)}</span>
          <span className="font-medium">@{a.admin.username}</span>
          <code className="text-accent">{a.action}</code>
          <span className="text-muted">{a.targetType} {a.targetId}</span>
          {a.reason && <span className="text-faint">“{a.reason}”</span>}
        </li>
      ))}
    </ul>
  );
}
