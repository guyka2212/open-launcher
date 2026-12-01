import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { Bell } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { NotificationView, Page } from "@open-launcher/shared";
import { api } from "../lib/api";
import { formatDateTime } from "../lib/format";

function link(n: NotificationView): string {
  switch (n.type) {
    case "friend_request":
      return "/community/friends";
    case "friend_accepted":
      return n.actor ? `/profile/${n.actor.username}` : "/community/friends";
    case "game_updated":
      return n.game ? `/library/game/${n.game.id}` : "/library";
    default:
      return n.game ? `/store/game/${n.game.slug}` : "/store";
  }
}

export function NotificationsBell() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const count = useQuery({
    queryKey: ["notifications", "count"],
    queryFn: () => api<{ count: number }>("/notifications/unread-count"),
    refetchInterval: 60_000,
    refetchIntervalInBackground: true,
  });
  const list = useQuery({
    queryKey: ["notifications", "list"],
    queryFn: () => api<Page<NotificationView>>("/notifications", { query: { limit: 20 } }),
    enabled: open,
  });

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [open]);

  const unread = count.data?.count ?? 0;
  const toggle = () => {
    const next = !open;
    setOpen(next);
    if (next && unread > 0) {
      void api("/notifications/read", { method: "POST", body: {} }).then(() => {
        void qc.invalidateQueries({ queryKey: ["notifications", "count"] });
      });
    }
  };

  return (
    <div ref={ref} className="relative">
      <button type="button" onClick={toggle} aria-expanded={open} aria-label={t("notifications.title", { count: unread })} className="relative grid size-9 place-items-center rounded-md text-muted hover:bg-surface-2 hover:text-text">
        <Bell className="size-5" aria-hidden />
        {unread > 0 && (
          <span className="absolute -end-0.5 -top-0.5 grid min-w-4 place-items-center rounded-full bg-accent px-1 text-[10px] font-bold text-accent-ink">{unread > 9 ? "9+" : unread}</span>
        )}
      </button>
      {open && (
        <div className="absolute end-0 top-full z-40 mt-1 w-96 overflow-hidden rounded-md border border-line bg-surface-2 shadow-xl">
          <div className="border-b border-line px-4 py-2.5 text-sm font-semibold">{t("notifications.heading")}</div>
          <div className="scroll-thin max-h-[28rem] overflow-y-auto">
            {list.isLoading ? (
              <p className="p-4 text-sm text-faint">…</p>
            ) : !list.data?.items.length ? (
              <p className="p-6 text-center text-sm text-faint">{t("notifications.empty")}</p>
            ) : (
              <ul>
                {list.data.items.map((n) => (
                  <li key={n.id}>
                    <Link to={link(n)} onClick={() => setOpen(false)} className={`flex gap-3 px-4 py-3 hover:bg-surface-3 ${n.read ? "" : "bg-accent/5"}`}>
                      <span className="aspect-[2/3] w-9 shrink-0 overflow-hidden rounded-sm bg-surface-3">
                        {n.game?.coverUrl ? <img src={n.game.coverUrl} alt="" className="size-full object-cover" /> : n.actor?.avatarUrl ? <img src={n.actor.avatarUrl} alt="" className="size-full object-cover" /> : null}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm">
                          {t(`notifications.types.${n.type}`, { name: n.actor?.displayName ?? "", game: n.game?.title ?? "" })}
                        </span>
                        <span className="block text-xs text-faint">{formatDateTime(n.createdAt)}</span>
                      </span>
                      {!n.read && <span className="mt-1.5 size-2 shrink-0 rounded-full bg-accent" aria-hidden />}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
