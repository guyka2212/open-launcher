export const API_URL: string = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, "") ?? "http://127.0.0.1:8787";

/** True inside the Tauri webview; false in a plain browser (e.g. `pnpm dev` preview). */
export const isTauri = (): boolean => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

/** Running as the Android app (store, library and social; games install through Android). */
export const isAndroid = (): boolean => typeof navigator !== "undefined" && /android/i.test(navigator.userAgent);

/** Desktop launcher: can download, install and launch games itself. */
export const canInstallLocally = (): boolean => isTauri() && !isAndroid();
