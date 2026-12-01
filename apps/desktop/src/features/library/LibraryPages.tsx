import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useOutletContext, useParams } from "react-router";
import {
  Check,
  Copy,
  ExternalLink,
  FolderOpen,
  Gamepad2,
  Globe,
  Lock,
  MoreHorizontal,
  ShieldCheck,
  Star,
  Trash2,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AUTO_UPDATE_MODES, type CollectionView, type LibraryItem, type PublicCollection } from "@open-launcher/shared";
import { Button, EmptyState, ErrorState, SectionTitle, Spinner } from "../../components/ui";
import { Card, Select, TextInput, errorText } from "../../components/form";
import { GameCapsule } from "../../components/GameCapsule";
import { Markdown } from "../../components/Markdown";
import { PlayButton } from "../../components/PlayButton";
import { RemoteInstallButton } from "../../components/RemoteInstallButton";
import { api } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { useGames } from "../../lib/games";
import { formatBytes, formatDate, formatHours } from "../../lib/format";
import { useNews } from "../../lib/queries";
import type { LibraryContext } from "./LibraryLayout";

const useLib = () => useOutletContext<LibraryContext>();

function Cover({ item, onClick }: { item: LibraryItem; onClick?: () => void }) {
  const g = useGames();
  return (
    <button type="button" onClick={onClick} className="group text-start">
      <div className="relative aspect-[2/3] overflow-hidden rounded-md bg-surface-2 ring-accent transition group-hover:ring-2">
        {item.coverUrl ? <img src={item.coverUrl} alt="" className="size-full object-cover" /> : <Gamepad2 className="m-auto mt-[40%] size-8 text-faint" aria-hidden />}
        {!g.installed[item.gameId] && <span className="absolute inset-0 bg-bg/40" aria-hidden />}
      </div>
      <div className="mt-1.5 truncate text-sm font-medium">{item.title}</div>
    </button>
  );
}

// ---------- home ----------

export function LibraryHome() {
  const { t } = useTranslation();
  const nav = useNavigate();
  const { items } = useLib();
  const shown = items.filter((i) => !i.hidden);
  const recent = [...shown].filter((i) => i.lastPlayedAt).sort((a, b) => (b.lastPlayedAt ?? 0) - (a.lastPlayedAt ?? 0)).slice(0, 6);

  if (!shown.length) {
    return (
      <div>
        <EmptyState icon={<Gamepad2 className="size-12" />} title={t("library.emptyTitle")} body={t("library.emptyBody")} />
        <div className="-mt-16 flex justify-center">
          <Link to="/store" className="inline-flex h-10 items-center rounded-md bg-accent px-4 text-sm font-semibold text-accent-ink hover:bg-accent-strong">{t("library.browseStore")}</Link>
        </div>
      </div>
    );
  }
  return (
    <div className="space-y-10 p-6">
      {recent.length > 0 && (
        <section>
          <SectionTitle>{t("library.recent")}</SectionTitle>
          <div className="grid grid-cols-3 gap-4 md:grid-cols-6">
            {recent.map((i) => <Cover key={i.gameId} item={i} onClick={() => void nav(`/library/game/${i.gameId}`)} />)}
          </div>
        </section>
      )}
      <section>
        <SectionTitle>{t("library.allGames", { count: shown.length })}</SectionTitle>
        <div className="grid grid-cols-3 gap-4 md:grid-cols-5 xl:grid-cols-7">
          {shown.map((i) => <Cover key={i.gameId} item={i} onClick={() => void nav(`/library/game/${i.gameId}`)} />)}
        </div>
      </section>
    </div>
  );
}

// ---------- one game ----------

export function LibraryGame() {
  const { t } = useTranslation();
  const { gameId = "" } = useParams();
  const { items, collections } = useLib();
  const item = items.find((i) => i.gameId === gameId);
  if (!item) return <EmptyState title={t("library.notInLibrary")} />;
  return <LibraryGameView key={item.gameId} item={item} collections={collections} />;
}

