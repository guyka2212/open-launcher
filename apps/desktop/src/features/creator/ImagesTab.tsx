import { useRef, useState } from "react";
import { ChevronLeft, ChevronRight, ImagePlus, Trash2, Upload } from "lucide-react";
import { useTranslation } from "react-i18next";
import { LIMITS, type MediaItem } from "@open-launcher/shared";
import { Spinner } from "../../components/ui";
import { Card, errorText } from "../../components/form";
import { RECOMMENDED, creatorApi, useGameMutation, type MediaKind } from "../../lib/creator";
import { useEditor } from "./CreatorGamePage";

export function ImagesTab() {
  const { t } = useTranslation();
  const { game } = useEditor();
  const cover = game.media.find((m) => m.type === "cover");
  const header = game.media.find((m) => m.type === "header");
  const shots = game.media.filter((m) => m.type === "screenshot");

  return (
    <div className="space-y-6">
      <div className="grid gap-6 sm:grid-cols-[220px_1fr]">
        <Card title={t("creator.images.cover")}>
          <SingleImage gameId={game.id} kind="cover" item={cover} aspect="aspect-[2/3]" />
        </Card>
        <Card title={t("creator.images.header")}>
          <SingleImage gameId={game.id} kind="header" item={header} aspect="aspect-[1920/620]" />
        </Card>
      </div>
      <Screenshots gameId={game.id} shots={shots} />
    </div>
  );
}

function Picker({ onFiles, multiple, children, className = "" }: { onFiles: (f: File[]) => void; multiple?: boolean; children: React.ReactNode; className?: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  return (
    <button
      type="button"
      onClick={() => input.current?.click()}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        const files = [...e.dataTransfer.files].filter((f) => f.type.startsWith("image/"));
        if (files.length) onFiles(multiple ? files : files.slice(0, 1));
      }}
      className={`${className} ${over ? "border-accent bg-accent/5" : ""}`}
    >
      {children}
      <input
        ref={input}
        type="file"
        hidden
        multiple={multiple}
        accept="image/png,image/jpeg,image/webp,image/gif"
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = "";
          if (files.length) onFiles(files);
        }}
      />
    </button>
  );
}

function SingleImage({ gameId, kind, item, aspect }: { gameId: string; kind: MediaKind; item?: MediaItem; aspect: string }) {
  const { t } = useTranslation();
  const upload = useGameMutation(gameId, (f: File) => creatorApi.upload(gameId, kind, f));
  return (
    <div className="space-y-2">
      <Picker
        onFiles={(f) => upload.mutate(f[0]!)}
        className={`group relative grid w-full place-items-center overflow-hidden rounded-md border-2 border-dashed border-line bg-bg transition-colors hover:border-accent ${aspect}`}
      >
        {item && <img src={item.url} alt="" className="absolute inset-0 size-full object-cover" />}
        <span className={`relative flex flex-col items-center gap-1 rounded-md px-3 py-2 text-sm ${item ? "bg-bg/80 opacity-0 group-hover:opacity-100" : "text-muted"}`}>
          {upload.isPending ? <Spinner className="size-5" /> : <Upload className="size-5" aria-hidden />}
          {item ? t("creator.images.replace") : t("creator.images.upload")}
        </span>
      </Picker>
      <p className="text-xs text-faint">{t("creator.images.recommended", { size: RECOMMENDED[kind] })}</p>
      {upload.error && <p className="text-xs text-negative">{errorText(upload.error)}</p>}
    </div>
  );
}

function Screenshots({ gameId, shots }: { gameId: string; shots: MediaItem[] }) {
  const { t } = useTranslation();
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const uploadMany = useGameMutation(gameId, async (files: File[]) => {
    const room = LIMITS.screenshotsMax - shots.length;
    const list = files.slice(0, room);
    let last = null;
    setProgress({ done: 0, total: list.length });
    try {
      for (const [i, f] of list.entries()) {
        last = await creatorApi.upload(gameId, "screenshot", f);
        setProgress({ done: i + 1, total: list.length });
      }
    } finally {
      setProgress(null);
    }
    if (!last) throw new Error(t("creator.images.full"));
    return last;
  });
  const remove = useGameMutation(gameId, (id: string) => creatorApi.deleteMedia(gameId, id));
  const reorder = useGameMutation(gameId, (ids: string[]) => creatorApi.reorder(gameId, ids));

  const move = (i: number, dir: -1 | 1) => {
    const ids = shots.map((s) => s.id);
    const j = i + dir;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j]!, ids[i]!];
    reorder.mutate(ids);
  };
  const err = errorText(uploadMany.error ?? remove.error ?? reorder.error);

  return (
    <Card
      title={t("creator.images.screenshots", { count: shots.length, max: LIMITS.screenshotsMax })}
      action={<span className="text-xs text-faint">{t("creator.images.recommended", { size: RECOMMENDED.screenshot })}</span>}
    >
      <p className="mb-4 text-sm text-muted">{t("creator.images.screenshotsHint", { min: LIMITS.screenshotsMin })}</p>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
        {shots.map((s, i) => (
          <figure key={s.id} className="group relative aspect-video overflow-hidden rounded-md bg-bg">
            <img src={s.url} alt={t("creator.images.screenshotN", { n: i + 1 })} className="size-full object-cover" />
            <figcaption className="absolute inset-x-0 bottom-0 flex items-center justify-between bg-gradient-to-t from-black/80 to-transparent p-2 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
              <span className="flex gap-1">
                <button type="button" className="rounded bg-bg/80 p-1 hover:text-accent disabled:opacity-30" disabled={i === 0 || reorder.isPending} onClick={() => move(i, -1)} aria-label={t("creator.images.moveEarlier")}><ChevronLeft className="size-4 rtl:rotate-180" aria-hidden /></button>
                <button type="button" className="rounded bg-bg/80 p-1 hover:text-accent disabled:opacity-30" disabled={i === shots.length - 1 || reorder.isPending} onClick={() => move(i, 1)} aria-label={t("creator.images.moveLater")}><ChevronRight className="size-4 rtl:rotate-180" aria-hidden /></button>
              </span>
              <button type="button" className="rounded bg-bg/80 p-1 hover:text-negative" disabled={remove.isPending} onClick={() => remove.mutate(s.id)} aria-label={t("creator.images.remove")}><Trash2 className="size-4" aria-hidden /></button>
            </figcaption>
          </figure>
        ))}
        {shots.length < LIMITS.screenshotsMax && (
          <Picker
            multiple
            onFiles={(f) => uploadMany.mutate(f)}
            className="grid aspect-video place-items-center rounded-md border-2 border-dashed border-line text-sm text-muted transition-colors hover:border-accent hover:text-text"
          >
            <span className="flex flex-col items-center gap-1">
              {progress ? <Spinner className="size-5" /> : <ImagePlus className="size-6" aria-hidden />}
              {progress ? t("creator.images.uploading", progress) : t("creator.images.add")}
            </span>
          </Picker>
        )}
      </div>
      {err && <p className="mt-3 text-sm text-negative">{err}</p>}
    </Card>
  );
}
