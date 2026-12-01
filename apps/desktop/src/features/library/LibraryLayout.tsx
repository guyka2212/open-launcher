import { useMemo, useState } from "react";
import { NavLink, Outlet, useNavigate } from "react-router";
import { ChevronDown, FolderPlus, Gamepad2, Heart, Library, Link2, Search, Star } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import type { CollectionView, LibraryItem } from "@open-launcher/shared";
import { Button, EmptyState, ErrorState, Skeleton } from "../../components/ui";
import { TextInput, errorText } from "../../components/form";
import { api, ApiError } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { isActive, useGames, type InstalledGame } from "../../lib/games";
import { useCollections, useLibrary } from "../../lib/queries";

export type LibraryFilter = "all" | "installed" | "favorites" | "hidden";

export interface LibraryContext {
  items: LibraryItem[];
  collections: CollectionView[];
}

export function LibraryLayout() {
  const { t } = useTranslation();
  const { status, signIn } = useAuth();
  const signedIn = status === "signed-in";
  const lib = useLibrary(signedIn);
  const games = useGames();
  const cols = useCollections(signedIn);

  if (status === "loading") return null;
  if (!signedIn) {
    return (
      <div>
        <EmptyState icon={<Library className="size-12" />} title={t("library.signInTitle")} body={t("library.signInBody")} />
        <div className="-mt-16 flex justify-center">
          <Button variant="primary" onClick={() => void signIn()}>{t("nav.signIn")}</Button>
        </div>
      </div>
    );
  }
  // Offline: show what's installed so games can still be played.
  const offline = lib.error instanceof ApiError && lib.error.status === 0;
  const items = lib.data ?? (offline ? offlineItems(Object.values(games.installed)) : undefined);
  if (lib.error && !offline) return <ErrorState error={lib.error} onRetry={() => void lib.refetch()} />;

  return (
    <div className="flex h-full min-h-0 flex-col">
      {offline && (
        <div className="flex items-center gap-3 border-b border-mixed/40 bg-mixed/10 px-4 py-2 text-sm text-mixed">
          {t("library.offline")}
          <button type="button" className="ms-auto underline" onClick={() => void lib.refetch()}>{t("common.retry")}</button>
        </div>
      )}
      <div className="flex min-h-0 flex-1">
        <Sidebar items={items} collections={cols.data ?? []} loading={lib.isLoading} />
        <div className="scroll-thin min-w-0 flex-1 overflow-y-auto">
          {items && <Outlet context={{ items, collections: cols.data ?? [] } satisfies LibraryContext} />}
        </div>
      </div>
    </div>
  );
}

function Sidebar({ items, collections, loading }: { items?: LibraryItem[]; collections: CollectionView[]; loading: boolean }) {
  const { t } = useTranslation();
  const g = useGames();
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<LibraryFilter>("all");
  const [open, setOpen] = useState<Record<string, boolean>>({ favorites: true, all: true });

  const visible = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (items ?? []).filter((i) => {
      if (needle && !i.title.toLowerCase().includes(needle)) return false;
      if (filter === "hidden") return i.hidden;
      if (i.hidden) return false;
      if (filter === "installed") return !!g.installed[i.gameId];
      if (filter === "favorites") return i.favorite;
      return true;
    });
  }, [items, q, filter, g.installed]);

  const favorites = visible.filter((i) => i.favorite);
  const byId = new Map(visible.map((i) => [i.gameId, i]));

  return (
    <aside className="hidden w-72 shrink-0 flex-col border-e border-line bg-surface md:flex">
      <div className="space-y-2 border-b border-line p-3">
        <NavLink to="/library" end className={({ isActive: a }) => `flex items-center gap-2 rounded-md px-2 py-1.5 text-sm font-semibold ${a ? "bg-surface-3" : "hover:bg-surface-2"}`}>
          <Library className="size-4" aria-hidden /> {t("library.home")}
        </NavLink>
        <div className="relative">
          <Search className="pointer-events-none absolute start-2.5 top-1/2 size-4 -translate-y-1/2 text-faint" aria-hidden />
          <TextInput value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("library.search")} className="ps-8" aria-label={t("library.search")} />
        </div>
        <div className="flex gap-1" role="group" aria-label={t("library.filter")}>
          {(["all", "installed", "favorites", "hidden"] as const).map((f) => (
            <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)} className={`flex-1 rounded px-1.5 py-1 text-xs ${filter === f ? "bg-surface-3 text-text" : "text-muted hover:text-text"}`}>
              {t(`library.filters.${f}`)}
            </button>
          ))}
        </div>
      </div>

      <nav className="scroll-thin min-h-0 flex-1 overflow-y-auto p-2" aria-label={t("nav.library")}>
        {loading ? (
          <div className="space-y-2 p-1">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-8" />)}</div>
        ) : (
          <>
            {filter === "all" && favorites.length > 0 && (
              <Group id="favorites" icon={<Star className="size-3.5" aria-hidden />} label={t("library.favorites")} count={favorites.length} open={open} setOpen={setOpen}>
                {favorites.map((i) => <GameLink key={i.gameId} item={i} />)}
              </Group>
            )}
            {filter === "all" &&
              collections.map((c) => {
                const games = c.gameIds.map((id) => byId.get(id)).filter((x): x is LibraryItem => !!x);
                return (
                  <Group key={c.id} id={c.id} icon={<Heart className="size-3.5" aria-hidden />} label={c.name} count={games.length} open={open} setOpen={setOpen} to={`/library/collection/${c.id}`}>
                    {games.map((i) => <GameLink key={i.gameId} item={i} />)}
                  </Group>
                );
              })}
            <Group id="all" icon={<Gamepad2 className="size-3.5" aria-hidden />} label={t(`library.filters.${filter}`)} count={visible.length} open={open} setOpen={setOpen}>
              {visible.map((i) => <GameLink key={i.gameId} item={i} />)}
              {visible.length === 0 && <p className="px-2 py-3 text-xs text-faint">{t("library.noneMatch")}</p>}
            </Group>
          </>
        )}
      </nav>

      <div className="space-y-2 border-t border-line p-3">
        <NewCollection />
        <OpenShared />
      </div>
    </aside>
  );
}

