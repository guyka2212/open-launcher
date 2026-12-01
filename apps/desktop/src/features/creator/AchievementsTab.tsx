import { useState } from "react";
import { BookOpen, Plus, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "../../components/ui";
import { Card, TextInput, errorText } from "../../components/form";
import { api } from "../../lib/api";
import { openUrl } from "../../lib/open";
import { useEditor } from "./CreatorGamePage";

export const SDK_GUIDE = "https://github.com/guyka2212/open-launcher/blob/main/docs/achievements-sdk.md";

interface Row {
  apiName: string;
  name: string;
  description: string;
  hidden: boolean;
}

export function AchievementsTab() {
  const { t } = useTranslation();
  const { game } = useEditor();
  const qc = useQueryClient();
  const [rows, setRows] = useState<Row[]>(game.achievements.map(({ apiName, name, description, hidden }) => ({ apiName, name, description, hidden })));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const set = (i: number, patch: Partial<Row>) => setRows((r) => r.map((x, j) => (j === i ? { ...x, ...patch } : x)));

  const save = async () => {
    setBusy(true);
    setMsg(null);
    try {
      await api(`/creator/games/${game.id}/achievements`, { method: "PUT", body: { achievements: rows } });
      await qc.invalidateQueries({ queryKey: ["creator", "game", game.id] });
      setMsg({ ok: true, text: t("creator.saved") });
    } catch (e) {
      setMsg({ ok: false, text: errorText(e) ?? "" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card
      title={t("achievements.title")}
      action={
        <button type="button" onClick={() => void openUrl(SDK_GUIDE)} className="flex items-center gap-1 text-sm text-muted hover:text-accent">
          <BookOpen className="size-4" aria-hidden /> {t("achievements.sdkGuide")}
        </button>
      }
    >
      <p className="mb-4 text-sm text-muted">{t("achievements.creatorHint")}</p>
      <div className="space-y-3">
        {rows.map((r, i) => {
          const unlocks = game.achievements.find((a) => a.apiName === r.apiName)?.unlockCount;
          return (
            <div key={i} className="grid gap-2 rounded-md border border-line p-3 sm:grid-cols-[160px_1fr_auto]">
              <TextInput value={r.apiName} onChange={(e) => set(i, { apiName: e.target.value.replace(/[^A-Za-z0-9_.-]/g, "") })} placeholder="first_win" aria-label={t("achievements.apiName")} className="font-mono" maxLength={64} />
              <div className="space-y-2">
                <TextInput value={r.name} onChange={(e) => set(i, { name: e.target.value })} placeholder={t("achievements.namePlaceholder")} aria-label={t("achievements.name")} maxLength={80} />
                <TextInput value={r.description} onChange={(e) => set(i, { description: e.target.value })} placeholder={t("achievements.descriptionPlaceholder")} aria-label={t("achievements.description")} maxLength={300} />
                <label className="flex items-center gap-2 text-xs text-muted">
                  <input type="checkbox" checked={r.hidden} onChange={(e) => set(i, { hidden: e.target.checked })} /> {t("achievements.hiddenLabel")}
                  {unlocks !== undefined && <span className="ms-auto text-faint">{t("achievements.unlocks", { count: unlocks })}</span>}
                </label>
              </div>
              <button type="button" onClick={() => setRows((x) => x.filter((_, j) => j !== i))} className="self-start p-2 text-faint hover:text-negative" aria-label={t("achievements.remove")}>
                <Trash2 className="size-4" aria-hidden />
              </button>
            </div>
          );
        })}
      </div>
      <div className="mt-4 flex items-center gap-3">
        <Button variant="ghost" onClick={() => setRows((r) => [...r, { apiName: "", name: "", description: "", hidden: false }])} disabled={rows.length >= 200}>
          <Plus className="size-4" aria-hidden /> {t("achievements.add")}
        </Button>
        {msg && <span className={`text-sm ${msg.ok ? "text-accent" : "text-negative"}`}>{msg.text}</span>}
        <Button variant="primary" className="ms-auto" loading={busy} disabled={rows.some((r) => !r.apiName || !r.name)} onClick={() => void save()}>
          {t("creator.save")}
        </Button>
      </div>
    </Card>
  );
}
