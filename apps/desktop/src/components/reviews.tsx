import { useState } from "react";
import { Flag, MessageSquare, ThumbsDown, ThumbsUp } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { LIMITS, REPORT_REASONS, type GameDetail, type MyReview, type ReviewView } from "@open-launcher/shared";
import { Button } from "./ui";
import { Card, Select, TextArea, errorText } from "./form";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";

/** Write or edit your review (shown when the game is in your library). */
export function WriteReview({ game }: { game: GameDetail }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const mine = useQuery({ queryKey: ["my-review", game.id], queryFn: () => api<MyReview | null>(`/games/${game.id}/my-review`) });
  const [editing, setEditing] = useState(false);
  const [positive, setPositive] = useState<boolean | null>(null);
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (mine.isLoading) return null;
  const existing = mine.data;
  const open = editing || !existing;

  const startEdit = () => {
    setPositive(existing?.isPositive ?? null);
    setBody(existing?.body ?? "");
    setEditing(true);
  };
  const refresh = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ["my-review", game.id] }),
      qc.invalidateQueries({ queryKey: ["game", game.id, "reviews"] }),
      qc.invalidateQueries({ queryKey: ["game", game.slug] }),
    ]);
  };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (positive === null) return setError(t("reviews.pickThumb"));
    setBusy(true);
    setError(null);
    try {
      await api(`/games/${game.id}/review`, { method: "PUT", body: { isPositive: positive, body } });
      setEditing(false);
      await refresh();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    await api(`/games/${game.id}/review`, { method: "DELETE" });
    setEditing(false);
    setBody("");
    setPositive(null);
    await refresh();
  };

  if (!open && existing) {
    return (
      <div className="mb-4 flex items-center gap-3 rounded-lg border border-line bg-surface p-4 text-sm">
        {existing.isPositive ? <ThumbsUp className="size-5 text-positive" aria-hidden /> : <ThumbsDown className="size-5 text-negative" aria-hidden />}
        <span className="flex-1 text-muted">{t("reviews.youReviewed")}</span>
        <Button size="sm" variant="ghost" onClick={startEdit}>{t("reviews.edit")}</Button>
      </div>
    );
  }

  const thumb = (value: boolean) => (
    <button
      type="button"
      aria-pressed={positive === value}
      onClick={() => setPositive(value)}
      className={`flex items-center gap-2 rounded-md border px-4 py-2 text-sm transition-colors ${
        positive === value ? (value ? "border-positive bg-positive/15 text-positive" : "border-negative bg-negative/15 text-negative") : "border-line text-muted hover:text-text"
      }`}
    >
      {value ? <ThumbsUp className="size-4" aria-hidden /> : <ThumbsDown className="size-4" aria-hidden />}
      {value ? t("reviews.yes") : t("reviews.no")}
    </button>
  );

  return (
    <div className="mb-6">
      <Card title={existing ? t("reviews.editTitle") : t("reviews.writeTitle", { title: game.title })}>
        <form onSubmit={(e) => void submit(e)} className="space-y-3">
          <p className="text-sm text-muted">{t("reviews.recommend")}</p>
          <div className="flex gap-2">{thumb(true)}{thumb(false)}</div>
          <TextArea value={body} onChange={(e) => setBody(e.target.value)} rows={5} maxLength={LIMITS.reviewMax} placeholder={t("reviews.placeholder")} aria-label={t("reviews.body")} />
          {error && <p className="text-sm text-negative">{error}</p>}
          <div className="flex items-center justify-end gap-2">
            {existing && <Button type="button" variant="ghost" className="me-auto text-negative" onClick={() => void remove()}>{t("reviews.delete")}</Button>}
            {existing && <Button type="button" variant="ghost" onClick={() => setEditing(false)}>{t("common.cancel")}</Button>}
            <Button type="submit" variant="primary" loading={busy} disabled={body.trim().length < 10}>{t("reviews.post")}</Button>
          </div>
        </form>
      </Card>
    </div>
  );
}

