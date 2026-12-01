import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  CreatorGame,
  CreatorGameSummary,
  CreatorStats,
  GameUpdateInput,
  InspectResult,
  NewsView,
  Page,
  VersionCreateInput,
} from "@open-launcher/shared";
import { UPLOAD_MAX_BYTES } from "@open-launcher/shared";
import { api, apiUpload } from "./api";

export type MediaKind = "cover" | "header" | "screenshot";

export const useMyGames = (enabled = true) =>
  useQuery({ queryKey: ["creator", "games"], queryFn: () => api<CreatorGameSummary[]>("/creator/games"), enabled });

export const useCreatorGame = (id: string) =>
  useQuery({ queryKey: ["creator", "game", id], queryFn: () => api<CreatorGame>(`/creator/games/${id}`) });

export const useCreatorStats = (id: string, days: number) =>
  useQuery({ queryKey: ["creator", "stats", id, days], queryFn: () => api<CreatorStats>(`/creator/games/${id}/stats`, { query: { days } }) });

export const useCreatorNews = (id: string) =>
  useQuery({ queryKey: ["game", id, "news", "all"], queryFn: () => api<Page<NewsView>>(`/games/${id}/news`, { query: { limit: 50 } }), retry: false });

/** Every mutation returns the fresh CreatorGame; store it so the editor updates without a refetch. */
export function useGameMutation<V>(id: string, fn: (v: V) => Promise<CreatorGame>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (g) => {
      qc.setQueryData(["creator", "game", id], g);
      void qc.invalidateQueries({ queryKey: ["creator", "games"] });
      void qc.invalidateQueries({ queryKey: ["store"] });
      void qc.invalidateQueries({ queryKey: ["game", g.slug] });
    },
  });
}

export const creatorApi = {
  create: (title: string) => api<CreatorGame>("/creator/games", { method: "POST", body: { title } }),
  update: (id: string, body: GameUpdateInput) => api<CreatorGame>(`/creator/games/${id}`, { method: "PATCH", body }),
  remove: (id: string) => api<{ ok: true }>(`/creator/games/${id}`, { method: "DELETE" }),
  status: (id: string, action: "publish" | "unlist" | "unpublish") =>
    api<CreatorGame>(`/creator/games/${id}/${action}`, { method: "POST" }),
  inspect: (url: string) => api<InspectResult>("/creator/github/inspect", { method: "POST", body: { url } }),
  addVersion: (id: string, body: VersionCreateInput) =>
    api<CreatorGame>(`/creator/games/${id}/versions`, { method: "POST", body }),
  patchVersion: (id: string, vid: string, body: { patchNotesMd?: string }) =>
    api<CreatorGame>(`/creator/games/${id}/versions/${vid}`, { method: "PATCH", body }),
  deleteVersion: (id: string, vid: string) => api<CreatorGame>(`/creator/games/${id}/versions/${vid}`, { method: "DELETE" }),
  upload: async (id: string, kind: MediaKind, file: File) => {
    const img = await prepareImage(file, kind);
    const form = new FormData();
    form.set("type", kind);
    form.set("file", img.blob, `${kind}.${img.blob.type.split("/")[1] ?? "img"}`);
    form.set("width", String(img.width));
    form.set("height", String(img.height));
    return apiUpload<CreatorGame>(`/creator/games/${id}/media`, form);
  },
  deleteMedia: (id: string, mediaId: string) => api<CreatorGame>(`/creator/games/${id}/media/${mediaId}`, { method: "DELETE" }),
  reorder: (id: string, ids: string[]) => api<CreatorGame>(`/creator/games/${id}/media/order`, { method: "PATCH", body: { ids } }),
  addNews: (id: string, body: { title: string; bodyMd: string }) =>
    api<{ id: string }>(`/creator/games/${id}/news`, { method: "POST", body }),
  deleteNews: (id: string, postId: string) => api<{ ok: true }>(`/creator/games/${id}/news/${postId}`, { method: "DELETE" }),
};

// ---------- images ----------

/** Largest size we keep for each kind; bigger images are scaled down (never up). */
const MAX_SIZE: Record<MediaKind, [number, number]> = {
  cover: [600, 900],
  header: [1920, 620],
  screenshot: [1920, 1080],
};

/** Image sizes the store shows, used for upload hints. */
export const RECOMMENDED: Record<MediaKind, string> = {
  cover: "600 × 900",
  header: "1920 × 620",
  screenshot: "1920 × 1080",
};

/**
 * Scales an image down to the size the store uses and re-encodes it as WebP,
 * so uploads stay small. Animated GIFs that already fit are sent unchanged.
 */
export async function prepareImage(file: File, kind: MediaKind): Promise<{ blob: Blob; width: number; height: number }> {
  if (!file.type.startsWith("image/")) throw new Error("Choose an image file (PNG, JPEG, WebP or GIF)");
  const bmp = await createImageBitmap(file).catch(() => {
    throw new Error("That image could not be read");
  });
  const [maxW, maxH] = MAX_SIZE[kind];
  const scale = Math.min(1, maxW / bmp.width, maxH / bmp.height);
  if (file.type === "image/gif" && scale === 1 && file.size <= UPLOAD_MAX_BYTES) {
    const r = { blob: file as Blob, width: bmp.width, height: bmp.height };
    bmp.close();
    return r;
  }
  const width = Math.max(1, Math.round(bmp.width * scale));
  const height = Math.max(1, Math.round(bmp.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Image processing is not available");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bmp, 0, 0, width, height);
  bmp.close();
  for (const quality of [0.88, 0.75, 0.6]) {
    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/webp", quality));
    if (blob && blob.size <= UPLOAD_MAX_BYTES) return { blob, width, height };
  }
  throw new Error("That image is too large even after compression");
}
