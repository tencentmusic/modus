import { useState, useEffect, useRef } from "react";
import { DragDropContext, Droppable, Draggable, type DropResult } from "@hello-pangea/dnd";
import { Link, useLocation, useNavigate } from "react-router-dom";
import {
  LayoutGrid,
  Sparkles,
  Layers,
  Download,
  Settings,
  Plus,
  Trash2,
  FolderOpen,
  GripVertical,
  ChevronDown,
  ChevronRight,
  AlertTriangle,
  Sun,
  Moon,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { cn } from "../utils";
import { useApp } from "../context/AppContext";
import { useThemeContext } from "../context/ThemeContext";
import { AddProjectDialog } from "./AddProjectDialog";
import { ConfirmDialog } from "./ConfirmDialog";
import * as api from "../lib/tauri";
import type { Project } from "../lib/tauri";
import { IS_MACOS } from "../lib/platform";

function getProjectDot(project: Project): { color: string; title: string } | null {
  if (project.missing_modus) {
    return { color: "bg-danger", title: "缺少 .modus/（已暂停）" };
  }
  const drifted = project.drifted_skill_count ?? 0;
  const unmanaged = project.unmanaged_skill_count ?? 0;
  if (drifted > 0) {
    return { color: "bg-brand-orange", title: `${drifted} 项平台副本待同步` };
  }
  if (unmanaged > 0) {
    return { color: "bg-brand-teal", title: `${unmanaged} 项历史未纳管技能` };
  }
  if ((project.managed_skill_count ?? 0) > 0 || (project.knowledge_count ?? 0) > 0) {
    return { color: "bg-brand-spring", title: "同步正常" };
  }
  return null;
}

export function Sidebar() {
  const { t } = useTranslation();
  const location = useLocation();
  const navigate = useNavigate();
  const { projects, refreshProjects, skillGroups } = useApp();
  const { resolvedTheme, setTheme } = useThemeContext();
  const [showAddProject, setShowAddProject] = useState(false);
  const [deleteProjectTarget, setDeleteProjectTarget] = useState<{ id: string; name: string } | null>(null);
  const [orderedProjects, setOrderedProjects] = useState(projects);
  const [projectsOpen, setProjectsOpen] = useState(true);
  const projectReorderQueueRef = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    setOrderedProjects(projects);
  }, [projects]);

  const handleProjectDragEnd = (result: DropResult) => {
    if (!result.destination || result.destination.index === result.source.index) return;
    const reordered = [...orderedProjects];
    const [moved] = reordered.splice(result.source.index, 1);
    reordered.splice(result.destination.index, 0, moved);
    setOrderedProjects(reordered);

    projectReorderQueueRef.current = projectReorderQueueRef.current
      .catch(() => undefined)
      .then(async () => {
        try {
          await api.reorderProjects(reordered.map((p) => p.id));
        } catch {
          await refreshProjects();
          toast.error(t("common.error"));
        }
      });
  };

  const handleDeleteProject = async () => {
    if (!deleteProjectTarget) return;
    await api.removeProject(deleteProjectTarget.id);
    await refreshProjects();
    if (location.pathname === `/project/${deleteProjectTarget.id}`) {
      navigate("/");
    }
    toast.success(t("project.removed"));
  };

  const NAV_ITEMS = [
    { name: t("nav.overview"), path: "/", icon: LayoutGrid, badge: projects.length > 0 ? projects.length : null },
    { name: t("nav.skills"), path: "/skills", icon: Sparkles, badge: null },
    { name: t("nav.presets"), path: "/presets", icon: Layers, badge: skillGroups.length > 0 ? skillGroups.length : null },
    { name: t("nav.install"), path: "/install", icon: Download, badge: null },
  ];

  const toggleTheme = () => {
    setTheme(resolvedTheme === "dark" ? "light" : "dark");
  };

  return (
    <>
      <div className="relative z-10 flex h-full w-[224px] flex-shrink-0 select-none flex-col border-r border-border-subtle bg-bg-secondary">
        <div className={cn("shrink-0", IS_MACOS ? "h-[38px]" : "h-2.5")} />

        {/* App brand */}
        <div className="flex shrink-0 items-center gap-2.5 px-3 pb-3.5">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-accent-border bg-accent-bg p-0.5">
            <img
              src="/icons/32x32.png"
              alt="logo"
              className="h-[20px] w-[20px] shrink-0"
            />
          </div>
          <div className="min-w-0 flex-1">
            <div className="truncate text-[14px] font-semibold leading-5 tracking-tight text-primary">
              {t("app.name")}
            </div>
            <div className="truncate text-[11px] text-muted">
              {t("nav.subtitle")}
            </div>
          </div>
        </div>

        {/* Fixed 4 top-level nav items */}
        <div className="shrink-0 space-y-0.5 px-2.5">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = location.pathname === item.path;
            return (
              <Link
                key={item.path}
                to={item.path}
                className={cn(
                  "flex items-center gap-2.5 rounded-lg border px-2.5 py-[7px] text-[13px] font-medium leading-5 transition-colors outline-none",
                  isActive
                    ? "border-accent-border bg-accent-bg text-accent"
                    : "border-transparent text-tertiary hover:bg-surface-hover hover:text-primary"
                )}
              >
                <Icon className={cn("h-4 w-4 shrink-0", isActive ? "text-accent" : "text-muted")} />
                <span className="flex-1 truncate">{item.name}</span>
                {item.badge !== null && (
                  <span
                    className={cn(
                      "min-w-[20px] rounded-full px-1.5 text-center text-[11px] font-medium leading-[18px] tabular-nums",
                      isActive ? "bg-accent-cta text-white" : "bg-surface text-muted border border-border-subtle"
                    )}
                  >
                    {item.badge}
                  </span>
                )}
              </Link>
            );
          })}
        </div>

        <div className="mx-3 mb-2.5 mt-3.5 border-t border-border-subtle" />

        {/* Registered Modus Projects */}
        <div className="min-h-0 flex-1 overflow-y-auto px-2.5 scrollbar-hide">
          <div className="mb-1.5 flex items-center gap-1 px-2">
            <button
              onClick={() => setProjectsOpen((v) => !v)}
              className="flex min-w-0 flex-1 items-center gap-1 text-left outline-none"
            >
              {projectsOpen ? (
                <ChevronDown className="h-3 w-3 shrink-0 text-faint" />
              ) : (
                <ChevronRight className="h-3 w-3 shrink-0 text-faint" />
              )}
              <span className="truncate whitespace-nowrap text-[11px] font-semibold uppercase tracking-[0.06em] text-muted">
                {t("nav.registeredProjects")}
              </span>
            </button>
            <button
              onClick={() => setShowAddProject(true)}
              className="rounded-md p-1 text-muted transition-colors hover:bg-surface-hover hover:text-primary outline-none"
              title={t("sidebar.addProject")}
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>

          {projectsOpen && (
            <>
              {orderedProjects.length === 0 ? (
                <div className="rounded-lg border border-dashed border-border-subtle bg-surface/50 px-3 py-3 text-center">
                  <p className="text-[12px] text-muted">{t("nav.noProjects")}</p>
                  <button
                    onClick={() => setShowAddProject(true)}
                    className="mt-2 inline-flex items-center gap-1 rounded-md bg-accent-cta px-2.5 py-1 text-[12px] font-medium text-white transition-colors hover:bg-accent-cta-hover"
                  >
                    <Plus className="h-3 w-3" />
                    {t("sidebar.addProject")}
                  </button>
                </div>
              ) : (
                <DragDropContext onDragEnd={handleProjectDragEnd}>
                  <Droppable droppableId="projects">
                    {(droppableProvided) => (
                      <div
                        className="space-y-0.5"
                        ref={droppableProvided.innerRef}
                        {...droppableProvided.droppableProps}
                      >
                        {orderedProjects.map((project, index) => {
                          const isActive = location.pathname === `/project/${project.id}`;
                          const dot = getProjectDot(project);
                          return (
                            <Draggable key={project.id} draggableId={project.id} index={index}>
                              {(provided) => (
                                <div
                                  ref={provided.innerRef}
                                  {...provided.draggableProps}
                                  className={cn(
                                    "group relative flex items-center rounded-lg border transition-colors",
                                    isActive
                                      ? "border-accent-border bg-accent-bg"
                                      : "border-transparent hover:bg-surface-hover"
                                  )}
                                >
                                  <button
                                    onClick={() => navigate(`/project/${project.id}`)}
                                    title={project.path}
                                    className={cn(
                                      "flex min-w-0 flex-1 items-center gap-2 px-2 py-[7px] text-left text-[13px] leading-5 outline-none",
                                      isActive
                                        ? "font-medium text-accent"
                                        : "text-tertiary group-hover:text-primary"
                                    )}
                                  >
                                    <span
                                      className={cn(
                                        "flex h-[20px] w-[20px] shrink-0 items-center justify-center rounded-[4px] border",
                                        project.missing_modus
                                          ? "border-danger-border bg-danger-bg text-danger"
                                          : isActive
                                            ? "border-accent-border bg-surface text-accent"
                                            : "border-border-subtle bg-surface text-muted group-hover:text-secondary"
                                      )}
                                    >
                                      {project.missing_modus ? (
                                        <AlertTriangle className="h-3 w-3" />
                                      ) : (
                                        <FolderOpen className="h-3 w-3" />
                                      )}
                                    </span>
                                    <span className="flex-1 truncate">{project.name}</span>
                                    <span className="ml-auto flex h-[18px] shrink-0 items-center justify-end gap-1.5 group-hover:hidden">
                                      {dot && (
                                        <span
                                          className={cn("h-1.5 w-1.5 shrink-0 rounded-full", dot.color)}
                                          title={dot.title}
                                        />
                                      )}
                                      {project.skill_count > 0 && (
                                        <span
                                          className={cn(
                                            "min-w-[20px] rounded-full px-1.5 text-center text-[11px] font-medium leading-[18px] tabular-nums",
                                            isActive
                                              ? "bg-accent-cta text-white"
                                              : "bg-surface text-muted"
                                          )}
                                        >
                                          {project.skill_count}
                                        </span>
                                      )}
                                    </span>
                                  </button>
                                  <div
                                    className={cn(
                                      "invisible absolute right-1 flex items-center rounded-md opacity-0 transition-opacity group-hover:visible group-hover:opacity-100",
                                      isActive ? "bg-surface" : "bg-surface-hover"
                                    )}
                                  >
                                    <div
                                      {...provided.dragHandleProps}
                                      className="cursor-grab rounded-md p-1 text-faint active:cursor-grabbing"
                                    >
                                      <GripVertical className="h-3 w-3" />
                                    </div>
                                    <button
                                      onClick={(e) => {
                                        e.preventDefault();
                                        e.stopPropagation();
                                        setDeleteProjectTarget(project);
                                      }}
                                      className="rounded-md p-1 text-faint transition hover:text-danger"
                                      title={t("common.delete")}
                                    >
                                      <Trash2 className="h-3 w-3" />
                                    </button>
                                  </div>
                                </div>
                              )}
                            </Draggable>
                          );
                        })}
                        {droppableProvided.placeholder}
                      </div>
                    )}
                  </Droppable>
                </DragDropContext>
              )}
            </>
          )}
        </div>

        {/* Footer: Settings + quick theme toggle */}
        <div className="flex shrink-0 items-center gap-1 border-t border-border-subtle p-2.5">
          <Link
            to="/settings"
            className={cn(
              "flex flex-1 items-center gap-2.5 rounded-lg border px-2.5 py-[7px] text-[13px] font-medium leading-5 transition-colors outline-none",
              location.pathname === "/settings"
                ? "border-accent-border bg-accent-bg text-accent"
                : "border-transparent text-tertiary hover:bg-surface-hover hover:text-primary"
            )}
          >
            <Settings
              className={cn(
                "h-4 w-4 shrink-0",
                location.pathname === "/settings" ? "text-accent" : "text-muted"
              )}
            />
            {t("sidebar.settings")}
          </Link>
          <button
            type="button"
            onClick={toggleTheme}
            title={resolvedTheme === "dark" ? t("settings.themeLight") : t("settings.themeDark")}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted transition-colors hover:bg-surface-hover hover:text-primary outline-none"
          >
            {resolvedTheme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
        </div>
      </div>

      <AddProjectDialog
        open={showAddProject}
        onClose={() => setShowAddProject(false)}
        onAdded={async () => {
          await refreshProjects();
          toast.success(t("project.workspaceAdded"));
        }}
      />

      <ConfirmDialog
        open={deleteProjectTarget !== null}
        message={t("project.removeConfirm", { name: deleteProjectTarget?.name || "" })}
        onClose={() => setDeleteProjectTarget(null)}
        onConfirm={handleDeleteProject}
      />
    </>
  );
}