function Group({
  id,
  icon,
  label,
  count,
  open,
  setOpen,
  to,
  children,
}: {
  id: string;
  icon: React.ReactNode;
  label: string;
  count: number;
  open: Record<string, boolean>;
  setOpen: React.Dispatch<React.SetStateAction<Record<string, boolean>>>;
  to?: string;
  children: React.ReactNode;
}) {
  const isOpen = open[id] ?? false;
  return (
    <div className="mb-2">
      <div className="flex items-center">
        <button type="button" onClick={() => setOpen((o) => ({ ...o, [id]: !isOpen }))} aria-expanded={isOpen} className="flex flex-1 items-center gap-1.5 rounded px-1.5 py-1 text-xs font-semibold uppercase tracking-wide text-faint hover:text-text">
          <ChevronDown className={`size-3.5 transition-transform ${isOpen ? "" : "-rotate-90 rtl:rotate-90"}`} aria-hidden />
          {icon}
          <span className="truncate">{label}</span>
          <span className="ms-auto font-normal">{count}</span>
        </button>
        {to && (
          <NavLink to={to} className="rounded px-1.5 py-1 text-xs text-faint hover:text-accent">
            ›
          </NavLink>
        )}
      </div>
      {isOpen && <ul className="mt-0.5">{children}</ul>}
    </div>
  );
}

function GameLink({ item }: { item: LibraryItem }) {
  const g = useGames();
  const installed = !!g.installed[item.gameId];
  const job = g.jobs[item.gameId];
  const running = g.running.has(item.gameId);
  const update = !!g.updates[item.gameId];
  return (
    <li>
      <NavLink
        to={`/library/game/${item.gameId}`}
        className={({ isActive: a }) =>
          `flex items-center gap-2 rounded px-2 py-1 text-sm ${a ? "bg-surface-3 text-text" : installed ? "text-text hover:bg-surface-2" : "text-muted hover:bg-surface-2"}`
        }
      >
        <span className="size-6 shrink-0 overflow-hidden rounded-sm bg-surface-2">
          {item.coverUrl && <img src={item.coverUrl} alt="" className="size-full object-cover" />}
        </span>
        <span className="min-w-0 flex-1 truncate">{item.title}</span>
        {running ? (
          <span className="size-2 rounded-full bg-accent" title="Running" />
        ) : isActive(job) ? (
          <span className="text-[10px] text-accent">{job!.total ? Math.floor((job!.received / job!.total) * 100) : 0}%</span>
        ) : update ? (
          <span className="size-2 rounded-full bg-positive" title="Update" />
        ) : null}
      </NavLink>
    </li>
  );
}

function NewCollection() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [name, setName] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (name === null) {
    return (
      <button type="button" onClick={() => setName("")} className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-sm text-muted hover:bg-surface-2 hover:text-text">
        <FolderPlus className="size-4" aria-hidden /> {t("library.newCollection")}
      </button>
    );
  }
  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return setName(null);
    try {
      await api("/collections", { method: "POST", body: { name: name.trim() } });
      await qc.invalidateQueries({ queryKey: ["collections"] });
      setName(null);
    } catch (err) {
      setError(errorText(err));
    }
  };
  return (
    <form onSubmit={(e) => void create(e)}>
      <TextInput autoFocus value={name} maxLength={60} onChange={(e) => setName(e.target.value)} onBlur={() => !name.trim() && setName(null)} placeholder={t("library.collectionName")} aria-label={t("library.collectionName")} />
      {error && <p className="mt-1 text-xs text-negative">{error}</p>}
    </form>
  );
}

/** Paste a friend's share link or code to view their public collection. */
function OpenShared() {
  const { t } = useTranslation();
  const nav = useNavigate();
  const [value, setValue] = useState<string | null>(null);
  if (value === null) {
    return (
      <button type="button" onClick={() => setValue("")} className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-sm text-muted hover:bg-surface-2 hover:text-text">
        <Link2 className="size-4" aria-hidden /> {t("library.openShared")}
      </button>
    );
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const code = value.trim().split(/[/#]/).filter(Boolean).pop() ?? "";
        if (code) void nav(`/collection/${encodeURIComponent(code)}`);
        setValue(null);
      }}
    >
      <TextInput autoFocus value={value} onChange={(e) => setValue(e.target.value)} onBlur={() => !value.trim() && setValue(null)} placeholder={t("library.shareCode")} aria-label={t("library.shareCode")} />
    </form>
  );
}

function offlineItems(installed: InstalledGame[]): LibraryItem[] {
  return installed.map((g) => ({
    gameId: g.gameId,
    slug: g.slug,
    title: g.title,
    coverUrl: null,
    headerUrl: null,
    platforms: [],
    developer: { id: "", username: "", displayName: "", avatarUrl: null },
    addedAt: g.installedAt,
    favorite: false,
    hidden: false,
    playtimeMinutes: 0,
    lastPlayedAt: null,
    autoUpdate: "never",
    releaseAt: null,
    isUpcoming: false,
    available: false,
    cloudSavePath: null,
    currentVersion: null,
  }));
}
