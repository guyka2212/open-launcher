import { useEffect, useRef, useState } from "react";
import { Laptop, MonitorDown } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import type { DeviceView, Platform } from "@open-launcher/shared";
import { Button } from "./ui";
import { errorText } from "./form";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { PLATFORM_LABEL, formatDateTime } from "../lib/format";

/**
 * "Install on my PC": sends the game to one of the user's computers, which starts the download
 * the next time it checks in (about once a minute while the launcher runs).
 */
export function RemoteInstallButton({ gameId, platforms }: { gameId: string; platforms: Platform[] }) {
  const { t } = useTranslation();
  const { status } = useAuth();
  const [open, setOpen] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const devices = useQuery({
    queryKey: ["devices"],
    queryFn: () => api<DeviceView[]>("/devices"),
    enabled: status === "signed-in",
    staleTime: 60_000,
  });

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [open]);

  let thisDevice: string | null = null;
  try {
    thisDevice = localStorage.getItem("ol.deviceId");
  } catch {
    /* ignore */
  }
  const pcs = (devices.data ?? []).filter((d) => d.platform !== "android" && d.id !== thisDevice);
  if (status !== "signed-in" || pcs.length === 0) return null;

  const send = async (d: DeviceView) => {
    setMsg(null);
    try {
      await api("/remote-installs", { method: "POST", body: { deviceId: d.id, gameId } });
      setMsg(d.online ? t("remote.sent", { name: d.name }) : t("remote.queued", { name: d.name }));
    } catch (e) {
      setMsg(errorText(e));
    }
    setOpen(false);
  };

  return (
    <div ref={ref} className="relative">
      <Button variant="secondary" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <MonitorDown className="size-4" aria-hidden /> {t("remote.button")}
      </Button>
      {open && (
        <div role="menu" className="absolute end-0 top-full z-40 mt-1 w-72 overflow-hidden rounded-md border border-line bg-surface-2 py-1 shadow-xl">
          {pcs.map((d) => {
            const ok = platforms.includes(d.platform);
            return (
              <button
                key={d.id}
                type="button"
                role="menuitem"
                disabled={!ok}
                onClick={() => void send(d)}
                className="flex w-full items-center gap-3 px-3 py-2 text-start text-sm hover:bg-surface-3 disabled:opacity-40"
              >
                <Laptop className="size-4 shrink-0" aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{d.name}</span>
                  <span className="block text-xs text-faint">
                    {PLATFORM_LABEL[d.platform]} · {ok ? (d.online ? t("remote.online") : d.lastSeenAt ? t("remote.lastSeen", { date: formatDateTime(d.lastSeenAt) }) : "") : t("remote.noBuild")}
                  </span>
                </span>
                <span className={`size-2 rounded-full ${d.online ? "bg-positive" : "bg-faint"}`} aria-hidden />
              </button>
            );
          })}
        </div>
      )}
      {msg && <p className="mt-1 max-w-72 text-xs text-muted">{msg}</p>}
    </div>
  );
}