function LibraryGameView({ item, collections }: { item: LibraryItem; collections: CollectionView[] }) {
  const { t } = useTranslation();
  const g = useGames();
  const qc = useQueryClient();
  const news = useNews(item.available ? item.gameId : undefined);
  const installed = g.installed[item.gameId];
  const update = g.updates[item.gameId];
  const [menu, setMenu] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent) => !menuRef.current?.contains(e.target as Node) && setMenu(false);
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [menu]);

  const patch = async (body: Partial<Pick<LibraryItem, "favorite" | "hidden" | "autoUpdate">>) => {
    await api(`/library/${item.gameId}`, { method: "PATCH", body });
    await qc.invalidateQueries({ queryKey: ["library"] });
  };

  return (
    <div>
      <div className="relative h-72 overflow-hidden bg-surface-2">
        {item.headerUrl && <img src={item.headerUrl} alt="" className="size-full object-cover" />}
        <div className="absolute inset-0 bg-gradient-to-t from-bg via-bg/40 to-transparent" />
        <h1 className="absolute bottom-5 start-6 text-4xl font-semibold drop-shadow-lg">{item.title}</h1>
      </div>

      <div className="flex flex-wrap items-center gap-6 border-b border-line bg-surface px-6 py-4">
        {item.available || installed ? (
          <PlayButton game={{ id: item.gameId, slug: item.slug, title: item.title }} hasBuild={!!item.currentVersion || !!installed} />
        ) : (
          <span className="text-sm text-mixed">{t("library.unavailable")}</span>
        )}
        {item.available && <RemoteInstallButton gameId={item.gameId} platforms={item.platforms} />}
        <Stat label={t("library.playtime")} value={formatHours(item.playtimeMinutes)} />
        <Stat label={t("library.lastPlayed")} value={item.lastPlayedAt ? formatDate(item.lastPlayedAt) : t("library.never")} />
        {installed && <Stat label={t("library.size")} value={formatBytes(installed.sizeBytes)} />}
        {installed && <Stat label={t("library.version")} value={`v${installed.version}${update ? ` → v${update.version}` : ""}`} />}

        <div className="ms-auto flex items-center gap-2">
          <Button variant="ghost" size="sm" onClick={() => void patch({ favorite: !item.favorite })} aria-pressed={item.favorite} title={t("library.favorite")}>
            <Star className={`size-4 ${item.favorite ? "fill-mixed text-mixed" : ""}`} aria-hidden />
          </Button>
          {item.available && (
            <Link to={`/store/game/${item.slug}`} className="inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-sm text-muted hover:bg-surface-2 hover:text-text">
              <ExternalLink className="size-4" aria-hidden /> {t("library.storePage")}
            </Link>
          )}
          <div ref={menuRef} className="relative">
            <Button variant="ghost" size="sm" onClick={() => setMenu((m) => !m)} aria-expanded={menu} aria-label={t("library.more")}>
              <MoreHorizontal className="size-4" aria-hidden />
            </Button>
            {menu && <GameMenu item={item} collections={collections} onClose={() => setMenu(false)} patch={patch} />}
          </div>
        </div>
      </div>

      <div className="grid gap-6 p-6 lg:grid-cols-[1fr_320px]">
        <section className="space-y-4">
          <SectionTitle>{t("game.news")}</SectionTitle>
          {update?.patchNotesMd && (
            <Card title={t("library.updateAvailable", { version: update.version })}>
              <div className="text-sm"><Markdown>{update.patchNotesMd}</Markdown></div>
            </Card>
          )}
          {news.data?.items.length ? (
            news.data.items.map((n) => (
              <Card key={n.id} title={n.title} action={<span className="text-xs text-faint">{formatDate(n.createdAt)}</span>}>
                <div className="text-sm"><Markdown>{n.bodyMd}</Markdown></div>
              </Card>
            ))
          ) : (
            !update && <p className="text-sm text-faint">{t("game.noNews")}</p>
          )}
        </section>
        <aside className="space-y-4">
          <Card title={t("library.settings")}>
            <label className="block text-sm">
              <span className="mb-1.5 block text-muted">{t("library.autoUpdate")}</span>
              <Select value={item.autoUpdate} onChange={(e) => void patch({ autoUpdate: e.target.value as LibraryItem["autoUpdate"] })}>
                {AUTO_UPDATE_MODES.map((m) => <option key={m} value={m}>{t(`library.autoUpdateModes.${m}`)}</option>)}
              </Select>
            </label>
          </Card>
          <Card title={t("game.developer")}>
            <Link to={`/store/developer/${item.developer.username}`} className="flex items-center gap-3 hover:text-accent">
              {item.developer.avatarUrl && <img src={item.developer.avatarUrl} alt="" className="size-10 rounded-full" />}
              <span className="font-medium">{item.developer.displayName}</span>
            </Link>
          </Card>
        </aside>
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-xs uppercase tracking-wide text-faint">{label}</div>
      <div className="text-sm font-semibold">{value}</div>
    </div>
  );
}

