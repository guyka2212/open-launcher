import { useEffect, useRef, useState } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router";
import { Download, LayoutDashboard, LogIn, LogOut, Plus, User } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useAuth } from "../lib/auth";
import { Button } from "../components/ui";

export function Layout() {
  const { pathname } = useLocation();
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
      <nav className="flex h-full items-stretch gap-1">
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
      <div className="ms-auto">
        <ProfileMenu />
      </div>
    </header>
  );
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
            <Link role="menuitem" to="/creator" onClick={() => setOpen(false)} className="flex w-full items-center gap-2 px-3 py-2 text-sm hover:bg-surface-3">
              <LayoutDashboard className="size-4" aria-hidden /> {t("nav.creator")}
            </Link>
            <Link role="menuitem" to="/creator?new=1" onClick={() => setOpen(false)} className="flex w-full items-center gap-2 px-3 py-2 text-sm hover:bg-surface-3">
              <Plus className="size-4" aria-hidden /> {t("nav.publish")}
            </Link>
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
  return (
    <footer className="flex h-8 shrink-0 items-center gap-2 border-t border-line bg-surface px-4 text-xs text-faint">
      <Download className="size-3.5" aria-hidden />
      <NavLink to="/downloads" className="hover:text-text">{t("status.noDownloads")}</NavLink>
    </footer>
  );
}
