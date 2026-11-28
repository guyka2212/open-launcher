import { Download, Library, Users } from "lucide-react";
import { useTranslation } from "react-i18next";
import { EmptyState } from "../components/ui";

const ICONS = { library: Library, community: Users, downloads: Download };

/** Tabs whose features arrive in later phases. */
export function Soon({ area }: { area: "library" | "community" | "downloads" }) {
  const { t } = useTranslation();
  const Icon = ICONS[area];
  return <EmptyState icon={<Icon className="size-12" />} title={t(`soon.${area}`)} body={t(`soon.${area}Body`)} />;
}
