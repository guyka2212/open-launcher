import { useEffect, useRef, useState } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router";
import { listen } from "@tauri-apps/api/event";
import { Download, Library, LayoutDashboard, LogIn, LogOut, Plus, Settings, Shield, Store, User, Users, WifiOff } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useAuth } from "../lib/auth";
import { Button } from "../components/ui";
import { NotificationsBell } from "../components/NotificationsBell";
import { isActive, useGames } from "../lib/games";
import { formatBytes } from "../lib/format";
import { isTauri } from "../lib/config";
import { useUpdater } from "../lib/updater";
import { Toaster } from "../lib/toast";

export function Layout() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  // The tray menu asks the window to open a page.
  useEffect(() => {
    if (!isTauri()) return;
    const off = listen<string>("navigate", (e) => void navigate(e.payload));
    return () => void off.then((f) => f());
  }, [navigate]);
  const main = useRef<HTMLElement>(null);
  // Scroll to top on page change (the window doesn't scroll, <main> does).
  useEffect(() => {
    main.current?.scrollTo({ top: 0 });
  }, [pathname]);

  return (
    <div className="flex h-full flex-col">
      <TopNav />
      <main ref={main} className="scroll-thin min-h-0 flex-1 overflow-y-auto">
        <Outlet />
      </main>
      <StatusBar />
      <BottomNav />
      <Toaster />
    </div>
  );
}

function TopNav() {
  const { t } = useTranslation();
  const tabs = [
    { to: "/store", label: t("nav.store") },
    { to: "/library", label: t("nav.library") },
    { to: "/community", label: t("nav.community") },
    { to: "/downloads", label: t("nav.downloads") },
  ];
  return (
    <header className="flex h-14 shrink-0 items-center gap-6 border-b border-line bg-surface px-4">
      <NavLink to="/store" className="flex items-center gap-2" aria-label="Open Launcher">
        <img src="/icon.svg" alt="" className="size-8" draggable={false} />
        <span className="hidden font-display text-lg font-semibold sm:inline">Open Launcher</span>
      </NavLink>
      <nav className="hidden h-full items-stretch gap-1 md:flex">
        {tabs.map((tab) => (
          <NavLink
            key={tab.to}
            to={tab.to}
            className={({ isActive }) =>
              `flex items-center border-b-2 px-3 font-display text-sm font-semibold uppercase tracking-wider transition-colors ${
                isActive ? "border-accent text-text" : "border-transparent text-muted hover:text-text"
              }`
            }
          >
            {tab.label}
          </NavLink>
        ))}
      </nav>
      <div className="ms-auto flex items-center gap-2">
        <SignedInBell />
        <ProfileMenu />
      </div>
    </header>
  );
}

function SignedInBell() {
  const { status } = useAuth();
  return status === "signed-in" ? <NotificationsBell /> : null;
}

