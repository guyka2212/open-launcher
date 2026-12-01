import { useEffect, useState } from "react";
import { Trophy, X } from "lucide-react";

interface Toast {
  id: number;
  title: string;
  body?: string;
  kind?: "achievement" | "info" | "error";
}

let next = 1;
const listeners = new Set<(t: Toast) => void>();

/** Shows a short message in the corner (achievement unlocked, cloud save synced…). */
export function toast(t: Omit<Toast, "id">) {
  const full = { ...t, id: next++ };
  for (const l of listeners) l(full);
}

export function Toaster() {
  const [items, setItems] = useState<Toast[]>([]);
  useEffect(() => {
    const add = (t: Toast) => {
      setItems((s) => [...s.slice(-3), t]);
      window.setTimeout(() => setItems((s) => s.filter((x) => x.id !== t.id)), 6000);
    };
    listeners.add(add);
    return () => void listeners.delete(add);
  }, []);
  return (
    <div className="pointer-events-none fixed bottom-12 end-4 z-50 flex w-80 flex-col gap-2" role="status" aria-live="polite">
      {items.map((t) => (
        <div key={t.id} className={`pointer-events-auto flex gap-3 rounded-lg border bg-surface-2 p-3 shadow-xl ${t.kind === "error" ? "border-negative/50" : t.kind === "achievement" ? "border-mixed/60" : "border-line"}`}>
          {t.kind === "achievement" && <Trophy className="mt-0.5 size-5 shrink-0 text-mixed" aria-hidden />}
          <div className="min-w-0 flex-1">
            <div className="text-sm font-semibold">{t.title}</div>
            {t.body && <div className="text-xs text-muted">{t.body}</div>}
          </div>
          <button type="button" onClick={() => setItems((s) => s.filter((x) => x.id !== t.id))} className="self-start text-faint hover:text-text" aria-label="Close">
            <X className="size-4" aria-hidden />
          </button>
        </div>
      ))}
    </div>
  );
}
