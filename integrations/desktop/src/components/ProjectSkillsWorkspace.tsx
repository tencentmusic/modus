import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Search,
  Sparkles,
  FolderGit2,
  GitCompare,
  Pencil,
  Send,
  ArrowDownToLine,
  ArrowUpFromLine,
  CopyPlus,
  Layers,
  Trash2,
  Check,
  X,
  AlertTriangle,
  RefreshCw,
} from "lucide-react";
import { toast } from "sonner";
import { useApp } from "../context/AppContext";
import { ToggleSwitch } from "./ToggleSwitch";
import { DocumentDiffViewer } from "./DocumentDiffViewer";
import { ConfirmDialog } from "./ConfirmDialog";
import * as api from "../lib/tauri";
import type {
  DualSkillDocument,
  DualSkillItemRef,
  ManagedProjectSkill,
  ProjectDualSkills,
  ProjectSkillDiff,
  SkillCopyPlanItem,
  SkillCopySourceInput,
  UnmanagedProjectSkill,
} from "../lib/tauri";
import { getErrorMessage } from "../lib/error";
import { cn } from "../utils";

interface Props {
  /** When set, scopes workspace to a single project; otherwise shows cross-project catalog. */
  projectId?: string;
}

type TrackFilter = "all" | "managed" | "unmanaged" | "drifted" | "disabled";

function managedKey(item: ManagedProjectSkill) {
  return `m::${item.project_id}::${item.skill_id}`;
}

function unmanagedKey(item: UnmanagedProjectSkill) {
  return `u::${item.project_id}::${item.agent}::${item.relative_path}`;
}

