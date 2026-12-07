import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Download, Layers } from "lucide-react";
import { ProjectSkillsWorkspace } from "../components/ProjectSkillsWorkspace";

export function SkillsCatalog() {
  const { t } = useTranslation();
  const navigate = useNavigate();

  return (
    <div className="space-y-4 pb-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[17px] font-semibold tracking-tight text-primary">
            {t("skillsDual.catalogTitle")}
          </h1>
          <p className="mt-1 text-[13px] text-muted">{t("skillsDual.catalogSubtitle")}</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => navigate("/presets")}
            className="inline-flex items-center gap-1.5 rounded-lg border border-border-subtle bg-surface px-3 py-1.5 text-[13px] font-medium text-secondary transition-colors hover:border-accent-border hover:bg-surface-hover hover:text-primary"
          >
            <Layers className="h-4 w-4 text-brand-purple" />
            {t("nav.presets")}
          </button>
          <button
            type="button"
            onClick={() => navigate("/install")}
            className="inline-flex items-center gap-1.5 rounded-lg border border-accent-cta bg-accent-cta px-3 py-1.5 text-[13px] font-medium text-white shadow-sm transition-colors hover:border-accent-cta-hover hover:bg-accent-cta-hover"
          >
            <Download className="h-4 w-4" />
            {t("nav.install")}
          </button>
        </div>
      </div>

      <ProjectSkillsWorkspace />
    </div>
  );
}
