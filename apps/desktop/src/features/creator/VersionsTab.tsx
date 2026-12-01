import { useState } from "react";
import { BookOpen, ExternalLink, Plus, Search, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { PLATFORMS, type InspectResult, type Platform } from "@open-launcher/shared";
import { Button } from "../../components/ui";
import { Card, Field, Select, TextArea, TextInput, errorText } from "../../components/form";
import { Markdown } from "../../components/Markdown";
import { creatorApi, useGameMutation } from "../../lib/creator";
import { PLATFORM_LABEL, formatBytes, formatDate } from "../../lib/format";
import { openUrl } from "../../lib/open";
import { PUBLISHING_GUIDE } from "./CreatorHome";
import { useEditor } from "./CreatorGamePage";

const needsLaunchFile = (archiveType: string) => archiveType === "zip" || archiveType === "tar.gz";

const PREFERENCE: Record<Platform, string[]> = {
  windows: ["zip", "exe", "msi"],
  linux: ["appimage", "tar.gz", "zip", "raw"],
  macos: ["zip", "tar.gz", "dmg"],
  android: ["apk"],
};
const rank = (os: Platform, archiveType: string) => {
  const i = PREFERENCE[os].indexOf(archiveType);
  return i === -1 ? 99 : i;
};

export function VersionsTab() {
  const { t } = useTranslation();
  const { game } = useEditor();
  const [adding, setAdding] = useState(game.versions.length === 0);
  const remove = useGameMutation(game.id, (vid: string) => creatorApi.deleteVersion(game.id, vid));

  return (
    <div className="space-y-6">
      {adding ? (
        <AddVersion onDone={() => setAdding(false)} canCancel={game.versions.length > 0} />
      ) : (
        <Button variant="primary" onClick={() => setAdding(true)}>
          <Plus className="size-4" aria-hidden /> {t("creator.versions.add")}
        </Button>
      )}

      {remove.error && <p className="text-sm text-negative">{errorText(remove.error)}</p>}
      {game.versions.map((v) => (
        <Card
          key={v.id}
          title={
            <span className="flex items-center gap-2">
              v{v.version}
              {v.isCurrent && <span className="rounded-sm bg-accent/15 px-2 py-0.5 text-xs font-semibold text-accent">{t("creator.versions.current")}</span>}
            </span>
          }
          action={
            <div className="flex items-center gap-3 text-sm text-faint">
              <span>{formatDate(v.createdAt)}</span>
              <button type="button" onClick={() => void openUrl(v.githubUrl)} className="hover:text-accent" aria-label={t("creator.versions.openGithub")}><ExternalLink className="size-4" aria-hidden /></button>
              <button type="button" onClick={() => remove.mutate(v.id)} disabled={remove.isPending} className="hover:text-negative" aria-label={t("creator.versions.delete")}><Trash2 className="size-4" aria-hidden /></button>
            </div>
          }
        >
          <table className="w-full text-sm">
            <tbody>
              {v.assets.map((a) => (
                <tr key={a.os} className="border-t border-line first:border-0">
                  <td className="py-2 pe-3 font-medium">{PLATFORM_LABEL[a.os]}</td>
                  <td className="py-2 pe-3 text-muted">{a.fileName}</td>
                  <td className="py-2 pe-3 text-faint">{formatBytes(a.sizeBytes)}</td>
                  <td className="py-2 text-faint">{a.launchExecutable ? t("creator.versions.launches", { file: a.launchExecutable }) : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {v.patchNotesMd.trim() && <div className="mt-3 border-t border-line pt-3 text-sm"><Markdown>{v.patchNotesMd}</Markdown></div>}
        </Card>
      ))}
    </div>
  );
}

interface Row {
  fileName: string;
  sizeBytes: number;
  archiveType: string;
  os: Platform | "";
  launch: string;
}

function AddVersion({ onDone, canCancel }: { onDone: () => void; canCancel: boolean }) {
  const { t } = useTranslation();
  const { game } = useEditor();
  const [url, setUrl] = useState("");
  const [release, setRelease] = useState<InspectResult | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [notes, setNotes] = useState("");
  const [inspecting, setInspecting] = useState(false);
  const [inspectError, setInspectError] = useState<string | null>(null);
  const save = useGameMutation(game.id, () =>
    creatorApi.addVersion(game.id, {
      url,
      patchNotesMd: notes,
      assets: rows
        .filter((r) => r.os)
        .map((r) => ({ fileName: r.fileName, os: r.os as Platform, launchExecutable: needsLaunchFile(r.archiveType) ? r.launch.trim() || null : null })),
    }),
  );

  const inspect = async (e: React.FormEvent) => {
    e.preventDefault();
    setInspecting(true);
    setInspectError(null);
    setRelease(null);
    try {
      const r = await creatorApi.inspect(url.trim());
      // Pre-select the most portable file for each OS (players install without admin rights).
      const best = new Map<Platform, InspectResult["assets"][number]>();
      for (const a of r.assets) {
        if (!a.guessOs) continue;
        const cur = best.get(a.guessOs);
        if (!cur || rank(a.guessOs, a.archiveType) < rank(a.guessOs, cur.archiveType)) best.set(a.guessOs, a);
      }
      setRows(
        r.assets.map((a) => {
          const os = a.guessOs && best.get(a.guessOs) === a ? a.guessOs : "";
          return { fileName: a.fileName, sizeBytes: a.sizeBytes, archiveType: a.archiveType, os, launch: "" };
        }),
      );
      setNotes(r.body.slice(0, 20_000));
      setRelease(r);
    } catch (err) {
      setInspectError(errorText(err));
    } finally {
      setInspecting(false);
    }
  };

  const chosen = rows.filter((r) => r.os);
  const dupes = new Set(chosen.map((r) => r.os)).size !== chosen.length;
  const missingLaunch = chosen.some((r) => needsLaunchFile(r.archiveType) && !r.launch.trim());
  const setRow = (i: number, patch: Partial<Row>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  return (
    <Card
      title={t("creator.versions.addTitle")}
      action={
        <button type="button" onClick={() => void openUrl(PUBLISHING_GUIDE)} className="flex items-center gap-1 text-sm text-muted hover:text-accent">
          <BookOpen className="size-4" aria-hidden /> {t("creator.guide")}
        </button>
      }
    >
      <form onSubmit={(e) => void inspect(e)} className="flex items-end gap-2">
        <div className="flex-1">
          <Field label={t("creator.versions.url")} hint={t("creator.versions.urlHint")} error={inspectError}>
            {(id) => <TextInput id={id} value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://github.com/you/your-game/releases/tag/v1.0.0" />}
          </Field>
        </div>
        <div className="pb-6">
          <Button type="submit" loading={inspecting} disabled={!url.trim()}>
            <Search className="size-4" aria-hidden /> {t("creator.versions.read")}
          </Button>
        </div>
      </form>

      {release && (
        <div className="mt-2 space-y-5">
          <p className="text-sm text-muted">
            {t("creator.versions.found", { name: release.name, count: release.assets.length })}
            {release.prerelease && <span className="ms-2 text-mixed">{t("creator.versions.prerelease")}</span>}
          </p>
          {release.assets.length === 0 ? (
            <p className="text-sm text-negative">{t("creator.versions.noFiles")}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-start text-xs text-faint">
                  <tr>
                    <th className="pb-2 text-start font-medium">{t("creator.versions.file")}</th>
                    <th className="pb-2 text-start font-medium">{t("creator.versions.platform")}</th>
                    <th className="pb-2 text-start font-medium">{t("creator.versions.launchFile")}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r, i) => (
                    <tr key={r.fileName} className="border-t border-line align-top">
                      <td className="py-2 pe-3">
                        <div className="font-medium">{r.fileName}</div>
                        <div className="text-xs text-faint">{formatBytes(r.sizeBytes)}</div>
                      </td>
                      <td className="w-40 py-2 pe-3">
                        <Select value={r.os} onChange={(e) => setRow(i, { os: e.target.value as Row["os"] })} aria-label={t("creator.versions.platformFor", { file: r.fileName })}>
                          <option value="">{t("creator.versions.skip")}</option>
                          {PLATFORMS.map((p) => <option key={p} value={p}>{PLATFORM_LABEL[p]}</option>)}
                        </Select>
                      </td>
                      <td className="w-56 py-2">
                        {r.os && needsLaunchFile(r.archiveType) ? (
                          <TextInput value={r.launch} onChange={(e) => setRow(i, { launch: e.target.value })} placeholder={r.os === "windows" ? "MyGame.exe" : r.os === "macos" ? "MyGame.app" : "bin/mygame"} aria-label={t("creator.versions.launchFor", { file: r.fileName })} />
                        ) : (
                          <span className="text-xs text-faint">{r.os ? t("creator.versions.noLaunchNeeded") : ""}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <Field label={t("creator.versions.notes")} hint={t("creator.hints.markdown")}>
            {(id) => <TextArea id={id} rows={6} value={notes} onChange={(e) => setNotes(e.target.value)} />}
          </Field>
          {dupes && <p className="text-sm text-negative">{t("creator.versions.onePerOs")}</p>}
          {missingLaunch && <p className="text-sm text-mixed">{t("creator.versions.needLaunch")}</p>}
          {save.error && <p className="text-sm text-negative">{errorText(save.error)}</p>}
          <div className="flex justify-end gap-2">
            {canCancel && <Button variant="ghost" onClick={onDone}>{t("common.cancel")}</Button>}
            <Button
              variant="primary"
              disabled={chosen.length === 0 || dupes || missingLaunch}
              loading={save.isPending}
              onClick={() => save.mutate(undefined, { onSuccess: onDone })}
            >
              {t("creator.versions.save")}
            </Button>
          </div>
        </div>
      )}
      {!release && canCancel && (
        <div className="mt-2 flex justify-end">
          <Button variant="ghost" onClick={onDone}>{t("common.cancel")}</Button>
        </div>
      )}
    </Card>
  );
}