export function ProjectSkillsWorkspace({ projectId }: Props) {
  const { t } = useTranslation();
  const { projects, skillGroups, refreshProjects, refreshSkillGroups } = useApp();

  const [bundles, setBundles] = useState<ProjectDualSkills[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [trackFilter, setTrackFilter] = useState<TrackFilter>("all");
  const [projectFilter, setProjectFilter] = useState<string>("all");
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Modals
  const [diffModal, setDiffModal] = useState<ProjectSkillDiff | null>(null);
  const [diffBusy, setDiffBusy] = useState(false);

  const [editDoc, setEditDoc] = useState<DualSkillDocument | null>(null);
  const [editDescription, setEditDescription] = useState("");
  const [editContent, setEditContent] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);

  const [batchDescOpen, setBatchDescOpen] = useState(false);
  const [batchDescValue, setBatchDescValue] = useState("");
  const [savingBatchDesc, setSavingBatchDesc] = useState(false);

  const [deployModal, setDeployModal] = useState<{
    mode: "deploy" | "withdraw";
    projectId: string;
    skillIds: string[];
    agents: { key: string; display_name: string }[];
  } | null>(null);
  const [deploySelectedAgents, setDeploySelectedAgents] = useState<Set<string>>(new Set());
  const [deployBusy, setDeployBusy] = useState(false);

  const [copyModal, setCopyModal] = useState<{
    sources: SkillCopySourceInput[];
    sourceNames: string[];
  } | null>(null);
  const [copyTargetProjects, setCopyTargetProjects] = useState<Set<string>>(new Set());
  const [copyPlan, setCopyPlan] = useState<SkillCopyPlanItem[]>([]);
  const [copyPlanning, setCopyPlanning] = useState(false);
  const [copyBusy, setCopyBusy] = useState(false);

  const [groupAssignOpen, setGroupAssignOpen] = useState(false);
  const [selectedGroupId, setSelectedGroupId] = useState("");
  const [newGroupName, setNewGroupName] = useState("");
  const [groupAssignBusy, setGroupAssignBusy] = useState(false);

  const [deleteConfirmItems, setDeleteConfirmItems] = useState<DualSkillItemRef[] | null>(null);

  const loadSkills = useCallback(async () => {
    setLoading(true);
    try {
      if (projectId) {
        const single = await api.getProjectDualSkills(projectId);
        setBundles([single]);
      } else {
        const all = await api.getAllProjectsDualSkills();
        setBundles(all);
      }
    } catch (err) {
      toast.error(getErrorMessage(err, t("common.error")));
    } finally {
      setLoading(false);
    }
  }, [projectId, t]);

  useEffect(() => {
    loadSkills();
  }, [loadSkills]);

  const allManaged = useMemo(() => {
    return bundles.flatMap((b) => b.managed);
  }, [bundles]);

  const allUnmanaged = useMemo(() => {
    return bundles.flatMap((b) => b.unmanaged);
  }, [bundles]);

  const agentsByProject = useMemo(() => {
    const map = new Map<string, ProjectDualSkills["agents"]>();
    for (const b of bundles) {
      map.set(b.project_id, b.agents);
    }
    return map;
  }, [bundles]);

  const filteredManaged = useMemo(() => {
    if (trackFilter === "unmanaged") return [];
    const q = query.trim().toLowerCase();
    return allManaged.filter((item) => {
      if (!projectId && projectFilter !== "all" && item.project_id !== projectFilter) return false;
      if (
        q &&
        !item.name.toLowerCase().includes(q) &&
        !item.skill_id.toLowerCase().includes(q) &&
        !(item.description ?? "").toLowerCase().includes(q) &&
        !item.project_name.toLowerCase().includes(q)
      ) {
        return false;
      }
      if (trackFilter === "drifted") {
        return item.platforms.some((p) => p.status === "outdated");
      }
      if (trackFilter === "disabled") {
        return item.platforms.some((p) => p.status === "disabled");
      }
      return true;
    });
  }, [allManaged, projectId, projectFilter, query, trackFilter]);

  const filteredUnmanaged = useMemo(() => {
    if (trackFilter === "managed" || trackFilter === "drifted") return [];
    const q = query.trim().toLowerCase();
    return allUnmanaged.filter((item) => {
      if (!projectId && projectFilter !== "all" && item.project_id !== projectFilter) return false;
      if (
        q &&
        !item.name.toLowerCase().includes(q) &&
        !item.relative_path.toLowerCase().includes(q) &&
        !(item.description ?? "").toLowerCase().includes(q) &&
        !item.agent_display_name.toLowerCase().includes(q)
      ) {
        return false;
      }
      if (trackFilter === "disabled") {
        return !item.enabled;
      }
      return true;
    });
  }, [allUnmanaged, projectId, projectFilter, query, trackFilter]);

  const selectedManagedItems = useMemo(
    () => allManaged.filter((item) => selectedKeys.has(managedKey(item))),
    [allManaged, selectedKeys]
  );

  const selectedUnmanagedItems = useMemo(
    () => allUnmanaged.filter((item) => selectedKeys.has(unmanagedKey(item))),
    [allUnmanaged, selectedKeys]
  );

  const toggleSelect = (key: string) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const clearSelection = () => setSelectedKeys(new Set());

  const refreshAll = async () => {
    await Promise.all([loadSkills(), refreshProjects(), refreshSkillGroups()]);
  };

  // Toggle *-disabled for either managed platform copy or unmanaged skill
  const handleTogglePlatformEnabled = async (
    pid: string,
    managed: boolean,
    skillId: string,
    agent: string,
    nextEnabled: boolean
  ) => {
    const k = `${pid}:${agent}:${skillId}`;
    setBusyKey(k);
    try {
      await api.toggleDualProjectSkill(pid, managed, skillId, agent, nextEnabled);
      await refreshAll();
      toast.success(nextEnabled ? t("skillsDual.enabledToast") : t("skillsDual.disabledToast"));
    } catch (err) {
      toast.error(getErrorMessage(err, t("common.error")));
    } finally {
      setBusyKey(null);
    }
  };

  const handleQuickDeploySingle = async (item: ManagedProjectSkill, agent: string) => {
    const k = `deploy:${item.project_id}:${agent}:${item.skill_id}`;
    setBusyKey(k);
    try {
      const res = await api.deployModusSkillsToPlatforms(item.project_id, [item.skill_id], [agent]);
      if (res.failed.length > 0) {
        toast.error(res.failed[0]);
      } else {
        toast.success(t("skillsDual.deployedToast"));
      }
      await refreshAll();
    } catch (err) {
      toast.error(getErrorMessage(err, t("common.error")));
    } finally {
      setBusyKey(null);
    }
  };

  const handleOpenDiff = async (item: ManagedProjectSkill, agent: string) => {
    try {
      const diff = await api.readProjectSkillDiff(item.project_id, item.skill_id, agent);
      setDiffModal(diff);
    } catch (err) {
      toast.error(getErrorMessage(err, t("common.error")));
    }
  };

  const handleDiffPushModus = async () => {
    if (!diffModal) return;
    setDiffBusy(true);
    try {
      await api.deployModusSkillsToPlatforms(
        diffModal.project_id,
        [diffModal.skill_id],
        [diffModal.agent]
      );
      toast.success(t("skillsDual.diffPushedToast"));
      setDiffModal(null);
      await refreshAll();
    } catch (err) {
      toast.error(getErrorMessage(err, t("common.error")));
    } finally {
      setDiffBusy(false);
    }
  };

  const handleDiffPullPlatform = async () => {
    if (!diffModal) return;
    setDiffBusy(true);
    try {
      await api.pullPlatformSkillToModus(
        diffModal.project_id,
        diffModal.skill_id,
        diffModal.agent
      );
      toast.success(t("skillsDual.diffPulledToast"));
      setDiffModal(null);
      await refreshAll();
    } catch (err) {
      toast.error(getErrorMessage(err, t("common.error")));
    } finally {
      setDiffBusy(false);
    }
  };

  const handleOpenEditor = async (
    pid: string,
    managed: boolean,
    skillId: string,
    agent?: string | null
  ) => {
    try {
      const doc = await api.readDualSkillDocument(pid, managed, skillId, agent);
      setEditDoc(doc);
      setEditDescription(doc.description ?? "");
      setEditContent(doc.content);
    } catch (err) {
      toast.error(getErrorMessage(err, t("common.error")));
    }
  };

  const handleSaveEditor = async () => {
    if (!editDoc) return;
    setSavingEdit(true);
    try {
      await api.saveDualSkillDocument(
        editDoc.project_id,
        editDoc.managed,
        editDoc.skill_id,
        editDoc.agent,
        editDescription,
        editContent,
        editDoc.content_hash
      );
      toast.success(t("skillsDual.docSavedToast"));
      setEditDoc(null);
      await refreshAll();
    } catch (err) {
      toast.error(getErrorMessage(err, t("common.error")));
    } finally {
      setSavingEdit(false);
    }
  };

  const handleAdoptUnmanaged = async (items: UnmanagedProjectSkill[], overwrite = false) => {
    const byProject = new Map<string, UnmanagedProjectSkill[]>();
    for (const item of items) {
      const list = byProject.get(item.project_id) ?? [];
      list.push(item);
      byProject.set(item.project_id, list);
    }
    let succeeded = 0;
    const failed: string[] = [];
    for (const [pid, list] of byProject) {
      const res = await api.adoptPlatformSkillsToModus(
        pid,
        list.map((it) => ({ agent: it.agent, relative_path: it.relative_path })),
        overwrite
      );
      succeeded += res.succeeded;
      failed.push(...res.failed);
    }
    if (failed.length > 0) {
      toast.error(failed.slice(0, 2).join("；"));
    }
    if (succeeded > 0) {
      toast.success(t("skillsDual.adoptedToast", { count: succeeded }));
      clearSelection();
      await refreshAll();
    }
  };

  const handleBatchDescriptionSave = async () => {
    const items: DualSkillItemRef[] = [
      ...selectedManagedItems.map((m) => ({
        project_id: m.project_id,
        managed: true,
        skill_id: m.skill_id,
      })),
      ...selectedUnmanagedItems.map((u) => ({
        project_id: u.project_id,
        managed: false,
        skill_id: u.relative_path,
        agent: u.agent,
      })),
    ];
    if (items.length === 0) return;
    setSavingBatchDesc(true);
    try {
      const res = await api.batchUpdateDualSkillDescriptions(items, batchDescValue);
      if (res.failed.length > 0) toast.error(res.failed[0]);
      if (res.succeeded > 0) {
        toast.success(t("skillsDual.batchDescSaved", { count: res.succeeded }));
      }
      setBatchDescOpen(false);
      setBatchDescValue("");
      clearSelection();
      await refreshAll();
    } catch (err) {
      toast.error(getErrorMessage(err, t("common.error")));
    } finally {
      setSavingBatchDesc(false);
    }
  };

  const openDeployDialog = (
    mode: "deploy" | "withdraw",
    pid: string,
    skillIds: string[]
  ) => {
    const agents = agentsByProject.get(pid) ?? [];
    setDeployModal({
      mode,
      projectId: pid,
      skillIds,
      agents: agents.map((a) => ({ key: a.key, display_name: a.display_name })),
    });
    setDeploySelectedAgents(new Set(agents.filter((a) => a.enabled).map((a) => a.key)));
  };

  const handleExecuteDeployModal = async () => {
    if (!deployModal || deploySelectedAgents.size === 0) return;
    setDeployBusy(true);
    try {
      const agents = [...deploySelectedAgents];
      const res =
        deployModal.mode === "deploy"
          ? await api.deployModusSkillsToPlatforms(deployModal.projectId, deployModal.skillIds, agents)
          : await api.withdrawPlatformSkills(deployModal.projectId, deployModal.skillIds, agents);
      if (res.failed.length > 0) toast.error(res.failed[0]);
      if (res.succeeded > 0) {
        toast.success(
          deployModal.mode === "deploy"
            ? t("skillsDual.deployedToast")
            : t("skillsDual.withdrawnToast")
        );
      }
      setDeployModal(null);
      clearSelection();
      await refreshAll();
    } catch (err) {
      toast.error(getErrorMessage(err, t("common.error")));
    } finally {
      setDeployBusy(false);
    }
  };

  const openCopyToProjectsDialog = (items: ManagedProjectSkill[]) => {
    setCopyModal({
      sources: items.map((m) => ({
        source_kind: "project_managed",
        project_id: m.project_id,
        skill_id: m.skill_id,
      })),
      sourceNames: items.map((m) => m.name),
    });
    setCopyTargetProjects(new Set());
    setCopyPlan([]);
  };

  useEffect(() => {
    if (!copyModal || copyTargetProjects.size === 0) {
      setCopyPlan([]);
      return;
    }
    let cancelled = false;
    setCopyPlanning(true);
    api
      .planCopySkillsToProjects(copyModal.sources, [...copyTargetProjects])
      .then((plan) => {
        if (!cancelled) setCopyPlan(plan);
      })
      .catch((err) => {
        if (!cancelled) toast.error(getErrorMessage(err, t("common.error")));
      })
      .finally(() => {
        if (!cancelled) setCopyPlanning(false);
      });
    return () => {
      cancelled = true;
    };
  }, [copyModal, copyTargetProjects, t]);

  const handleExecuteCopy = async () => {
    if (!copyModal || copyTargetProjects.size === 0) return;
    setCopyBusy(true);
    try {
      const res = await api.copySkillsToProjects(
        copyModal.sources,
        [...copyTargetProjects],
        null,
        null
      );
      if (res.failed.length > 0) toast.error(res.failed[0]);
      if (res.succeeded > 0) {
        toast.success(t("skillsDual.copiedToProjectsToast", { count: res.succeeded }));
      }
      setCopyModal(null);
      clearSelection();
      await refreshAll();
    } catch (err) {
      toast.error(getErrorMessage(err, t("common.error")));
    } finally {
      setCopyBusy(false);
    }
  };

  const handleAssignToGroup = async () => {
    if (selectedManagedItems.length === 0) return;
    setGroupAssignBusy(true);
    try {
      const newMembers = selectedManagedItems.map((m) => ({
        project_id: m.project_id,
        skill_id: m.skill_id,
        display_name: m.name,
      }));
      if (selectedGroupId === "__new__") {
        if (!newGroupName.trim()) return;
        await api.saveProjectSkillGroup({
          name: newGroupName.trim(),
          description: null,
          members: newMembers,
        });
      } else {
        const existing = skillGroups.find((g) => g.id === selectedGroupId);
        if (!existing) return;
        await api.saveProjectSkillGroup({
          id: existing.id,
          name: existing.name,
          description: existing.description,
          members: [...existing.members, ...newMembers],
        });
      }
      toast.success(t("skillsDual.addedToGroupToast"));
      setGroupAssignOpen(false);
      setNewGroupName("");
      clearSelection();
      await refreshAll();
    } catch (err) {
      toast.error(getErrorMessage(err, t("common.error")));
    } finally {
      setGroupAssignBusy(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteConfirmItems || deleteConfirmItems.length === 0) return;
    try {
      const res = await api.deleteDualProjectSkills(deleteConfirmItems);
      if (res.failed.length > 0) toast.error(res.failed[0]);
      if (res.succeeded > 0) {
        toast.success(t("skillsDual.deletedToast", { count: res.succeeded }));
      }
      setDeleteConfirmItems(null);
      clearSelection();
      await refreshAll();
    } catch (err) {
      toast.error(getErrorMessage(err, t("common.error")));
    }
  };

  const totalSelected = selectedManagedItems.length + selectedUnmanagedItems.length;
  const singleSelectedProjectId =
    selectedManagedItems.length > 0 &&
    selectedManagedItems.every((m) => m.project_id === selectedManagedItems[0].project_id)
      ? selectedManagedItems[0].project_id
      : null;

  const driftedCount = allManaged.filter((m) => m.platforms.some((p) => p.status === "outdated")).length;
  const disabledCount =
    allManaged.filter((m) => m.platforms.some((p) => p.status === "disabled")).length +
    allUnmanaged.filter((u) => !u.enabled).length;

  return (
    <div className="space-y-4">
      {/* Search & Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border-subtle bg-surface p-3">
        <div className="flex min-w-[220px] flex-1 items-center gap-2 rounded-lg border border-border-subtle bg-background px-3 py-1.5">
          <Search className="h-3.5 w-3.5 shrink-0 text-muted" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("skillsDual.searchPlaceholder")}
            className="w-full bg-transparent text-[13px] text-primary outline-none placeholder:text-faint"
          />
          {query && (
            <button type="button" onClick={() => setQuery("")} className="text-muted hover:text-primary">
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!projectId && (
            <select
              value={projectFilter}
              onChange={(e) => setProjectFilter(e.target.value)}
              className="rounded-lg border border-border-subtle bg-background px-2.5 py-1.5 text-[12px] text-primary outline-none"
            >
              <option value="all">{t("skillsDual.allProjects")}</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          )}

          <div className="inline-flex rounded-lg border border-border-subtle bg-bg-secondary p-0.5">
            {(
              [
                { id: "all", label: t("skillsDual.filterAll", { count: allManaged.length + allUnmanaged.length }) },
                { id: "managed", label: t("skillsDual.filterManaged", { count: allManaged.length }) },
                { id: "unmanaged", label: t("skillsDual.filterUnmanaged", { count: allUnmanaged.length }) },
                { id: "drifted", label: t("skillsDual.filterDrifted", { count: driftedCount }) },
                { id: "disabled", label: t("skillsDual.filterDisabled", { count: disabledCount }) },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setTrackFilter(f.id)}
                className={cn(
                  "rounded-md px-2.5 py-1 text-[12px] font-medium transition-all outline-none",
                  trackFilter === f.id
                    ? "bg-surface text-accent shadow-sm"
                    : "text-muted hover:text-secondary"
                )}
              >
                {f.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={loadSkills}
            className="rounded-lg border border-border-subtle bg-background p-1.5 text-muted hover:text-primary outline-none"
            title={t("common.refresh")}
          >
            <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
          </button>
        </div>
      </div>

      {/* Bulk Action Bar */}
      {totalSelected > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-accent-border bg-accent-bg px-3.5 py-2.5">
          <div className="flex items-center gap-2 text-[12px] font-medium text-primary">
            <span>{t("skillsDual.selectedCount", { count: totalSelected })}</span>
            <button
              type="button"
              onClick={clearSelection}
              className="text-muted underline hover:text-primary"
            >
              {t("skillsDual.clearSelection")}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                setBatchDescValue("");
                setBatchDescOpen(true);
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-border-subtle bg-surface px-2.5 py-1 text-[12px] text-secondary hover:bg-surface-hover"
            >
              <Pencil className="h-3.5 w-3.5" />
              {t("skillsDual.batchEditDesc")}
            </button>

            {singleSelectedProjectId && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    openDeployDialog(
                      "deploy",
                      singleSelectedProjectId,
                      selectedManagedItems.map((m) => m.skill_id)
                    )
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-border-subtle bg-surface px-2.5 py-1 text-[12px] text-secondary hover:bg-surface-hover"
                >
                  <Send className="h-3.5 w-3.5 text-accent" />
                  {t("skillsDual.batchDeploy")}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    openDeployDialog(
                      "withdraw",
                      singleSelectedProjectId,
                      selectedManagedItems.map((m) => m.skill_id)
                    )
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-border-subtle bg-surface px-2.5 py-1 text-[12px] text-secondary hover:bg-surface-hover"
                >
                  <ArrowUpFromLine className="h-3.5 w-3.5" />
                  {t("skillsDual.batchWithdraw")}
                </button>
              </>
            )}

            {selectedManagedItems.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={() => openCopyToProjectsDialog(selectedManagedItems)}
                  className="inline-flex items-center gap-1 rounded-lg border border-border-subtle bg-surface px-2.5 py-1 text-[12px] text-secondary hover:bg-surface-hover"
                >
                  <CopyPlus className="h-3.5 w-3.5" />
                  {t("skillsDual.joinProjects")}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedGroupId(skillGroups[0]?.id ?? "__new__");
                    setGroupAssignOpen(true);
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-border-subtle bg-surface px-2.5 py-1 text-[12px] text-secondary hover:bg-surface-hover"
                >
                  <Layers className="h-3.5 w-3.5" />
                  {t("skillsDual.addToGroup")}
                </button>
              </>
            )}

            {selectedUnmanagedItems.length > 0 && (
              <button
                type="button"
                onClick={() => handleAdoptUnmanaged(selectedUnmanagedItems, false)}
                className="inline-flex items-center gap-1 rounded-lg border border-accent-cta bg-accent-cta px-2.5 py-1 text-[12px] font-medium text-white shadow-sm transition-colors hover:border-accent-cta-hover hover:bg-accent-cta-hover"
              >
                <ArrowDownToLine className="h-3.5 w-3.5" />
                {t("skillsDual.batchAdopt")}
              </button>
            )}

            <button
              type="button"
              onClick={() =>
                setDeleteConfirmItems([
                  ...selectedManagedItems.map((m) => ({
                    project_id: m.project_id,
                    managed: true,
                    skill_id: m.skill_id,
                  })),
                  ...selectedUnmanagedItems.map((u) => ({
                    project_id: u.project_id,
                    managed: false,
                    skill_id: u.relative_path,
                    agent: u.agent,
                  })),
                ])
              }
              className="inline-flex items-center gap-1 rounded-lg border border-danger-border bg-danger-bg px-2.5 py-1 text-[12px] font-medium text-danger transition-opacity hover:opacity-85"
            >
              <Trash2 className="h-3.5 w-3.5" />
              {t("common.delete")}
            </button>
          </div>
        </div>
      )}

      {loading && bundles.length === 0 ? (
        <div className="py-12 text-center text-[13px] text-muted">{t("common.loading")}</div>
      ) : (
        <>
          {/* Section A: Managed Neutral Source (.modus/skills/) */}
          {trackFilter !== "unmanaged" && (
            <section className="space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Sparkles className="h-4 w-4 text-brand-purple" />
                  <h2 className="text-[14px] font-semibold text-primary">
                    {t("skillsDual.managedHeading")}
                  </h2>
                  <span className="rounded-full border border-brand-purple-border bg-brand-purple-bg px-2 py-0.5 text-[11px] font-medium text-brand-purple-text tabular-nums">
                    {filteredManaged.length}
                  </span>
                </div>
                <span className="font-mono text-[11px] text-faint">.modus/skills/</span>
              </div>

              {filteredManaged.length === 0 ? (
                <div className="rounded-xl border border-dashed border-border-subtle bg-surface px-4 py-8 text-center text-[13px] text-muted">
                  {t("skillsDual.managedEmpty")}
                </div>
              ) : (
                <div className="space-y-2">
                  {filteredManaged.map((item) => {
                    const key = managedKey(item);
                    const checked = selectedKeys.has(key);
                    return (
                      <div
                        key={key}
                        className={cn(
                          "rounded-xl border bg-surface p-3.5 shadow-card transition-all",
                          checked
                            ? "border-accent-border bg-accent-bg"
                            : "border-border-subtle hover:border-accent-border hover:shadow-card-hover"
                        )}
                      >
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="flex min-w-0 flex-1 items-start gap-2.5">
                            <button
                              type="button"
                              onClick={() => toggleSelect(key)}
                              className={cn(
                                "mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-md border",
                                checked
                                  ? "border-accent-cta bg-accent-cta text-white"
                                  : "border-border-subtle bg-background"
                              )}
                            >
                              {checked && <Check className="h-3 w-3" />}
                            </button>
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-[14px] font-semibold text-primary">
                                  {item.name}
                                </span>
                                <span className="rounded-full bg-background px-2 py-0.5 font-mono text-[11px] text-muted">
                                  {item.skill_id}
                                </span>
                                {!projectId && (
                                  <span className="rounded-full border border-border-subtle bg-bg-secondary px-2 py-0.5 text-[11px] text-tertiary">
                                    {item.project_name}
                                  </span>
                                )}
                                {item.group_ids.map((gid) => {
                                  const group = skillGroups.find((g) => g.id === gid);
                                  if (!group) return null;
                                  return (
                                    <span
                                      key={gid}
                                      className="rounded-full border border-brand-purple-border bg-brand-purple-bg px-2 py-0.5 text-[11px] font-medium text-brand-purple-text"
                                    >
                                      {group.name}
                                    </span>
                                  );
                                })}
                              </div>
                              <p className="mt-1 text-[12px] text-tertiary">
                                {item.description || t("skillsDual.noDescription")}
                              </p>
                            </div>
                          </div>

                          {/* Row Actions */}
                          <div className="flex shrink-0 items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleOpenEditor(item.project_id, true, item.skill_id)}
                              className="inline-flex items-center gap-1 rounded-lg border border-border-subtle bg-background px-2.5 py-1 text-[12px] text-secondary hover:bg-surface-hover"
                            >
                              <Pencil className="h-3 w-3" />
                              {t("common.edit")}
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                openDeployDialog("deploy", item.project_id, [item.skill_id])
                              }
                              className="inline-flex items-center gap-1 rounded-lg border border-border-subtle bg-background px-2.5 py-1 text-[12px] text-secondary hover:bg-surface-hover"
                            >
                              <Send className="h-3 w-3 text-accent" />
                              {t("skillsDual.deploy")}
                            </button>
                            <button
                              type="button"
                              onClick={() => openCopyToProjectsDialog([item])}
                              className="rounded-lg border border-border-subtle bg-background p-1.5 text-muted hover:text-primary"
                              title={t("skillsDual.joinProjects")}
                            >
                              <CopyPlus className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setDeleteConfirmItems([
                                  {
                                    project_id: item.project_id,
                                    managed: true,
                                    skill_id: item.skill_id,
                                  },
                                ])
                              }
                              className="rounded-lg border border-border-subtle bg-background p-1.5 text-muted transition-colors hover:border-danger-border hover:text-danger"
                              title={t("common.delete")}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>

                        {/* Platform Deployment Matrix with *-disabled Toggle & Diff */}
                        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-border-faint pt-2.5">
                          {item.platforms.map((pf) => {
                            const toggleBusy =
                              busyKey === `${item.project_id}:${pf.agent}:${item.skill_id}` ||
                              busyKey === `deploy:${item.project_id}:${pf.agent}:${item.skill_id}`;
                            return (
                              <div
                                key={pf.agent}
                                className={cn(
                                  "inline-flex items-center gap-2 rounded-lg border px-2.5 py-1 text-[12px]",
                                  pf.status === "in_sync"
                                    ? "border-brand-spring-border bg-brand-spring-bg text-primary"
                                    : pf.status === "outdated"
                                      ? "border-brand-orange-border bg-brand-orange-bg text-primary"
                                      : pf.status === "disabled"
                                        ? "border-brand-silver-border bg-bg-secondary text-muted"
                                        : "border-dashed border-border-subtle bg-background text-muted"
                                )}
                              >
                                <span className="font-medium">{pf.agent_display_name}</span>

                                {pf.status === "not_deployed" ? (
                                  <button
                                    type="button"
                                    disabled={toggleBusy}
                                    onClick={() => handleQuickDeploySingle(item, pf.agent)}
                                    className="rounded-md bg-surface px-1.5 py-0.5 text-[11px] font-medium text-accent transition-colors hover:bg-accent-bg"
                                  >
                                    + {t("skillsDual.deployShort")}
                                  </button>
                                ) : (
                                  <>
                                    {pf.status === "outdated" && (
                                      <button
                                        type="button"
                                        onClick={() => handleOpenDiff(item, pf.agent)}
                                        className="inline-flex items-center gap-1 rounded-full border border-brand-orange-border bg-surface px-2 py-0.5 text-[11px] font-medium text-brand-orange-text transition-colors hover:bg-brand-orange-bg"
                                      >
                                        <GitCompare className="h-3 w-3" />
                                        Diff
                                      </button>
                                    )}
                                    {pf.status === "in_sync" && (
                                      <span className="text-[11px] font-medium text-brand-spring-text">
                                        {t("skillsDual.inSyncShort")}
                                      </span>
                                    )}
                                    {pf.status === "disabled" && (
                                      <span className="text-[11px] text-muted">
                                        {t("skillsDual.disabledShort")}
                                      </span>
                                    )}
                                    <ToggleSwitch
                                      checked={pf.enabled}
                                      loading={toggleBusy}
                                      title={
                                        pf.enabled
                                          ? t("skillsDual.disablePlatformTitle")
                                          : t("skillsDual.enablePlatformTitle")
                                      }
                                      onChange={() =>
                                        handleTogglePlatformEnabled(
                                          item.project_id,
                                          true,
                                          item.skill_id,
                                          pf.agent,
                                          !pf.enabled
                                        )
                                      }
                                    />
                                  </>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {/* Section B: Unmanaged Platform-Only Skills */}
          {trackFilter !== "managed" && trackFilter !== "drifted" && (
            <section className="space-y-2.5 pt-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <FolderGit2 className="h-4 w-4 text-brand-teal" />
                  <h2 className="text-[14px] font-semibold text-primary">
                    {t("skillsDual.unmanagedHeading")}
                  </h2>
                  <span className="rounded-full border border-brand-teal-border bg-brand-teal-bg px-2 py-0.5 text-[11px] font-medium text-brand-teal-text tabular-nums">
                    {filteredUnmanaged.length}
                  </span>
                </div>
                <span className="text-[11px] text-muted">{t("skillsDual.unmanagedHint")}</span>
              </div>

              {filteredUnmanaged.length === 0 ? (
                <div className="rounded-xl border border-dashed border-border-subtle bg-surface px-4 py-6 text-center text-[12px] text-muted">
                  {t("skillsDual.unmanagedEmpty")}
                </div>
              ) : (
                <div className="space-y-2">
                  {filteredUnmanaged.map((item) => {
                    const key = unmanagedKey(item);
                    const checked = selectedKeys.has(key);
                    const toggleBusy =
                      busyKey === `${item.project_id}:${item.agent}:${item.relative_path}`;
                    return (
                      <div
                        key={key}
                        className={cn(
                          "flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-surface p-3.5 shadow-card transition-all",
                          checked
                            ? "border-accent-border bg-accent-bg"
                            : "border-border-subtle hover:border-accent-border hover:shadow-card-hover"
                        )}
                      >
                        <div className="flex min-w-0 flex-1 items-start gap-2.5">
                          <button
                            type="button"
                            onClick={() => toggleSelect(key)}
                            className={cn(
                              "mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-md border",
                              checked
                                ? "border-accent-cta bg-accent-cta text-white"
                                : "border-border-subtle bg-background"
                            )}
                          >
                            {checked && <Check className="h-3 w-3" />}
                          </button>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-[14px] font-semibold text-primary">
                                {item.name}
                              </span>
                              <span className="rounded-full border border-brand-teal-border bg-brand-teal-bg px-2 py-0.5 text-[11px] font-medium text-brand-teal-text">
                                {item.agent_display_name}
                              </span>
                              {!projectId && (
                                <span className="rounded-full border border-border-subtle bg-bg-secondary px-2 py-0.5 text-[11px] text-tertiary">
                                  {item.project_name}
                                </span>
                              )}
                              {!item.enabled && (
                                <span className="rounded-full bg-surface-hover px-2 py-0.5 text-[11px] text-muted">
                                  {t("skillsDual.disabledShort")}
                                </span>
                              )}
                              {item.has_managed_name_conflict && (
                                <span className="inline-flex items-center gap-1 rounded-full border border-brand-orange-border bg-brand-orange-bg px-2 py-0.5 text-[11px] font-medium text-brand-orange-text">
                                  <AlertTriangle className="h-3 w-3" />
                                  {t("skillsDual.nameConflictBadge")}
                                </span>
                              )}
                            </div>
                            <p className="mt-0.5 text-[12px] text-tertiary">
                              {item.description || t("skillsDual.noDescription")}
                            </p>
                            <div className="mt-0.5 truncate font-mono text-[11px] text-faint">
                              {item.relative_path}
                            </div>
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-2">
                          <ToggleSwitch
                            checked={item.enabled}
                            loading={toggleBusy}
                            title={
                              item.enabled
                                ? t("skillsDual.disablePlatformTitle")
                                : t("skillsDual.enablePlatformTitle")
                            }
                            onChange={() =>
                              handleTogglePlatformEnabled(
                                item.project_id,
                                false,
                                item.relative_path,
                                item.agent,
                                !item.enabled
                              )
                            }
                          />
                          <button
                            type="button"
                            onClick={() =>
                              handleAdoptUnmanaged([item], item.has_managed_name_conflict)
                            }
                            className="inline-flex items-center gap-1 rounded-lg border border-accent-cta bg-accent-cta px-2.5 py-1 text-[12px] font-medium text-white shadow-sm transition-colors hover:border-accent-cta-hover hover:bg-accent-cta-hover"
                          >
                            <ArrowDownToLine className="h-3.5 w-3.5" />
                            {item.has_managed_name_conflict
                              ? t("skillsDual.adoptOverwrite")
                              : t("skillsDual.adoptToModus")}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              handleOpenEditor(
                                item.project_id,
                                false,
                                item.relative_path,
                                item.agent
                              )
                            }
                            className="rounded-lg border border-border-subtle bg-background p-1.5 text-muted hover:border-accent-border hover:text-accent"
                            title={t("common.edit")}
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setDeleteConfirmItems([
                                {
                                  project_id: item.project_id,
                                  managed: false,
                                  skill_id: item.relative_path,
                                  agent: item.agent,
                                },
                              ])
                            }
                            className="rounded-lg border border-border-subtle bg-background p-1.5 text-muted transition-colors hover:border-danger-border hover:text-danger"
                            title={t("common.delete")}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}
        </>
      )}

      {/* Diff Modal */}
      {diffModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={() => setDiffModal(null)} />
          <div className="relative flex max-h-[85vh] w-full max-w-[960px] flex-col overflow-hidden rounded-xl border border-border bg-surface shadow-2xl">
            <div className="flex items-center justify-between border-b border-border-subtle bg-bg-secondary px-4 py-3">
              <div>
                <h3 className="text-[14px] font-semibold text-primary">
                  {t("skillsDual.diffTitle", {
                    skill: diffModal.skill_id,
                    agent: diffModal.agent_display_name,
                  })}
                </h3>
                <div className="mt-0.5 font-mono text-[11px] text-muted">
                  左: .modus/skills/{diffModal.skill_id} ↔ 右: {diffModal.agent_display_name}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDiffModal(null)}
                className="rounded-md p-1 text-muted hover:text-primary"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-4">
              <DocumentDiffViewer
                original={diffModal.modus_content}
                updated={diffModal.platform_content}
              />
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border-subtle bg-bg-secondary px-4 py-3">
              <button
                type="button"
                disabled={diffBusy}
                onClick={handleDiffPullPlatform}
                className="rounded-lg border border-border-subtle bg-surface px-3 py-1.5 text-[12px] font-medium text-secondary hover:bg-surface-hover disabled:opacity-50"
              >
                {t("skillsDual.pullPlatformToModus")}
              </button>
              <button
                type="button"
                disabled={diffBusy}
                onClick={handleDiffPushModus}
                className="rounded-lg border border-accent-cta bg-accent-cta px-3 py-1.5 text-[12px] font-medium text-white shadow-sm hover:border-accent-cta-hover hover:bg-accent-cta-hover disabled:opacity-50"
              >
                {t("skillsDual.pushModusToPlatform")}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Single Skill Editor Modal */}
      {editDoc && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={() => setEditDoc(null)} />
          <div className="relative flex max-h-[85vh] w-full max-w-[760px] flex-col overflow-hidden rounded-xl border border-border bg-surface shadow-2xl">
            <div className="flex items-center justify-between border-b border-border-subtle bg-bg-secondary px-4 py-3">
              <div>
                <h3 className="text-[14px] font-semibold text-primary">
                  {t("skillsDual.editSkillTitle", { name: editDoc.name })}
                </h3>
                <div className="font-mono text-[11px] text-faint">{editDoc.path}</div>
              </div>
              <button
                type="button"
                onClick={() => setEditDoc(null)}
                className="rounded-md p-1 text-muted hover:text-primary"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 space-y-3 overflow-y-auto p-4">
              <div>
                <label className="mb-1 block text-[12px] font-medium text-secondary">
                  {t("skillsDual.descriptionField")}
                </label>
                <input
                  type="text"
                  value={editDescription}
                  onChange={(e) => setEditDescription(e.target.value)}
                  className="w-full rounded-lg border border-border-subtle bg-background px-3 py-2 text-[13px] text-primary outline-none focus:border-accent-border"
                />
              </div>
              <div>
                <label className="mb-1 block text-[12px] font-medium text-secondary">
                  {editDoc.filename}
                </label>
                <textarea
                  value={editContent}
                  onChange={(e) => setEditContent(e.target.value)}
                  rows={16}
                  spellCheck={false}
                  className="w-full rounded-lg border border-border-subtle bg-background p-3 font-mono text-[12px] leading-6 text-primary outline-none focus:border-accent-border"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 border-t border-border-subtle bg-bg-secondary px-4 py-3">
              <button
                type="button"
                onClick={() => setEditDoc(null)}
                className="rounded-lg border border-border-subtle bg-surface px-3 py-1.5 text-[12px] text-secondary hover:bg-surface-hover"
              >
                {t("common.cancel")}
              </button>
              <button
                type="button"
                disabled={savingEdit}
                onClick={handleSaveEditor}
                className="rounded-lg border border-accent-cta bg-accent-cta px-3.5 py-1.5 text-[12px] font-medium text-white shadow-sm hover:border-accent-cta-hover hover:bg-accent-cta-hover disabled:opacity-50"
              >
                {savingEdit ? t("common.loading") : t("common.save")}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Batch Description Modal */}
      {batchDescOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={() => setBatchDescOpen(false)} />
          <div className="relative w-full max-w-[460px] rounded-xl border border-border bg-surface p-5 shadow-2xl">
            <h3 className="text-[14px] font-semibold text-primary">
              {t("skillsDual.batchEditDescTitle", { count: totalSelected })}
            </h3>
            <p className="mt-1 text-[12px] text-muted">{t("skillsDual.batchEditDescHint")}</p>
            <input
              type="text"
              value={batchDescValue}
              onChange={(e) => setBatchDescValue(e.target.value)}
              placeholder={t("skillsDual.descriptionPlaceholder")}
              className="mt-3 w-full rounded-lg border border-border-subtle bg-background px-3 py-2 text-[13px] text-primary outline-none focus:border-accent-border"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setBatchDescOpen(false)}
                className="rounded-lg border border-border-subtle bg-background px-3 py-1.5 text-[12px] text-secondary"
              >
                {t("common.cancel")}
              </button>
              <button
                type="button"
                disabled={savingBatchDesc || !batchDescValue.trim()}
                onClick={handleBatchDescriptionSave}
                className="rounded-lg border border-accent-cta bg-accent-cta px-3 py-1.5 text-[12px] font-medium text-white shadow-sm hover:border-accent-cta-hover hover:bg-accent-cta-hover disabled:opacity-50"
              >
                {savingBatchDesc ? t("common.loading") : t("common.save")}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Deploy / Withdraw Modal */}
      {deployModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={() => setDeployModal(null)} />
          <div className="relative w-full max-w-[460px] rounded-xl border border-border bg-surface p-5 shadow-2xl">
            <h3 className="text-[14px] font-semibold text-primary">
              {deployModal.mode === "deploy"
                ? t("skillsDual.deployModalTitle", { count: deployModal.skillIds.length })
                : t("skillsDual.withdrawModalTitle", { count: deployModal.skillIds.length })}
            </h3>
            <div className="mt-3 max-h-[240px] space-y-1.5 overflow-y-auto">
              {deployModal.agents.map((ag) => {
                const checked = deploySelectedAgents.has(ag.key);
                return (
                  <button
                    key={ag.key}
                    type="button"
                    onClick={() =>
                      setDeploySelectedAgents((prev) => {
                        const next = new Set(prev);
                        if (next.has(ag.key)) next.delete(ag.key);
                        else next.add(ag.key);
                        return next;
                      })
                    }
                    className={cn(
                      "flex w-full items-center gap-2 rounded-lg border px-3 py-2 text-left text-[13px]",
                      checked
                        ? "border-accent-border bg-accent-bg text-primary"
                        : "border-border-subtle bg-background text-tertiary"
                    )}
                  >
                    <span
                      className={cn(
                        "flex h-4 w-4 items-center justify-center rounded-md border",
                        checked ? "border-accent-cta bg-accent-cta text-white" : "border-border-subtle"
                      )}
                    >
                      {checked && <Check className="h-3 w-3" />}
                    </span>
                    <span>{ag.display_name}</span>
                  </button>
                );
              })}
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeployModal(null)}
                className="rounded-lg border border-border-subtle bg-background px-3 py-1.5 text-[12px] text-secondary"
              >
                {t("common.cancel")}
              </button>
              <button
                type="button"
                disabled={deployBusy || deploySelectedAgents.size === 0}
                onClick={handleExecuteDeployModal}
                className="rounded-lg border border-accent-cta bg-accent-cta px-3 py-1.5 text-[12px] font-medium text-white shadow-sm hover:border-accent-cta-hover hover:bg-accent-cta-hover disabled:opacity-50"
              >
                {deployBusy ? t("common.loading") : t("common.confirm")}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Copy / Join Projects Modal with Rename/Reuse Preview */}
      {copyModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={() => setCopyModal(null)} />
          <div className="relative flex max-h-[85vh] w-full max-w-[560px] flex-col overflow-hidden rounded-xl border border-border bg-surface shadow-2xl">
            <div className="flex items-center justify-between border-b border-border-subtle bg-bg-secondary px-4 py-3">
              <h3 className="text-[14px] font-semibold text-primary">
                {t("skillsDual.copyModalTitle", { count: copyModal.sources.length })}
              </h3>
              <button type="button" onClick={() => setCopyModal(null)} className="text-muted hover:text-primary">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 space-y-3 overflow-y-auto p-4">
              <div className="text-[12px] text-muted">{t("skillsDual.copySelectTargets")}</div>
              <div className="space-y-1.5">
                {projects
                  .filter((p) => !p.missing_modus)
                  .map((p) => {
                    const checked = copyTargetProjects.has(p.id);
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() =>
                          setCopyTargetProjects((prev) => {
                            const next = new Set(prev);
                            if (next.has(p.id)) next.delete(p.id);
                            else next.add(p.id);
                            return next;
                          })
                        }
                        className={cn(
                          "flex w-full items-center gap-2 rounded-lg border px-3 py-2 text-left text-[13px]",
                          checked
                            ? "border-accent-border bg-accent-bg text-primary"
                            : "border-border-subtle bg-background text-tertiary"
                        )}
                      >
                        <span
                          className={cn(
                            "flex h-4 w-4 items-center justify-center rounded-md border",
                            checked ? "border-accent-cta bg-accent-cta text-white" : "border-border-subtle"
                          )}
                        >
                          {checked && <Check className="h-3 w-3" />}
                        </span>
                        <span className="font-medium">{p.name}</span>
                        <span className="ml-auto truncate font-mono text-[11px] text-faint">
                          {p.path}
                        </span>
                      </button>
                    );
                  })}
              </div>

              {copyTargetProjects.size > 0 && (
                <div className="rounded-lg border border-border-subtle bg-background p-3">
                  <div className="text-[12px] font-medium text-secondary">
                    {t("skillsDual.copyPreviewTitle")}
                  </div>
                  {copyPlanning ? (
                    <div className="py-3 text-[12px] text-muted">{t("common.loading")}</div>
                  ) : (
                    <div className="mt-2 space-y-1.5">
                      {copyPlan.map((item, idx) => (
                        <div
                          key={`${item.target_project_id}-${item.target_skill_id}-${idx}`}
                          className="flex items-center justify-between gap-2 text-[12px]"
                        >
                          <span className="truncate font-mono text-secondary">
                            {item.target_project_name} / .modus/skills/{item.target_skill_id}
                          </span>
                          <span
                            className={cn(
                              "shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium",
                              item.action === "reuse"
                                ? "bg-surface-hover text-muted"
                                : item.action === "rename"
                                  ? "border border-brand-orange-border bg-brand-orange-bg text-brand-orange-text"
                                  : "border border-brand-spring-border bg-brand-spring-bg text-brand-spring-text"
                            )}
                          >
                            {t(`skillsDual.planAction_${item.action}`)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
            <div className="flex justify-end gap-2 border-t border-border-subtle bg-bg-secondary px-4 py-3">
              <button
                type="button"
                onClick={() => setCopyModal(null)}
                className="rounded-lg border border-border-subtle bg-surface px-3 py-1.5 text-[12px] text-secondary"
              >
                {t("common.cancel")}
              </button>
              <button
                type="button"
                disabled={copyBusy || copyTargetProjects.size === 0}
                onClick={handleExecuteCopy}
                className="rounded-lg border border-accent-cta bg-accent-cta px-3.5 py-1.5 text-[12px] font-medium text-white shadow-sm hover:border-accent-cta-hover hover:bg-accent-cta-hover disabled:opacity-50"
              >
                {copyBusy ? t("common.loading") : t("skillsDual.confirmCopy")}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Assign to Skill Group Modal */}
      {groupAssignOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={() => setGroupAssignOpen(false)} />
          <div className="relative w-full max-w-[440px] rounded-xl border border-border bg-surface p-5 shadow-2xl">
            <h3 className="text-[14px] font-semibold text-primary">
              {t("skillsDual.addToGroupTitle", { count: selectedManagedItems.length })}
            </h3>
            <select
              value={selectedGroupId}
              onChange={(e) => setSelectedGroupId(e.target.value)}
              className="mt-3 w-full rounded-lg border border-border-subtle bg-background px-3 py-2 text-[13px] text-primary outline-none"
            >
              {skillGroups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name} ({g.members.length})
                </option>
              ))}
              <option value="__new__">+ {t("skillGroups.createNew")}</option>
            </select>
            {selectedGroupId === "__new__" && (
              <input
                type="text"
                value={newGroupName}
                onChange={(e) => setNewGroupName(e.target.value)}
                placeholder={t("skillGroups.namePlaceholder")}
                className="mt-2.5 w-full rounded-lg border border-border-subtle bg-background px-3 py-2 text-[13px] text-primary outline-none"
              />
            )}
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setGroupAssignOpen(false)}
                className="rounded-lg border border-border-subtle bg-background px-3 py-1.5 text-[12px] text-secondary"
              >
                {t("common.cancel")}
              </button>
              <button
                type="button"
                disabled={groupAssignBusy || (selectedGroupId === "__new__" && !newGroupName.trim())}
                onClick={handleAssignToGroup}
                className="rounded-lg border border-accent-cta bg-accent-cta px-3 py-1.5 text-[12px] font-medium text-white shadow-sm hover:border-accent-cta-hover hover:bg-accent-cta-hover disabled:opacity-50"
              >
                {groupAssignBusy ? t("common.loading") : t("common.confirm")}
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={deleteConfirmItems !== null}
        message={t("skillsDual.deleteConfirm", { count: deleteConfirmItems?.length ?? 0 })}
        onClose={() => setDeleteConfirmItems(null)}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}