function GameMenu({
  item,
  collections,
  onClose,
  patch,
}: {
  item: LibraryItem;
  collections: CollectionView[];
  onClose: () => void;
  patch: (b: { hidden?: boolean }) => Promise<void>;
}) {
  const { t } = useTranslation();
  const g = useGames();
  const nav = useNavigate();
  const qc = useQueryClient();
  const installed = g.installed[item.gameId];
  const [msg, setMsg] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<"uninstall" | "remove" | null>(null);

  const act = async (fn: () => Promise<unknown>, done?: string) => {
    try {
      await fn();
      if (done) setMsg(done);
      else onClose();
    } catch (e) {
      setMsg(typeof e === "string" ? e : errorText(e));
    }
  };
  const toggleCollection = async (c: CollectionView) => {
    const ids = c.gameIds.includes(item.gameId) ? c.gameIds.filter((id) => id !== item.gameId) : [...c.gameIds, item.gameId];
    await api(`/collections/${c.id}/games`, { method: "PUT", body: { gameIds: ids } });
    await qc.invalidateQueries({ queryKey: ["collections"] });
  };
  const row = "flex w-full items-center gap-2 px-3 py-2 text-start text-sm hover:bg-surface-3";

  return (
    <div role="menu" className="absolute end-0 top-full z-40 mt-1 w-64 overflow-hidden rounded-md border border-line bg-surface-2 py-1 shadow-xl">
      {collections.length > 0 && (
        <>
          <div className="px-3 pb-1 pt-2 text-xs text-faint">{t("library.collections")}</div>
          {collections.map((c) => (
            <button key={c.id} role="menuitemcheckbox" aria-checked={c.gameIds.includes(item.gameId)} type="button" className={row} onClick={() => void toggleCollection(c)}>
              <span className="grid size-4 place-items-center rounded-sm border border-line">{c.gameIds.includes(item.gameId) && <Check className="size-3" aria-hidden />}</span>
              {c.name}
            </button>
          ))}
          <div className="my-1 border-t border-line" />
        </>
      )}
      {installed && g.supported && (
        <>
          <button role="menuitem" type="button" className={row} onClick={() => void act(() => g.openFolder(item.gameId))}>
            <FolderOpen className="size-4" aria-hidden /> {t("library.openFolder")}
          </button>
          <button
            role="menuitem"
            type="button"
            className={row}
            onClick={() =>
              void act(async () => {
                const r = await g.verify(item.gameId);
                setMsg(r.ok ? t("library.verifyOk", { count: r.checked }) : t("library.verifyBad", { missing: r.missing, changed: r.changed }));
              }, undefined)
            }
          >
            <ShieldCheck className="size-4" aria-hidden /> {t("library.verify")}
          </button>
          {confirm === "uninstall" ? (
            <button role="menuitem" type="button" className={`${row} text-negative`} onClick={() => void act(() => g.uninstall(item.gameId))}>
              <Trash2 className="size-4" aria-hidden /> {t("library.confirmUninstall")}
            </button>
          ) : (
            <button role="menuitem" type="button" className={row} onClick={() => setConfirm("uninstall")}>
              <Trash2 className="size-4" aria-hidden /> {t("library.uninstall")}
            </button>
          )}
          <div className="my-1 border-t border-line" />
        </>
      )}
      <button role="menuitem" type="button" className={row} onClick={() => void act(() => patch({ hidden: !item.hidden }))}>
        {item.hidden ? t("library.unhide") : t("library.hide")}
      </button>
      {confirm === "remove" ? (
        <button
          role="menuitem"
          type="button"
          className={`${row} text-negative`}
          onClick={() =>
            void act(async () => {
              await api(`/library/${item.gameId}`, { method: "DELETE" });
              await qc.invalidateQueries({ queryKey: ["library"] });
              void nav("/library");
            })
          }
        >
          {t("library.confirmRemove")}
        </button>
      ) : (
        <button role="menuitem" type="button" className={row} onClick={() => setConfirm("remove")} disabled={!!installed} title={installed ? t("library.uninstallFirst") : undefined}>
          {t("library.remove")}
        </button>
      )}
      {msg && <p className="border-t border-line px-3 py-2 text-xs text-muted">{msg}</p>}
    </div>
  );
}

// ---------- my collection ----------

