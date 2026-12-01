import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { MessageCircle, Send } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { ChatMessage, Conversation } from "@open-launcher/shared";
import { Button } from "../../components/ui";
import { TextInput, errorText } from "../../components/form";
import { api } from "../../lib/api";
import { formatDateTime } from "../../lib/format";
import { Avatar, useFriends } from "./CommunityPage";

export function ChatTab() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const friends = useFriends();
  const convs = useQuery({ queryKey: ["chats"], queryFn: () => api<Conversation[]>("/chats"), refetchInterval: 15_000 });
  const selected = params.get("with");

  // Friends you haven't messaged yet appear after existing conversations.
  const people = [
    ...(convs.data ?? []).map((c) => ({ user: c.user, unread: c.unread, last: c.last })),
    ...(friends.data?.friends ?? [])
      .filter((f) => !(convs.data ?? []).some((c) => c.user.id === f.id))
      .map((f) => ({ user: f, unread: 0, last: null as ChatMessage | null })),
  ];
  const current = people.find((p) => p.user.id === selected);

  return (
    <div className="grid h-[32rem] overflow-hidden rounded-lg border border-line md:grid-cols-[240px_1fr]">
      <ul className={`scroll-thin overflow-y-auto border-e border-line bg-surface ${selected ? "hidden md:block" : ""}`}>
        {people.length === 0 && <li className="p-4 text-sm text-faint">{t("chat.noFriends")}</li>}
        {people.map((p) => (
          <li key={p.user.id}>
            <button
              type="button"
              onClick={() => setParams({ with: p.user.id })}
              className={`flex w-full items-center gap-3 px-3 py-2.5 text-start hover:bg-surface-2 ${selected === p.user.id ? "bg-surface-3" : ""}`}
            >
              <Avatar user={p.user} size="size-9" presence={p.user.presence} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{p.user.displayName}</span>
                <span className="block truncate text-xs text-faint">{p.last ? `${p.last.fromMe ? `${t("chat.you")}: ` : ""}${p.last.body}` : t("chat.sayHi")}</span>
              </span>
              {p.unread > 0 && <span className="grid min-w-5 place-items-center rounded-full bg-accent px-1.5 text-[11px] font-bold text-accent-ink">{p.unread}</span>}
            </button>
          </li>
        ))}
      </ul>
      {current ? (
        <Thread key={current.user.id} user={current.user} onBack={() => setParams({})} />
      ) : (
        <div className="hidden flex-col items-center justify-center gap-2 text-faint md:flex">
          <MessageCircle className="size-10" aria-hidden />
          <p className="text-sm">{t("chat.pick")}</p>
        </div>
      )}
    </div>
  );
}

function Thread({ user, onBack }: { user: Conversation["user"]; onBack: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const thread = useQuery({ queryKey: ["chat", user.id], queryFn: () => api<ChatMessage[]>(`/chats/${user.id}`), refetchInterval: 5_000 });
  const unread = thread.data?.some((m) => !m.fromMe && !m.read);

  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [thread.data?.length]);
  useEffect(() => {
    if (!unread) return;
    void api(`/chats/${user.id}/read`, { method: "POST" }).then(() => {
      void qc.invalidateQueries({ queryKey: ["chats"] });
      void qc.invalidateQueries({ queryKey: ["chat-unread"] });
    });
  }, [unread, user.id, qc]);

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    const body = text.trim();
    if (!body) return;
    setError(null);
    setText("");
    try {
      await api(`/chats/${user.id}`, { method: "POST", body: { body } });
      await qc.invalidateQueries({ queryKey: ["chat", user.id] });
      void qc.invalidateQueries({ queryKey: ["chats"] });
    } catch (err) {
      setText(body);
      setError(errorText(err));
    }
  };

  return (
    <div className="flex min-h-0 flex-col">
      <div className="flex items-center gap-3 border-b border-line px-4 py-2.5">
        <button type="button" onClick={onBack} className="text-sm text-muted md:hidden">←</button>
        <Avatar user={user} size="size-8" presence={user.presence} />
        <Link to={`/profile/${user.username}`} className="font-medium hover:text-accent">{user.displayName}</Link>
      </div>
      <div className="scroll-thin min-h-0 flex-1 space-y-2 overflow-y-auto p-4">
        {thread.data?.length === 0 && <p className="text-center text-sm text-faint">{t("chat.empty", { name: user.displayName })}</p>}
        {thread.data?.map((m) => (
          <div key={m.id} className={`flex ${m.fromMe ? "justify-end" : "justify-start"}`}>
            <div className={`max-w-[75%] select-text whitespace-pre-wrap break-words rounded-lg px-3 py-2 text-sm ${m.fromMe ? "bg-accent/20" : "bg-surface-2"}`} title={formatDateTime(m.createdAt)}>
              {m.body}
            </div>
          </div>
        ))}
        <div ref={bottom} />
      </div>
      <form onSubmit={(e) => void send(e)} className="flex gap-2 border-t border-line p-3">
        <TextInput value={text} onChange={(e) => setText(e.target.value)} placeholder={t("chat.placeholder")} maxLength={2000} aria-label={t("chat.placeholder")} />
        <Button type="submit" variant="primary" disabled={!text.trim()} aria-label={t("chat.send")}><Send className="size-4" aria-hidden /></Button>
      </form>
      {error && <p className="px-3 pb-2 text-xs text-negative">{error}</p>}
    </div>
  );
}
