import { useEffect, useRef, useState } from "react";
import { Link, NavLink, Outlet, useNavigate } from "react-router";
import { Clock, Search } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useSuggest } from "../../lib/queries";

export function StoreLayout() {
  const { t } = useTranslation();
  const tab = ({ isActive }: { isActive: boolean }) =>
    `rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${isActive ? "bg-surface-3 text-text" : "text-muted hover:text-text"}`;
  return (
    <div className="mx-auto w-full max-w-[1280px] px-6 pb-16">
      <div className="sticky top-0 z-30 -mx-6 mb-6 flex items-center gap-2 border-b border-line/60 bg-bg/90 px-6 py-3 backdrop-blur">
        <NavLink to="/store" end className={tab}>{t("store.home")}</NavLink>
        <NavLink to="/store/browse" className={tab}>{t("store.browse")}</NavLink>
        <div className="ms-auto w-full max-w-sm">
          <SearchBox />
        </div>
      </div>
      <Outlet />
    </div>
  );
}

function useDebounced<T>(value: T, ms: number) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setV(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return v;
}

/** Search with instant suggestions. Enter opens the full results. */
function SearchBox() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const debounced = useDebounced(q, 150);
  const { data } = useSuggest(debounced);
  const items = q.trim() ? data ?? [] : [];
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const close = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, []);

  const submit = () => {
    const pick = items[active];
    setOpen(false);
    if (pick) navigate(`/store/game/${pick.slug}`);
    else if (q.trim()) navigate(`/store/browse?q=${encodeURIComponent(q.trim())}`);
  };

  return (
    <div ref={box} className="relative">
      <form
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-faint" aria-hidden />
        <input
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setOpen(true);
            setActive(-1);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, items.length - 1)); }
            if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, -1)); }
            if (e.key === "Escape") setOpen(false);
          }}
          placeholder={t("store.searchPlaceholder")}
          aria-label={t("store.searchPlaceholder")}
          role="combobox"
          aria-expanded={open && items.length > 0}
          aria-controls="search-suggestions"
          className="h-9 w-full rounded-md border border-line bg-surface ps-9 pe-3 text-sm placeholder:text-faint focus:border-accent focus:outline-none"
        />
      </form>
      {open && items.length > 0 && (
        <ul id="search-suggestions" role="listbox" className="absolute inset-x-0 top-full z-40 mt-1 overflow-hidden rounded-md border border-line bg-surface-2 shadow-xl">
          {items.map((s, i) => (
            <li key={s.id} role="option" aria-selected={i === active}>
              <Link
                to={`/store/game/${s.slug}`}
                onClick={() => setOpen(false)}
                onMouseEnter={() => setActive(i)}
                className={`flex items-center gap-3 px-3 py-2 ${i === active ? "bg-surface-3" : ""}`}
              >
                {s.coverUrl ? <img src={s.coverUrl} alt="" className="h-12 w-8 rounded-sm object-cover" /> : <div className="h-12 w-8 rounded-sm bg-surface-3" />}
                <span className="truncate text-sm">{s.title}</span>
                {s.isUpcoming && <Clock className="ms-auto size-4 shrink-0 text-accent" aria-label={t("game.comingSoon")} />}
              </Link>
            </li>
          ))}
          <li>
            <Link to={`/store/browse?q=${encodeURIComponent(q.trim())}`} onClick={() => setOpen(false)} className="block border-t border-line px-3 py-2 text-xs text-muted hover:text-accent">
              {t("store.viewAllResults", { q: q.trim() })}
            </Link>
          </li>
        </ul>
      )}
    </div>
  );
}