export function CollectionPage() {
  const { t } = useTranslation();
  const nav = useNavigate();
  const qc = useQueryClient();
  const { id = "" } = useParams();
  const { items, collections } = useLib();
  const col = collections.find((c) => c.id === id);
  const [name, setName] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  if (!col) return <EmptyState title={t("library.collectionMissing")} />;
  const games = col.gameIds.map((gid) => items.find((i) => i.gameId === gid)).filter((x): x is LibraryItem => !!x);

  const save = async (body: Partial<Pick<CollectionView, "name" | "isPublic">>) => {
    await api(`/collections/${col.id}`, { method: "PATCH", body });
    await qc.invalidateQueries({ queryKey: ["collections"] });
  };
  return (
    <div className="space-y-6 p-6">
      <div className="flex flex-wrap items-center gap-3">
        {name === null ? (
          <h1 className="cursor-text text-3xl font-semibold" onDoubleClick={() => setName(col.name)} title={t("library.renameHint")}>{col.name}</h1>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (name.trim()) void save({ name: name.trim() });
              setName(null);
            }}
          >
            <TextInput autoFocus value={name} maxLength={60} onChange={(e) => setName(e.target.value)} onBlur={() => setName(null)} />
          </form>
        )}
        <div className="ms-auto flex items-center gap-2">
          <Button size="sm" variant="secondary" onClick={() => void save({ isPublic: !col.isPublic })}>
            {col.isPublic ? <Globe className="size-4" aria-hidden /> : <Lock className="size-4" aria-hidden />}
            {col.isPublic ? t("library.public") : t("library.private")}
          </Button>
          {col.isPublic && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                void navigator.clipboard.writeText(col.shareSlug).then(() => setCopied(true));
              }}
              title={t("library.copyCodeHint")}
            >
              {copied ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />} {t("library.copyCode")}
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost"
            onClick={() =>
              void api(`/collections/${col.id}`, { method: "DELETE" }).then(async () => {
                await qc.invalidateQueries({ queryKey: ["collections"] });
                void nav("/library");
              })
            }
          >
            <Trash2 className="size-4" aria-hidden /> {t("library.deleteCollection")}
          </Button>
        </div>
      </div>
      {games.length === 0 ? (
        <p className="text-muted">{t("library.collectionEmpty")}</p>
      ) : (
        <div className="grid grid-cols-3 gap-4 md:grid-cols-5 xl:grid-cols-7">
          {games.map((i) => <Cover key={i.gameId} item={i} onClick={() => void nav(`/library/game/${i.gameId}`)} />)}
        </div>
      )}
    </div>
  );
}

// ---------- someone else's shared collection ----------

export function SharedCollectionPage() {
  const { t } = useTranslation();
  const { slug = "" } = useParams();
  const { status, signIn } = useAuth();
  const qc = useQueryClient();
  const [result, setResult] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const q = useQuery({ queryKey: ["shared-collection", slug], queryFn: () => api<PublicCollection>(`/c/${encodeURIComponent(slug)}`) });
  if (q.isLoading) return <div className="grid h-64 place-items-center"><Spinner /></div>;
  if (q.error || !q.data) return <ErrorState error={q.error} />;

  const copy = async () => {
    if (status !== "signed-in") return void signIn();
    setBusy(true);
    try {
      const r = await api<{ added: number }>(`/c/${encodeURIComponent(slug)}/copy`, { method: "POST" });
      setResult(t("library.copied", { count: r.added }));
      void qc.invalidateQueries({ queryKey: ["library"] });
      void qc.invalidateQueries({ queryKey: ["collections"] });
    } catch (e) {
      setResult(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mx-auto max-w-6xl space-y-6 px-6 py-8">
      <div className="flex flex-wrap items-end gap-4">
        <div>
          <h1 className="text-3xl font-semibold">{q.data.name}</h1>
          <p className="mt-1 text-muted">{t("library.sharedBy", { name: q.data.owner.displayName })}</p>
          {q.data.description && <p className="mt-2 max-w-2xl text-sm text-muted">{q.data.description}</p>}
        </div>
        <div className="ms-auto flex flex-col items-end gap-1">
          <Button variant="primary" loading={busy} onClick={() => void copy()}>{t("library.copyToLibrary")}</Button>
          {result && <p className="text-xs text-muted">{result}</p>}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4 lg:grid-cols-6">
        {q.data.games.map((g) => <GameCapsule key={g.id} game={g} />)}
      </div>
    </div>
  );
}