/** Helpful votes, developer reply and report under a review. */
export function ReviewActions({ review, game }: { review: ReviewView; game: GameDetail }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { status, user } = useAuth();
  const [voted, setVoted] = useState<boolean | null>(null);
  const [replying, setReplying] = useState(false);
  const [reply, setReply] = useState(review.reply?.body ?? "");
  const [reporting, setReporting] = useState(false);
  const signedIn = status === "signed-in";
  const isAuthor = user?.id === review.author.id;

  const vote = async (helpful: boolean) => {
    const next = voted === helpful ? null : helpful;
    setVoted(next);
    await api(`/reviews/${review.id}/vote`, { method: "PUT", body: { helpful: next } }).catch(() => setVoted(voted));
  };
  const sendReply = async (e: React.FormEvent) => {
    e.preventDefault();
    await api(`/reviews/${review.id}/reply`, { method: "PUT", body: { body: reply } });
    setReplying(false);
    await qc.invalidateQueries({ queryKey: ["game", game.id, "reviews"] });
  };

  return (
    <div className="mt-3 space-y-2">
      <div className="flex flex-wrap items-center gap-2 text-xs text-faint">
        {signedIn && !isAuthor && (
          <>
            <span>{t("reviews.helpful")}</span>
            <button type="button" aria-pressed={voted === true} onClick={() => void vote(true)} className={`rounded px-2 py-1 ${voted === true ? "bg-positive/15 text-positive" : "hover:bg-surface-2 hover:text-text"}`}>{t("reviews.yes")}</button>
            <button type="button" aria-pressed={voted === false} onClick={() => void vote(false)} className={`rounded px-2 py-1 ${voted === false ? "bg-negative/15 text-negative" : "hover:bg-surface-2 hover:text-text"}`}>{t("reviews.no")}</button>
          </>
        )}
        {game.viewer?.isOwner && (
          <button type="button" onClick={() => setReplying((r) => !r)} className="flex items-center gap-1 rounded px-2 py-1 hover:bg-surface-2 hover:text-text">
            <MessageSquare className="size-3.5" aria-hidden /> {review.reply ? t("reviews.editReply") : t("reviews.reply")}
          </button>
        )}
        {signedIn && !isAuthor && <ReportButton targetType="review" targetId={review.id} open={reporting} setOpen={setReporting} />}
      </div>
      {replying && (
        <form onSubmit={(e) => void sendReply(e)} className="space-y-2">
          <TextArea value={reply} onChange={(e) => setReply(e.target.value)} rows={3} maxLength={4000} aria-label={t("reviews.reply")} />
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" type="button" onClick={() => setReplying(false)}>{t("common.cancel")}</Button>
            <Button size="sm" variant="primary" type="submit" disabled={!reply.trim()}>{t("reviews.sendReply")}</Button>
          </div>
        </form>
      )}
    </div>
  );
}

export function ReportButton({
  targetType,
  targetId,
  open,
  setOpen,
  label,
}: {
  targetType: "game" | "review" | "user";
  targetId: string;
  open: boolean;
  setOpen: (v: boolean) => void;
  label?: string;
}) {
  const { t } = useTranslation();
  const [reason, setReason] = useState<(typeof REPORT_REASONS)[number]>("spam");
  const [details, setDetails] = useState("");
  const [sent, setSent] = useState(false);
  if (sent) return <span className="text-xs text-faint">{t("reports.thanks")}</span>;
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="flex items-center gap-1 rounded px-2 py-1 text-xs text-faint hover:bg-surface-2 hover:text-text">
        <Flag className="size-3.5" aria-hidden /> {label ?? t("reports.report")}
      </button>
    );
  }
  return (
    <form
      className="flex w-full flex-wrap items-center gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        void api("/reports", { method: "POST", body: { targetType, targetId, reason, details } }).then(() => setSent(true));
      }}
    >
      <Select value={reason} onChange={(e) => setReason(e.target.value as typeof reason)} className="w-40" aria-label={t("reports.reason")}>
        {REPORT_REASONS.map((r) => <option key={r} value={r}>{t(`reports.reasons.${r}`)}</option>)}
      </Select>
      <input value={details} onChange={(e) => setDetails(e.target.value)} maxLength={500} placeholder={t("reports.details")} className="h-9 min-w-40 flex-1 rounded-md border border-line bg-bg px-3 text-sm" />
      <Button size="sm" type="submit">{t("reports.send")}</Button>
      <Button size="sm" variant="ghost" type="button" onClick={() => setOpen(false)}>{t("common.cancel")}</Button>
    </form>
  );
}
