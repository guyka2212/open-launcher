import type { Platform } from "@open-launcher/shared";

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = bytes / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v >= 100 ? 0 : 1)} ${units[i]}`;
}

export function formatDate(ms: number | null, locale?: string): string {
  if (ms === null) return "—";
  return new Date(ms).toLocaleDateString(locale ?? uiLocale(), { year: "numeric", month: "short", day: "numeric" });
}

export function formatDateTime(ms: number, locale?: string): string {
  return new Date(ms).toLocaleString(locale ?? uiLocale(), { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

export function formatHours(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  return `${(minutes / 60).toFixed(minutes < 600 ? 1 : 0)} hrs`;
}

export function compactNumber(n: number, locale?: string): string {
  return new Intl.NumberFormat(locale ?? uiLocale(), { notation: "compact", maximumFractionDigits: 1 }).format(n);
}

export interface CountdownParts {
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
  done: boolean;
}

export function countdownParts(targetMs: number, nowMs: number): CountdownParts {
  const diff = Math.max(0, targetMs - nowMs);
  const s = Math.floor(diff / 1000);
  return {
    days: Math.floor(s / 86_400),
    hours: Math.floor((s % 86_400) / 3600),
    minutes: Math.floor((s % 3600) / 60),
    seconds: s % 60,
    done: diff === 0,
  };
}

export const PLATFORM_LABEL: Record<Platform, string> = {
  windows: "Windows",
  macos: "macOS",
  linux: "Linux",
  android: "Android",
};

/** The OS this app runs on, used to pick the right build. */
export function currentPlatform(): Platform {
  const ua = navigator.userAgent.toLowerCase();
  if (ua.includes("android")) return "android";
  if (ua.includes("mac")) return "macos";
  if (ua.includes("linux")) return "linux";
  return "windows";
}

/** The UI language (set on <html lang>), so dates follow the app's language, not just the OS. */
function uiLocale(): string | undefined {
  return typeof document !== "undefined" && document.documentElement.lang ? document.documentElement.lang : undefined;
}