function ProfileMenu() {
  const { t } = useTranslation();
  const { status, user, error, canSignIn, signIn, signOut } = useAuth();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [open]);

  if (status === "signed-in" && user) {
    return (
      <div ref={ref} className="relative">
        <button type="button" onClick={() => setOpen((o) => !o)} className="flex items-center gap-2 rounded-md px-2 py-1 hover:bg-surface-2" aria-haspopup="menu" aria-expanded={open}>
          {user.avatarUrl ? <img src={user.avatarUrl} alt="" className="size-8 rounded-full" /> : <User className="size-6" aria-hidden />}
          <span className="text-sm font-medium">{user.displayName}</span>
        </button>
        {open && (
          <div role="menu" className="absolute end-0 top-full z-40 mt-1 w-48 overflow-hidden rounded-md border border-line bg-surface-2 py-1 shadow-xl">
            <div className="px-3 py-2 text-xs text-faint">@{user.username}</div>
            <Link role="menuitem" to={`/profile/${user.username}`} onClick={() => setOpen(false)} className="flex w-full items-center gap-2 px-3 py-2 text-sm hover:bg-surface-3">
              <User className="size-4" aria-hidden /> {t("nav.profile")}
            </Link>
            <Link role="menuitem" to="/creator" onClick={() => setOpen(false)} className="flex w-full items-center gap-2 px-3 py-2 text-sm hover:bg-surface-3">
              <LayoutDashboard className="size-4" aria-hidden /> {t("nav.creator")}
            </Link>
            <Link role="menuitem" to="/creator?new=1" onClick={() => setOpen(false)} className="flex w-full items-center gap-2 px-3 py-2 text-sm hover:bg-surface-3">
              <Plus className="size-4" aria-hidden /> {t("nav.publish")}
            </Link>
            <Link role="menuitem" to="/settings" onClick={() => setOpen(false)} className="flex w-full items-center gap-2 px-3 py-2 text-sm hover:bg-surface-3">
              <Settings className="size-4" aria-hidden /> {t("nav.settings")}
            </Link>
            {user.role === "admin" && (
              <Link role="menuitem" to="/admin" onClick={() => setOpen(false)} className="flex w-full items-center gap-2 px-3 py-2 text-sm hover:bg-surface-3">
                <Shield className="size-4" aria-hidden /> {t("nav.admin")}
              </Link>
            )}
            <div className="my-1 border-t border-line" />
            <button role="menuitem" type="button" onClick={() => void signOut()} className="flex w-full items-center gap-2 px-3 py-2 text-sm hover:bg-surface-3">
              <LogOut className="size-4" aria-hidden /> {t("nav.signOut")}
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="flex items-center gap-3">
      <Link to="/settings" className="grid size-9 place-items-center rounded-md text-muted hover:bg-surface-2 hover:text-text" aria-label={t("nav.settings")}>
        <Settings className="size-5" aria-hidden />
      </Link>
      {error && <span className="max-w-64 truncate text-xs text-negative" title={error}>{error}</span>}
      <Button
        variant="primary"
        size="sm"
        onClick={() => void signIn()}
        loading={status === "signing-in" || status === "loading"}
        disabled={!canSignIn}
        title={canSignIn ? undefined : t("nav.browserOnly")}
      >
        <LogIn className="size-4" aria-hidden />
        {status === "signing-in" ? t("nav.signingIn") : t("nav.signIn")}
      </Button>
    </div>
  );
}

function StatusBar() {
  const { t } = useTranslation();
  const g = useGames();
  const active = Object.values(g.jobs).filter((j) => isActive(j));
  const first = active[0];
  const received = active.reduce((n, j) => n + j.received, 0);
  const total = active.reduce((n, j) => n + j.total, 0);
  const speed = active.reduce((n, j) => n + j.bytesPerSec, 0);
  const updates = Object.keys(g.updates).length;
  const launcher = useUpdater().state;
  const online = useOnline();
  return (
    <footer className="hidden h-8 shrink-0 items-center gap-3 border-t border-line bg-surface px-4 text-xs text-faint md:flex">
      <Download className="size-3.5" aria-hidden />
      <NavLink to="/downloads" className="flex min-w-0 items-center gap-3 hover:text-text">
        {first ? (
          <>
            <span className="truncate text-muted">
              {active.length > 1 ? t("status.downloadingMany", { count: active.length }) : t("status.downloading", { title: first.title })}
            </span>
            <span className="h-1 w-32 overflow-hidden rounded-full bg-surface-3">
              <span className="block h-full bg-accent" style={{ width: `${total ? (received / total) * 100 : 0}%` }} />
            </span>
            {speed > 0 && <span>{formatBytes(speed)}/s</span>}
          </>
        ) : (
          t("status.noDownloads")
        )}
      </NavLink>
      <span className="ms-auto flex items-center gap-4">
        {!online && <span className="flex items-center gap-1 text-mixed"><WifiOff className="size-3.5" aria-hidden /> {t("status.offline")}</span>}
        {updates > 0 && <NavLink to="/downloads" className="text-positive hover:underline">{t("status.updates", { count: updates })}</NavLink>}
        {launcher.status === "available" && <NavLink to="/settings" className="text-accent hover:underline">{t("status.launcherUpdate", { version: launcher.version })}</NavLink>}
      </span>
    </footer>
  );
}

function useOnline() {
  const [online, setOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, []);
  return online;
}

/** Phone layout: app-style tab bar at the bottom. */
function BottomNav() {
  const { t } = useTranslation();
  const tabs = [
    { to: "/store", label: t("nav.store"), icon: Store },
    { to: "/library", label: t("nav.library"), icon: Library },
    { to: "/community", label: t("nav.community"), icon: Users },
    { to: "/settings", label: t("nav.settings"), icon: Settings },
  ];
  return (
    <nav className="flex shrink-0 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] md:hidden" aria-label="Main">
      {tabs.map((tab) => (
        <NavLink
          key={tab.to}
          to={tab.to}
          className={({ isActive }) => `flex flex-1 flex-col items-center gap-0.5 py-2 text-[11px] font-medium ${isActive ? "text-accent" : "text-muted"}`}
        >
          <tab.icon className="size-5" aria-hidden />
          {tab.label}
        </NavLink>
      ))}
    </nav>
  );
}
