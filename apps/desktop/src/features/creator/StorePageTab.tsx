import { useMemo, useState } from "react";
import { Eye, Pencil, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { AGE_RATINGS, GENRES, LIMITS, PRESET_TAGS, type CreatorGame, type GameUpdateInput, type SysReq } from "@open-launcher/shared";
import { Button } from "../../components/ui";
import { Card, Field, Select, TextArea, TextInput, errorText } from "../../components/form";
import { Markdown } from "../../components/Markdown";
import { creatorApi, useGameMutation } from "../../lib/creator";
import { useEditor } from "./CreatorGamePage";

const REQ_KEYS = ["os", "cpu", "ram", "gpu", "storage"] as const;
const emptyReq = (): SysReq => ({
  min: { os: "", cpu: "", ram: "", gpu: "", storage: "" },
  rec: { os: "", cpu: "", ram: "", gpu: "", storage: "" },
});

interface FormState {
  title: string;
  shortDescription: string;
  descriptionMd: string;
  genre: string;
  ageRating: (typeof AGE_RATINGS)[number];
  tags: string[];
  languages: string;
  releaseAt: string;
  trailerUrl: string;
  websiteUrl: string;
  discordUrl: string;
  sourceUrl: string;
  sysReq: SysReq;
  cloudSavePath: string;
}

/** <input type="datetime-local"> wants local time without a zone. */
function toLocalInput(ms: number | null): string {
  if (!ms) return "";
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function fromGame(g: CreatorGame): FormState {
  return {
    title: g.title,
    shortDescription: g.shortDescription,
    descriptionMd: g.descriptionMd,
    genre: g.genre ?? "",
    ageRating: g.ageRating,
    tags: g.tags,
    languages: g.languages.join(", "),
    releaseAt: toLocalInput(g.releaseAt),
    trailerUrl: g.trailerYoutubeId ? `https://www.youtube.com/watch?v=${g.trailerYoutubeId}` : "",
    websiteUrl: g.websiteUrl ?? "",
    discordUrl: g.discordUrl ?? "",
    sourceUrl: g.sourceUrl ?? "",
    sysReq: g.sysReq ?? emptyReq(),
    cloudSavePath: g.cloudSavePath ?? "",
  };
}

function toPatch(f: FormState): GameUpdateInput {
  const url = (s: string) => (s.trim() ? s.trim() : null);
  const hasReq = REQ_KEYS.some((k) => f.sysReq.min[k].trim() || f.sysReq.rec[k].trim());
  return {
    title: f.title,
    shortDescription: f.shortDescription,
    descriptionMd: f.descriptionMd,
    genre: (f.genre || null) as GameUpdateInput["genre"],
    ageRating: f.ageRating,
    tags: f.tags,
    languages: f.languages.split(",").map((s) => s.trim()).filter(Boolean),
    releaseAt: f.releaseAt ? new Date(f.releaseAt) : null,
    trailerUrl: url(f.trailerUrl),
    websiteUrl: url(f.websiteUrl),
    discordUrl: url(f.discordUrl),
    sourceUrl: url(f.sourceUrl),
    sysReq: hasReq ? f.sysReq : null,
    cloudSavePath: f.cloudSavePath.trim() || null,
  };
}

export function StorePageTab() {
  const { game } = useEditor();
  const save = useGameMutation(game.id, (patch: GameUpdateInput) => creatorApi.update(game.id, patch));
  // Re-mount the form when the server copy changes (e.g. after save) so it starts clean.
  return <StorePageForm key={game.updatedAt} game={game} save={save} />;
}

type SaveMutation = ReturnType<typeof useGameMutation<GameUpdateInput>>;

function StorePageForm({ game, save }: { game: CreatorGame; save: SaveMutation }) {
  const { t } = useTranslation();
  const initial = useMemo(() => fromGame(game), [game]);
  const [f, setF] = useState<FormState>(initial);
  const [preview, setPreview] = useState(false);
  const [customTag, setCustomTag] = useState("");
  const dirty = JSON.stringify(f) !== JSON.stringify(initial);
  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setF((s) => ({ ...s, [k]: v }));

  const presetSet = new Set<string>(PRESET_TAGS);
  const customCount = f.tags.filter((tg) => !presetSet.has(tg)).length;
  const toggleTag = (name: string) =>
    set("tags", f.tags.includes(name) ? f.tags.filter((x) => x !== name) : [...f.tags, name].slice(0, LIMITS.tagsMax));
  const addCustom = () => {
    const name = customTag.trim().slice(0, LIMITS.tagNameMax);
    if (!name || f.tags.some((x) => x.toLowerCase() === name.toLowerCase())) return setCustomTag("");
    const preset = PRESET_TAGS.find((p) => p.toLowerCase() === name.toLowerCase());
    if (!preset && customCount >= LIMITS.customTagsMax) return;
    set("tags", [...f.tags, preset ?? name].slice(0, LIMITS.tagsMax));
    setCustomTag("");
  };

  return (
    <form
      className="space-y-6"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate(toPatch(f));
      }}
    >
      <Card title={t("creator.sections.basics")}>
        <div className="space-y-4">
          <Field label={t("creator.fields.title")} counter={[f.title.length, LIMITS.titleMax]}>
            {(id) => <TextInput id={id} required maxLength={LIMITS.titleMax} value={f.title} onChange={(e) => set("title", e.target.value)} />}
          </Field>
          <Field label={t("creator.fields.short")} hint={t("creator.hints.short")} counter={[f.shortDescription.length, LIMITS.shortDescriptionMax]}>
            {(id) => <TextArea id={id} rows={3} maxLength={LIMITS.shortDescriptionMax} value={f.shortDescription} onChange={(e) => set("shortDescription", e.target.value)} />}
          </Field>
          <Field label={t("creator.fields.description")} hint={t("creator.hints.markdown")}>
            {(id) => (
              <div className="space-y-2">
                <div className="flex gap-1">
                  <button type="button" onClick={() => setPreview(false)} className={`flex items-center gap-1 rounded px-2 py-1 text-xs ${!preview ? "bg-surface-3" : "text-muted"}`}><Pencil className="size-3" aria-hidden />{t("creator.write")}</button>
                  <button type="button" onClick={() => setPreview(true)} className={`flex items-center gap-1 rounded px-2 py-1 text-xs ${preview ? "bg-surface-3" : "text-muted"}`}><Eye className="size-3" aria-hidden />{t("creator.preview")}</button>
                </div>
                {preview ? (
                  <div className="min-h-48 rounded-md border border-line bg-bg p-4">{f.descriptionMd.trim() ? <Markdown>{f.descriptionMd}</Markdown> : <p className="text-faint">{t("creator.nothingYet")}</p>}</div>
                ) : (
                  <TextArea id={id} rows={12} className="font-mono" maxLength={LIMITS.descriptionMax} value={f.descriptionMd} onChange={(e) => set("descriptionMd", e.target.value)} />
                )}
              </div>
            )}
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t("creator.fields.genre")}>
              {(id) => (
                <Select id={id} value={f.genre} onChange={(e) => set("genre", e.target.value)}>
                  <option value="">—</option>
                  {GENRES.map((g) => <option key={g} value={g}>{g}</option>)}
                </Select>
              )}
            </Field>
            <Field label={t("creator.fields.ageRating")}>
              {(id) => (
                <Select id={id} value={f.ageRating} onChange={(e) => set("ageRating", e.target.value as FormState["ageRating"])}>
                  {AGE_RATINGS.map((a) => <option key={a} value={a}>{t(`creator.age.${a}`)}</option>)}
                </Select>
              )}
            </Field>
            <Field label={t("creator.fields.releaseAt")} hint={t("creator.hints.releaseAt")}>
              {(id) => <TextInput id={id} type="datetime-local" value={f.releaseAt} onChange={(e) => set("releaseAt", e.target.value)} />}
            </Field>
            <Field label={t("creator.fields.languages")} hint={t("creator.hints.languages")}>
              {(id) => <TextInput id={id} value={f.languages} onChange={(e) => set("languages", e.target.value)} placeholder="English, Hebrew" />}
            </Field>
          </div>
        </div>
      </Card>

      <Card title={t("creator.sections.tags")}>
        <p className="mb-3 text-sm text-muted">{t("creator.hints.tags", { max: LIMITS.tagsMax, custom: LIMITS.customTagsMax })}</p>
        <div className="flex flex-wrap gap-2">
          {PRESET_TAGS.map((name) => {
            const on = f.tags.includes(name);
            return (
              <button key={name} type="button" aria-pressed={on} onClick={() => toggleTag(name)} className={`rounded-full border px-3 py-1 text-sm transition-colors ${on ? "border-accent bg-accent/15 text-accent" : "border-line text-muted hover:text-text"}`}>
                {name}
              </button>
            );
          })}
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          {f.tags.filter((tg) => !presetSet.has(tg)).map((name) => (
            <span key={name} className="flex items-center gap-1 rounded-full border border-accent bg-accent/15 px-3 py-1 text-sm text-accent">
              {name}
              <button type="button" onClick={() => toggleTag(name)} aria-label={t("creator.removeTag", { name })}><X className="size-3" aria-hidden /></button>
            </span>
          ))}
          <TextInput
            className="w-48"
            value={customTag}
            maxLength={LIMITS.tagNameMax}
            placeholder={customCount >= LIMITS.customTagsMax ? t("creator.customTagLimit") : t("creator.customTag")}
            disabled={customCount >= LIMITS.customTagsMax}
            onChange={(e) => setCustomTag(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                addCustom();
              }
            }}
          />
          <span className="text-xs text-faint">{f.tags.length}/{LIMITS.tagsMax}</span>
        </div>
      </Card>

      <Card title={t("creator.sections.links")}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t("creator.fields.trailer")} hint={t("creator.hints.trailer")}>
            {(id) => <TextInput id={id} value={f.trailerUrl} onChange={(e) => set("trailerUrl", e.target.value)} placeholder="https://www.youtube.com/watch?v=…" />}
          </Field>
          <Field label={t("creator.fields.website")}>
            {(id) => <TextInput id={id} type="url" value={f.websiteUrl} onChange={(e) => set("websiteUrl", e.target.value)} placeholder="https://" />}
          </Field>
          <Field label={t("creator.fields.discord")}>
            {(id) => <TextInput id={id} type="url" value={f.discordUrl} onChange={(e) => set("discordUrl", e.target.value)} placeholder="https://discord.gg/…" />}
          </Field>
          <Field label={t("creator.fields.source")}>
            {(id) => <TextInput id={id} type="url" value={f.sourceUrl} onChange={(e) => set("sourceUrl", e.target.value)} placeholder="https://github.com/…" />}
          </Field>
        </div>
      </Card>

      <Card title={t("cloudSaves.title")}>
        <Field label={t("cloudSaves.folder")} hint={t("cloudSaves.folderHint")}>
          {(id) => <TextInput id={id} className="font-mono" value={f.cloudSavePath} onChange={(e) => set("cloudSavePath", e.target.value)} placeholder="{documents}/My Games/Starfall/saves" maxLength={300} />}
        </Field>
      </Card>

      <Card title={t("creator.sections.sysReq")}>
        <div className="grid gap-6 sm:grid-cols-2">
          {(["min", "rec"] as const).map((level) => (
            <div key={level} className="space-y-3">
              <h3 className="text-sm font-semibold text-muted">{t(level === "min" ? "game.minimum" : "game.recommended")}</h3>
              {REQ_KEYS.map((k) => (
                <Field key={k} label={t(`creator.req.${k}`)}>
                  {(id) => (
                    <TextInput
                      id={id}
                      maxLength={k === "ram" || k === "storage" ? 50 : 100}
                      value={f.sysReq[level][k]}
                      onChange={(e) => set("sysReq", { ...f.sysReq, [level]: { ...f.sysReq[level], [k]: e.target.value } })}
                    />
                  )}
                </Field>
              ))}
            </div>
          ))}
        </div>
      </Card>

      <div className="sticky bottom-0 -mx-1 flex items-center justify-end gap-3 border-t border-line bg-bg/95 px-1 py-3 backdrop-blur">
        {save.error && <p className="me-auto text-sm text-negative">{errorText(save.error)}</p>}
        {save.isSuccess && !dirty && <p className="me-auto text-sm text-accent">{t("creator.saved")}</p>}
        <Button type="button" variant="ghost" disabled={!dirty || save.isPending} onClick={() => setF(initial)}>{t("creator.discard")}</Button>
        <Button type="submit" variant="primary" disabled={!dirty} loading={save.isPending}>{t("creator.save")}</Button>
      </div>
    </form>
  );
}
