import { openUrl as tauriOpen } from "@tauri-apps/plugin-opener";
import { isTauri } from "./config";

/** Opens http(s)/mailto links in the system browser. Anything else is ignored. */
export async function openUrl(url: string) {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return;
  }
  if (!["https:", "http:", "mailto:"].includes(parsed.protocol)) return;
  if (isTauri()) await tauriOpen(parsed.toString());
  else window.open(parsed.toString(), "_blank", "noopener,noreferrer");
}
