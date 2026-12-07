import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  ArrowLeft,
  BookOpen,
  Sparkles,
  Layers,
  GitBranch,
  FolderOpen,
  AlertTriangle,
  RefreshCw,
} from "lucide-react";
import { toast } from "sonner";
import { useApp } from "../context/AppContext";
import { useRevealProjectFolder } from "../hooks/useRevealProjectFolder";
import { KnowledgeTree } from "../components/knowledge/KnowledgeTree";
import { KnowledgeStarMap } from "../components/knowledge/KnowledgeStarMap";
import { KnowledgeDocPane } from "../components/knowledge/KnowledgeDocPane";
import { ProjectSkillsWorkspace } from "../components/ProjectSkillsWorkspace";
import { SkillGroups } from "./SkillGroups";
import { ConfirmDialog } from "../components/ConfirmDialog";
import * as api from "../lib/tauri";
import type { ProjectKnowledgeDocument, ProjectKnowledgeGraph } from "../lib/tauri";
import { getErrorMessage } from "../lib/error";
import { cn } from "../utils";

type ProjectTab = "docs" | "skills" | "presets";

export function ProjectDetail() {
  const { id } = useParams<{ id: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const { projects, recordLastRead, refreshProjects } = useApp();
  const { reveal: revealFolder } = useRevealProjectFolder();

  const project = useMemo(() => projects.find((p) => p.id === id) ?? null, [projects, id]);

  const rawTab = searchParams.get("tab");
  const activeTab: ProjectTab =
    rawTab === "skills" || rawTab === "presets" ? rawTab : "docs";
  const docFromQuery = searchParams.get("doc");

  const [graph, setGraph] = useState<ProjectKnowledgeGraph | null>(null);
  const [graphLoading, setGraphLoading] = useState(false);
  const [selectedDocPath, setSelectedDocPath] = useState<string | null>(docFromQuery);
  const [activeDoc, setActiveDoc] = useState<ProjectKnowledgeDocument | null>(null);
  const [docLoading, setDocLoading] = useState(false);
  const [wideReader, setWideReader] = useState(false);
  const [editorDirty, setEditorDirty] = useState(false);
  const [pendingDocSwitch, setPendingDocSwitch] = useState<string | null>(null);

  const setTab = (tab: ProjectTab) => {
    const next = new URLSearchParams(searchParams);
    next.set("tab", tab);
    setSearchParams(next, { replace: true });
  };

  const loadGraph = useCallback(async () => {
    if (!id || project?.missing_modus) {
      setGraph(null);
      return;
    }
    setGraphLoading(true);
    try {
      const data = await api.getProjectKnowledgeGraph(id);
      setGraph(data);
      setSelectedDocPath((current) => {
        if (docFromQuery && data.nodes.some((n) => n.relative_path === docFromQuery)) {
          return docFromQuery;
        }
        if (current && data.nodes.some((n) => n.relative_path === current)) {
          return current;
        }
        const preferred =
          data.nodes.find((n) => n.relative_path.toLowerCase() === "architecture-overview.md") ??
          data.nodes.find((n) => n.kind === "overview") ??
          data.nodes[0];
        return preferred?.relative_path ?? null;
      });
    } catch (err) {
      toast.error(getErrorMessage(err, t("common.error")));
    } finally {
      setGraphLoading(false);
    }
  }, [id, project?.missing_modus, docFromQuery, t]);

  useEffect(() => {
    loadGraph();
  }, [loadGraph]);

  useEffect(() => {
    if (docFromQuery && docFromQuery !== selectedDocPath) {
      setSelectedDocPath(docFromQuery);
    }
  }, [docFromQuery, selectedDocPath]);

  const loadSelectedDoc = useCallback(async () => {
    if (!id || !selectedDocPath || project?.missing_modus) {
      setActiveDoc(null);
      return;
    }
    setDocLoading(true);
    try {
      const doc = await api.getProjectKnowledgeDocument(id, selectedDocPath);
      setActiveDoc(doc);
      recordLastRead(id, doc.relative_path, doc.title);
    } catch (err) {
      toast.error(getErrorMessage(err, t("common.error")));
    } finally {
      setDocLoading(false);
    }
  }, [id, selectedDocPath, project?.missing_modus, recordLastRead, t]);

  useEffect(() => {
    loadSelectedDoc();
  }, [loadSelectedDoc]);

  const performDocNavigation = (relativePath: string) => {
    setSelectedDocPath(relativePath);
    const next = new URLSearchParams(searchParams);
    next.set("tab", "docs");
    next.set("doc", relativePath);
    setSearchParams(next, { replace: true });
  };

  const handleRequestSelectDoc = (relativePath: string) => {
    if (relativePath === selectedDocPath) return;
    if (editorDirty) {
      setPendingDocSwitch(relativePath);
      return;
    }
    performDocNavigation(relativePath);
  };

  const activeNode = useMemo(
    () => graph?.nodes.find((n) => n.relative_path === selectedDocPath) ?? null,
    [graph, selectedDocPath]
  );

  if (!project) {
    return (
      <div className="space-y-4 py-12 text-center">
        <div className="text-[14px] font-medium text-primary">{t("project.notFound")}</div>
        <button
          type="button"
          onClick={() => navigate("/")}
          className="inline-flex items-center gap-1.5 rounded-lg border border-border-subtle bg-surface px-3 py-1.5 text-[13px] text-secondary hover:bg-surface-hover"
        >
          <ArrowLeft className="h-4 w-4" />
          {t("nav.overview")}
        </button>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 pb-4">
      {/* Project Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border-subtle bg-surface px-4 py-3 shadow-card">
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            onClick={() => navigate("/")}
            className="rounded-lg border border-border-subtle bg-background p-1.5 text-muted transition-colors hover:border-accent-border hover:bg-accent-bg hover:text-accent outline-none"
            title={t("nav.overview")}
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="truncate text-[17px] font-semibold text-primary">{project.name}</h1>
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
            <div className="truncate font-mono text-[11px] text-faint">{project.path}</div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* 3-Tab Switcher */}
          <div className="inline-flex rounded-lg border border-border-subtle bg-bg-secondary p-0.5">
            {(
              [
                { id: "docs", label: t("project.tabKnowledge"), icon: BookOpen, count: project.knowledge_count ?? 0 },
                { id: "skills", label: t("project.tabSkills"), icon: Sparkles, count: project.skill_count },
                { id: "presets", label: t("project.tabPresets"), icon: Layers, count: null },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setTab(tab.id)}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[12px] font-medium transition-all outline-none",
                    active ? "bg-surface text-accent shadow-sm" : "text-muted hover:text-secondary"
                  )}
                >
                  <Icon className={cn("h-3.5 w-3.5", active ? "text-accent" : "text-muted")} />
                  <span>{tab.label}</span>
                  {tab.count !== null && (
                    <span
                      className={cn(
                        "rounded-full px-1.5 py-0.5 text-[11px] tabular-nums",
                        active ? "bg-accent-bg text-accent" : "bg-surface text-muted"
                      )}
                    >
                      {tab.count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => revealFolder(project.id)}
            className="rounded-lg border border-border-subtle bg-background p-2 text-muted transition-colors hover:border-accent-border hover:bg-accent-bg hover:text-accent outline-none"
            title={t("project.revealInFolder")}
          >
            <FolderOpen className="h-4 w-4" />
          </button>
          {activeTab === "docs" && (
            <button
              type="button"
              onClick={loadGraph}
              className="rounded-lg border border-border-subtle bg-background p-2 text-muted transition-colors hover:border-accent-border hover:bg-accent-bg hover:text-accent outline-none"
              title={t("common.refresh")}
            >
              <RefreshCw className={cn("h-4 w-4", graphLoading && "animate-spin text-accent")} />
            </button>
          )}
        </div>
      </div>

      {/* Missing .modus/ Paused Guard */}
      {project.missing_modus ? (
        <div className="rounded-xl border border-danger-border bg-danger-bg p-6 text-center">
          <AlertTriangle className="mx-auto h-7 w-7 text-danger" />
          <div className="mt-2 text-[14px] font-semibold text-primary">
            {t("project.missingModusTitle")}
          </div>
          <p className="mx-auto mt-1 max-w-[460px] text-[13px] text-tertiary">
            {t("project.missingModusDesc")}
          </p>
        </div>
      ) : activeTab === "docs" ? (
        /* 3-Pane Knowledge Base: Tree + Star-Map + 3-Mode Doc Editor */
        <div
          className={cn(
            "grid min-h-[580px] flex-1 gap-3",
            wideReader
              ? "grid-cols-1"
              : "grid-cols-1 lg:grid-cols-[240px_minmax(320px,0.95fr)_minmax(420px,1.25fr)]"
          )}
        >
          {!wideReader && (
            <div className="min-h-[340px] lg:h-[calc(100vh-190px)]">
              <KnowledgeTree
                nodes={graph?.nodes ?? []}
                selectedPath={selectedDocPath}
                onSelect={handleRequestSelectDoc}
              />
            </div>
          )}

          {!wideReader && (
            <div className="min-h-[360px] lg:h-[calc(100vh-190px)]">
              <KnowledgeStarMap
                nodes={graph?.nodes ?? []}
                handoffs={graph?.handoffs ?? []}
                selectedPath={selectedDocPath}
                onSelectNode={handleRequestSelectDoc}
              />
            </div>
          )}

          <div className="min-h-[420px] lg:h-[calc(100vh-190px)]">
            <KnowledgeDocPane
              projectId={project.id}
              doc={activeDoc}
              node={activeNode}
              loading={docLoading}
              wide={wideReader}
              onToggleWide={() => setWideReader((v) => !v)}
              onNavigateDoc={handleRequestSelectDoc}
              onDocumentSaved={(updated) => {
                setActiveDoc(updated);
                setEditorDirty(false);
                loadGraph();
                refreshProjects();
              }}
              onReloadDoc={loadSelectedDoc}
              onDirtyChange={setEditorDirty}
            />
          </div>
        </div>
      ) : activeTab === "skills" ? (
        <ProjectSkillsWorkspace projectId={project.id} />
      ) : (
        <SkillGroups projectId={project.id} />
      )}

      <ConfirmDialog
        open={pendingDocSwitch !== null}
        message={t("knowledge.unsavedSwitchConfirm")}
        onClose={() => setPendingDocSwitch(null)}
        onConfirm={async () => {
          if (pendingDocSwitch) {
            setEditorDirty(false);
            performDocNavigation(pendingDocSwitch);
            setPendingDocSwitch(null);
          }
        }}
      />
    </div>
  );
}
