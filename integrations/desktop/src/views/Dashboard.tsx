import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  Search,
  FolderPlus,
  FolderOpen,
  GitBranch,
  BookOpen,
  Sparkles,
  AlertTriangle,
  ArrowUpRight,
  Clock,
  X,
  FolderSearch,
  Layers,
  LayoutGrid,
  Loader2,
} from "lucide-react";
import { toast } from "sonner";
import { useApp } from "../context/AppContext";
import { AddProjectDialog } from "../components/AddProjectDialog";
import { useRevealProjectFolder } from "../hooks/useRevealProjectFolder";
import * as api from "../lib/tauri";
import type { CrossProjectKnowledgeHit } from "../lib/tauri";
import { cn } from "../utils";

export function Dashboard() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const {
    projects,
    scanRoots,
    removeScanRoot,
    refreshProjects,
    lastReadByProject,
    skillGroups,
    loading,
  } = useApp();
  const { reveal: revealFolder } = useRevealProjectFolder();

  const [showAddDialog, setShowAddDialog] = useState(false);
  const [addDialogTab, setAddDialogTab] = useState<"manual" | "scan">("manual");
  const [addDialogScanRoot, setAddDialogScanRoot] = useState("");
  const [knowledgeQuery, setKnowledgeQuery] = useState("");
  const [knowledgeHits, setKnowledgeHits] = useState<CrossProjectKnowledgeHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [filterMode, setFilterMode] = useState<"all" | "attention">("all");

  useEffect(() => {
    const trimmed = knowledgeQuery.trim();
    if (trimmed.length < 2) {
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      setSearching(true);
      api
        .searchRegisteredProjectsKnowledge(trimmed, 18)
        .then((hits) => {
          if (!cancelled) setKnowledgeHits(hits);
        })
        .catch(() => {
          if (!cancelled) setKnowledgeHits([]);
        })
        .finally(() => {
          if (!cancelled) setSearching(false);
        });
    }, 200);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [knowledgeQuery]);

  const stats = useMemo(() => {
    let totalDocs = 0;
    let totalManagedSkills = 0;
    let totalUnmanagedSkills = 0;
    let attentionProjects = 0;
    for (const p of projects) {
      totalDocs += p.knowledge_count ?? 0;
      totalManagedSkills += p.managed_skill_count ?? 0;
      totalUnmanagedSkills += p.unmanaged_skill_count ?? 0;
      if (p.missing_modus || (p.drifted_skill_count ?? 0) > 0 || (p.unmanaged_skill_count ?? 0) > 0) {
        attentionProjects += 1;
      }
    }
    return {
      totalProjects: projects.length,
      totalDocs,
      totalManagedSkills,
      totalUnmanagedSkills,
      attentionProjects,
      totalGroups: skillGroups.length,
    };
  }, [projects, skillGroups.length]);

  const filteredProjects = useMemo(() => {
    if (filterMode === "all") return projects;
    return projects.filter(
      (p) =>
        p.missing_modus ||
        (p.drifted_skill_count ?? 0) > 0 ||
        (p.unmanaged_skill_count ?? 0) > 0
    );
  }, [projects, filterMode]);

  const openScanDialog = (root = "") => {
    setAddDialogTab("scan");
    setAddDialogScanRoot(root);
    setShowAddDialog(true);
  };

  return (
    <div className="space-y-5 pb-6">
      {/* Page Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-[17px] font-semibold tracking-tight text-primary">
            {t("overview.title")}
          </h1>
          <p className="mt-1 text-[13px] text-muted">{t("overview.subtitle")}</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => openScanDialog("")}
            className="inline-flex items-center gap-1.5 rounded-lg border border-border-subtle bg-surface px-3 py-1.5 text-[13px] font-medium text-secondary transition-colors hover:border-accent-border hover:bg-surface-hover hover:text-primary outline-none"
          >
            <FolderSearch className="h-4 w-4 text-muted" />
            {t("overview.scanDirectory")}
          </button>
          <button
            type="button"
            onClick={() => {
              setAddDialogTab("manual");
              setAddDialogScanRoot("");
              setShowAddDialog(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-accent-cta bg-accent-cta px-3 py-1.5 text-[13px] font-medium text-white shadow-sm transition-colors hover:border-accent-cta-hover hover:bg-accent-cta-hover outline-none"
          >
            <FolderPlus className="h-4 w-4" />
            {t("overview.addProject")}
          </button>
        </div>
      </div>

      {/* Cross-Project Knowledge Quick Search */}
      <div className="rounded-xl border border-border-subtle bg-surface p-3 shadow-card transition-all focus-within:border-accent-border focus-within:shadow-card-hover">
        <div className="flex items-center gap-2.5">
          {searching ? (
            <Loader2 className="h-4 w-4 shrink-0 animate-spin text-accent" />
          ) : (
            <Search className="h-4 w-4 shrink-0 text-brand-teal" />
          )}
          <input
            type="text"
            value={knowledgeQuery}
            onChange={(e) => setKnowledgeQuery(e.target.value)}
            placeholder={t("overview.knowledgeSearchPlaceholder")}
            className="flex-1 bg-transparent text-[13px] text-primary outline-none placeholder:text-faint"
          />
          {knowledgeQuery && (
            <button
              type="button"
              onClick={() => setKnowledgeQuery("")}
              className="rounded-md p-1 text-muted hover:bg-surface-hover hover:text-primary outline-none"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {knowledgeQuery.trim().length >= 2 && (
          <div className="mt-3 border-t border-border-subtle pt-3">
            {searching ? (
              <div className="py-4 text-center text-[12px] text-muted">{t("common.loading")}</div>
            ) : knowledgeHits.length === 0 ? (
              <div className="py-4 text-center text-[12px] text-muted">
                {t("overview.knowledgeSearchEmpty")}
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                {knowledgeHits.map((hit) => (
                  <button
                    key={`${hit.project_id}:${hit.relative_path}`}
                    type="button"
                    onClick={() =>
                      navigate(
                        `/project/${hit.project_id}?tab=docs&doc=${encodeURIComponent(hit.relative_path)}`
                      )
                    }
                    className="group flex flex-col gap-1 rounded-lg border border-border-subtle bg-background p-2.5 text-left transition-colors hover:border-accent-border hover:bg-accent-bg outline-none"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-[13px] font-medium text-primary group-hover:text-accent">
                        {hit.title}
                      </span>
                      <span className="shrink-0 rounded-full border border-brand-teal-border bg-brand-teal-bg px-2 py-0.5 font-mono text-[11px] text-brand-teal-text">
                        {hit.project_name}
                      </span>
                    </div>
                    <div className="truncate font-mono text-[11px] text-faint">
                      {hit.relative_path}
                    </div>
                    {hit.snippet && (
                      <div className="line-clamp-2 text-[12px] text-tertiary">{hit.snippet}</div>
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Compact KPI Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-xl border border-border-subtle bg-surface p-3.5 shadow-card">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-medium text-muted">{t("overview.statProjects")}</span>
            <span className="flex h-6 w-6 items-center justify-center rounded-md bg-accent-bg text-accent">
              <LayoutGrid className="h-3.5 w-3.5" />
            </span>
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-[17px] font-semibold tabular-nums text-primary">
              {stats.totalProjects}
            </span>
            {stats.attentionProjects > 0 && (
              <span className="rounded-full border border-brand-orange-border bg-brand-orange-bg px-2 py-0.5 text-[11px] font-medium text-brand-orange-text">
                {t("overview.statAttention", { count: stats.attentionProjects })}
              </span>
            )}
          </div>
        </div>
        <div className="rounded-xl border border-border-subtle bg-surface p-3.5 shadow-card">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-medium text-muted">{t("overview.statKnowledge")}</span>
            <span className="flex h-6 w-6 items-center justify-center rounded-md bg-brand-teal-bg text-brand-teal-text">
              <BookOpen className="h-3.5 w-3.5" />
            </span>
          </div>
          <div className="mt-2 text-[17px] font-semibold tabular-nums text-primary">
            {stats.totalDocs}
          </div>
        </div>
        <div className="rounded-xl border border-border-subtle bg-surface p-3.5 shadow-card">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-medium text-muted">{t("overview.statSkills")}</span>
            <span className="flex h-6 w-6 items-center justify-center rounded-md bg-brand-purple-bg text-brand-purple-text">
              <Sparkles className="h-3.5 w-3.5" />
            </span>
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-[17px] font-semibold tabular-nums text-primary">
              {stats.totalManagedSkills}
            </span>
            {stats.totalUnmanagedSkills > 0 && (
              <span className="rounded-full bg-brand-teal-bg px-1.5 py-0.5 text-[11px] font-medium text-brand-teal-text">
                +{stats.totalUnmanagedSkills} {t("overview.unmanagedShort")}
              </span>
            )}
          </div>
        </div>
        <button
          type="button"
          onClick={() => navigate("/presets")}
          className="group rounded-xl border border-border-subtle bg-surface p-3.5 text-left shadow-card transition-all hover:border-accent-border hover:shadow-card-hover outline-none"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-medium text-muted group-hover:text-accent">
              {t("overview.statGroups")}
            </span>
            <span className="flex h-6 w-6 items-center justify-center rounded-md bg-brand-spring-bg text-brand-spring-text">
              <Layers className="h-3.5 w-3.5" />
            </span>
          </div>
          <div className="mt-2 text-[17px] font-semibold tabular-nums text-primary">
            {stats.totalGroups}
          </div>
        </button>
      </div>

      {/* Scan Roots Bar */}
      {scanRoots.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border-subtle bg-bg-secondary px-3.5 py-2.5">
          <span className="text-[12px] font-medium text-muted">{t("overview.scanRootsLabel")}</span>
          {scanRoots.map((root) => (
            <div
              key={root}
              className="inline-flex items-center gap-1.5 rounded-full border border-border-subtle bg-surface px-2.5 py-0.5 text-[12px] text-secondary"
            >
              <button
                type="button"
                onClick={() => openScanDialog(root)}
                className="max-w-[260px] truncate font-mono text-[11px] hover:text-accent outline-none"
                title={t("overview.rescanRoot")}
              >
                {root}
              </button>
              <button
                type="button"
                onClick={() => removeScanRoot(root)}
                className="text-faint hover:text-primary outline-none"
                title={t("common.delete")}
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Filter Bar */}
      <div className="flex items-center justify-between gap-3">
        <div className="inline-flex rounded-lg border border-border-subtle bg-bg-secondary p-0.5">
          {(["all", "attention"] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              onClick={() => setFilterMode(mode)}
              className={cn(
                "rounded-md px-3 py-1 text-[12px] font-medium transition-all outline-none",
                filterMode === mode
                  ? "bg-surface text-accent shadow-sm"
                  : "text-muted hover:text-secondary"
              )}
            >
              {mode === "all"
                ? t("overview.filterAll", { count: projects.length })
                : t("overview.filterAttention", { count: stats.attentionProjects })}
            </button>
          ))}
        </div>
      </div>

      {/* Project Cards */}
      {loading && projects.length === 0 ? (
        <div className="py-12 text-center text-[13px] text-muted">{t("common.loading")}</div>
      ) : filteredProjects.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border-subtle bg-surface px-6 py-12 text-center">
          <FolderOpen className="mx-auto h-8 w-8 text-faint" />
          <div className="mt-3 text-[14px] font-medium text-primary">
            {projects.length === 0 ? t("overview.emptyTitle") : t("overview.filterEmpty")}
          </div>
          <p className="mx-auto mt-1 max-w-[440px] text-[13px] text-muted">
            {projects.length === 0 ? t("overview.emptyDescription") : t("overview.filterEmptyHint")}
          </p>
          {projects.length === 0 && (
            <div className="mt-4 flex items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => openScanDialog("")}
                className="rounded-lg border border-border-subtle bg-background px-3 py-1.5 text-[13px] font-medium text-secondary hover:border-accent-border hover:bg-surface-hover"
              >
                {t("overview.scanDirectory")}
              </button>
              <button
                type="button"
                onClick={() => {
                  setAddDialogTab("manual");
                  setShowAddDialog(true);
                }}
                className="rounded-lg border border-accent-cta bg-accent-cta px-3 py-1.5 text-[13px] font-medium text-white shadow-sm hover:border-accent-cta-hover hover:bg-accent-cta-hover"
              >
                {t("overview.addProject")}
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {filteredProjects.map((project) => {
            const lastRead = lastReadByProject[project.id];
            const domains = project.domains ?? [];
            const connectedAgents = project.connected_agents ?? [];
            const managedCount = project.managed_skill_count ?? 0;
            const unmanagedCount = project.unmanaged_skill_count ?? 0;
            const driftedCount = project.drifted_skill_count ?? 0;
            const knowledgeCount = project.knowledge_count ?? 0;

            return (
              <div
                key={project.id}
                className={cn(
                  "flex flex-col rounded-xl border bg-surface p-4 shadow-card transition-all",
                  project.missing_modus
                    ? "border-danger-border"
                    : "border-border-subtle hover:border-accent-border hover:shadow-card-hover"
                )}
              >
                {/* Card Header */}
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => navigate(`/project/${project.id}`)}
                        className="truncate text-[14px] font-semibold text-primary transition-colors hover:text-accent outline-none"
                      >
                        {project.name}
                      </button>
                      {project.git_branch && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-brand-silver-border bg-bg-secondary px-2 py-0.5 font-mono text-[11px] text-tertiary">
                          <GitBranch className="h-3 w-3 text-brand-silver" />
                          {project.git_branch}
                        </span>
                      )}
                      {project.missing_modus && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-danger-border bg-danger-bg px-2 py-0.5 text-[11px] font-medium text-danger">
                          <AlertTriangle className="h-3 w-3" />
                          {t("overview.missingModus")}
                        </span>
                      )}
                    </div>
                    <div className="mt-1 truncate font-mono text-[11px] text-faint" title={project.path}>
                      {project.path}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => revealFolder(project.id)}
                    className="rounded-md border border-border-subtle bg-background p-1.5 text-muted transition-colors hover:border-accent-border hover:bg-accent-bg hover:text-accent outline-none"
                    title={t("project.revealInFolder")}
                  >
                    <FolderOpen className="h-3.5 w-3.5" />
                  </button>
                </div>

                {/* Stats Row */}
                <div className="mt-3 flex flex-wrap items-center gap-2 text-[12px]">
                  <button
                    type="button"
                    onClick={() => navigate(`/project/${project.id}?tab=docs`)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-border-subtle bg-background px-2.5 py-1 text-secondary transition-colors hover:border-brand-teal-border hover:bg-brand-teal-bg hover:text-brand-teal-text outline-none"
                  >
                    <BookOpen className="h-3.5 w-3.5 text-brand-teal" />
                    <span>{t("overview.docsCount", { count: knowledgeCount })}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => navigate(`/project/${project.id}?tab=skills`)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-border-subtle bg-background px-2.5 py-1 text-secondary transition-colors hover:border-brand-purple-border hover:bg-brand-purple-bg hover:text-brand-purple-text outline-none"
                  >
                    <Sparkles className="h-3.5 w-3.5 text-brand-purple" />
                    <span>{t("overview.managedSkillsCount", { count: managedCount })}</span>
                  </button>
                  {driftedCount > 0 && (
                    <button
                      type="button"
                      onClick={() => navigate(`/project/${project.id}?tab=skills`)}
                      className="inline-flex items-center gap-1 rounded-full border border-brand-orange-border bg-brand-orange-bg px-2.5 py-0.5 text-[11px] font-medium text-brand-orange-text transition-opacity hover:opacity-85"
                    >
                      {t("overview.driftedBadge", { count: driftedCount })}
                    </button>
                  )}
                  {unmanagedCount > 0 && (
                    <button
                      type="button"
                      onClick={() => navigate(`/project/${project.id}?tab=skills`)}
                      className="inline-flex items-center gap-1 rounded-full border border-brand-teal-border bg-brand-teal-bg px-2.5 py-0.5 text-[11px] font-medium text-brand-teal-text transition-opacity hover:opacity-85"
                    >
                      {t("overview.unmanagedBadge", { count: unmanagedCount })}
                    </button>
                  )}
                </div>

                {/* Connected Platforms */}
                {connectedAgents.length > 0 && (
                  <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] text-faint">{t("overview.platformsLabel")}</span>
                    {connectedAgents.map((agent) => (
                      <span
                        key={agent.key}
                        className="rounded-full border border-border-faint bg-bg-secondary px-2 py-0.5 text-[11px] text-tertiary"
                      >
                        {agent.display_name} · {agent.skill_count}
                      </span>
                    ))}
                  </div>
                )}

                {/* Domain Quick Chips */}
                {domains.length > 0 && (
                  <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                    {domains.slice(0, 6).map((domain) => (
                      <button
                        key={domain.relative_path}
                        type="button"
                        onClick={() =>
                          navigate(
                            `/project/${project.id}?tab=docs&doc=${encodeURIComponent(domain.relative_path)}`
                          )
                        }
                        className="rounded-full border border-border-subtle bg-surface-hover px-2 py-0.5 text-[11px] text-secondary transition-colors hover:border-accent-border hover:bg-accent-bg hover:text-accent outline-none"
                      >
                        {domain.title}
                      </button>
                    ))}
                    {domains.length > 6 && (
                      <span className="text-[11px] text-muted">+{domains.length - 6}</span>
                    )}
                  </div>
                )}

                {/* Card Footer */}
                <div className="mt-4 flex items-center justify-between gap-2 border-t border-border-faint pt-3">
                  {lastRead ? (
                    <button
                      type="button"
                      onClick={() =>
                        navigate(
                          `/project/${project.id}?tab=docs&doc=${encodeURIComponent(lastRead.relativePath)}`
                        )
                      }
                      className="flex min-w-0 items-center gap-1.5 text-[12px] text-muted transition-colors hover:text-accent outline-none"
                    >
                      <Clock className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">
                        {t("overview.continueReading", { title: lastRead.title })}
                      </span>
                    </button>
                  ) : (
                    <span className="text-[12px] text-faint">{t("overview.readyHint")}</span>
                  )}

                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => navigate(`/project/${project.id}?tab=skills`)}
                      className="rounded-lg border border-border-subtle bg-background px-2.5 py-1 text-[12px] font-medium text-secondary transition-colors hover:border-accent-border hover:bg-accent-bg hover:text-accent outline-none"
                    >
                      {t("project.tabSkills")}
                    </button>
                    <button
                      type="button"
                      onClick={() => navigate(`/project/${project.id}?tab=docs`)}
                      className="inline-flex items-center gap-1 rounded-lg border border-accent-cta bg-accent-cta px-2.5 py-1 text-[12px] font-medium text-white shadow-sm transition-colors hover:border-accent-cta-hover hover:bg-accent-cta-hover outline-none"
                    >
                      {t("overview.openWorkspace")}
                      <ArrowUpRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <AddProjectDialog
        open={showAddDialog}
        initialTab={addDialogTab}
        initialScanRoot={addDialogScanRoot}
        onClose={() => setShowAddDialog(false)}
        onAdded={async () => {
          await refreshProjects();
          toast.success(t("project.workspaceAdded"));
        }}
      />
    </div>
  );
}
