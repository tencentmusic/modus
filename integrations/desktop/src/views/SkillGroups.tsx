import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Layers,
  Plus,
  Pencil,
  Trash2,
  Send,
  Undo2,
  Check,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { useApp } from "../context/AppContext";
import { ConfirmDialog } from "../components/ConfirmDialog";
import * as api from "../lib/tauri";
import type {
  ManagedProjectSkill,
  ProjectSkillGroup,
  SkillCopyPlanItem,
  SkillGroupMemberRef,
  SkillGroupUndoPlanItem,
} from "../lib/tauri";
import { getErrorMessage } from "../lib/error";
import { cn } from "../utils";

interface Props {
  /** Optional: when rendered inside a ProjectDetail tab, focuses actions on this project. */
  projectId?: string;
}

export function SkillGroups({ projectId }: Props) {
  const { t } = useTranslation();
  const { projects, skillGroups, refreshSkillGroups, refreshProjects } = useApp();

  const [allManaged, setAllManaged] = useState<ManagedProjectSkill[]>([]);
  const [editingGroup, setEditingGroup] = useState<{
    id?: string;
    name: string;
    description: string;
    members: SkillGroupMemberRef[];
  } | null>(null);
  const [memberSearch, setMemberSearch] = useState("");
  const [savingGroup, setSavingGroup] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<ProjectSkillGroup | null>(null);

  const [applyModal, setApplyModal] = useState<ProjectSkillGroup | null>(null);
  const [applyTargetIds, setApplyTargetIds] = useState<Set<string>>(new Set());
  const [applyPlan, setApplyPlan] = useState<SkillCopyPlanItem[]>([]);
  const [applyBusy, setApplyBusy] = useState(false);

  const [undoModal, setUndoModal] = useState<ProjectSkillGroup | null>(null);
  const [undoPlan, setUndoPlan] = useState<SkillGroupUndoPlanItem[]>([]);
  const [undoBusy, setUndoBusy] = useState(false);

  useEffect(() => {
    api
      .getAllProjectsDualSkills()
      .then((bundles) => setAllManaged(bundles.flatMap((b) => b.managed)))
      .catch(() => {});
  }, [skillGroups, projects]);

  const openCreateModal = () => {
    setEditingGroup({ id: undefined, name: "", description: "", members: [] });
    setMemberSearch("");
  };

  const openEditModal = (group: ProjectSkillGroup) => {
    setEditingGroup({
      id: group.id,
      name: group.name,
      description: group.description ?? "",
      members: [...group.members],
    });
    setMemberSearch("");
  };

  const toggleDraftMember = (skill: ManagedProjectSkill) => {
    setEditingGroup((prev) => {
      if (!prev) return prev;
      const exists = prev.members.some(
        (m) => m.project_id === skill.project_id && m.skill_id === skill.skill_id
      );
      const members = exists
        ? prev.members.filter(
            (m) => !(m.project_id === skill.project_id && m.skill_id === skill.skill_id)
          )
        : [
            ...prev.members,
            {
              project_id: skill.project_id,
              skill_id: skill.skill_id,
              display_name: skill.name,
            },
          ];
      return { ...prev, members };
    });
  };

  const handleSaveGroup = async () => {
    if (!editingGroup || !editingGroup.name.trim()) return;
    setSavingGroup(true);
    try {
      await api.saveProjectSkillGroup({
        id: editingGroup.id ?? null,
        name: editingGroup.name.trim(),
        description: editingGroup.description.trim() || null,
        members: editingGroup.members,
      });
      await refreshSkillGroups();
      setEditingGroup(null);
      toast.success(t("skillGroups.savedToast"));
    } catch (err) {
      toast.error(getErrorMessage(err, t("common.error")));
    } finally {
      setSavingGroup(false);
    }
  };

  const handleDeleteGroup = async () => {
    if (!deleteTarget) return;
    try {
      await api.deleteProjectSkillGroup(deleteTarget.id);
      await refreshSkillGroups();
      setDeleteTarget(null);
      toast.success(t("skillGroups.deletedToast"));
    } catch (err) {
      toast.error(getErrorMessage(err, t("common.error")));
    }
  };

  const openApplyDialog = (group: ProjectSkillGroup) => {
    setApplyModal(group);
    setApplyTargetIds(projectId ? new Set([projectId]) : new Set());
    setApplyPlan([]);
  };

  useEffect(() => {
    if (!applyModal || applyTargetIds.size === 0) {
      setApplyPlan([]);
      return;
    }
    let cancelled = false;
    api
      .planApplyProjectSkillGroup(applyModal.id, [...applyTargetIds])
      .then((plan) => {
        if (!cancelled) setApplyPlan(plan);
      })
      .catch((err) => {
        if (!cancelled) toast.error(getErrorMessage(err, t("common.error")));
      });
    return () => {
      cancelled = true;
    };
  }, [applyModal, applyTargetIds, t]);

  const handleConfirmApply = async () => {
    if (!applyModal || applyTargetIds.size === 0) return;
    setApplyBusy(true);
    try {
      const res = await api.applyProjectSkillGroup(applyModal.id, [...applyTargetIds], null);
      if (res.failed.length > 0) toast.error(res.failed[0]);
      if (res.succeeded > 0) {
        toast.success(t("skillGroups.appliedToast", { count: res.succeeded }));
      }
      setApplyModal(null);
      await Promise.all([refreshProjects(), refreshSkillGroups()]);
    } catch (err) {
      toast.error(getErrorMessage(err, t("common.error")));
    } finally {
      setApplyBusy(false);
    }
  };

  const openUndoDialog = async (group: ProjectSkillGroup) => {
    setUndoModal(group);
    setUndoPlan([]);
    try {
      const plan = await api.planUndoProjectSkillGroup(
        group.id,
        projectId ? [projectId] : null
      );
      setUndoPlan(plan);
    } catch (err) {
      toast.error(getErrorMessage(err, t("common.error")));
    }
  };

  const handleConfirmUndo = async () => {
    if (!undoModal) return;
    setUndoBusy(true);
    try {
      const res = await api.undoProjectSkillGroup(
        undoModal.id,
        projectId ? [projectId] : null
      );
      if (res.failed.length > 0) toast.error(res.failed[0]);
      if (res.succeeded > 0) {
        toast.success(t("skillGroups.undoneToast", { count: res.succeeded }));
      }
      setUndoModal(null);
      await Promise.all([refreshProjects(), refreshSkillGroups()]);
    } catch (err) {
      toast.error(getErrorMessage(err, t("common.error")));
    } finally {
      setUndoBusy(false);
    }
  };

  const selectableSkills = useMemo(() => {
    const q = memberSearch.trim().toLowerCase();
    return allManaged.filter(
      (s) =>
        !q ||
        s.name.toLowerCase().includes(q) ||
        s.skill_id.toLowerCase().includes(q) ||
        s.project_name.toLowerCase().includes(q)
    );
  }, [allManaged, memberSearch]);

  return (
    <div className="space-y-4 pb-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[17px] font-semibold tracking-tight text-primary">
            {t("skillGroups.title")}
          </h1>
          <p className="mt-1 text-[13px] text-muted">{t("skillGroups.subtitle")}</p>
        </div>
        <button
          type="button"
          onClick={openCreateModal}
          className="inline-flex items-center gap-1.5 rounded-lg border border-accent-cta bg-accent-cta px-3 py-1.5 text-[13px] font-medium text-white shadow-sm transition-colors hover:border-accent-cta-hover hover:bg-accent-cta-hover"
        >
          <Plus className="h-4 w-4" />
          {t("skillGroups.createNew")}
        </button>
      </div>

      {skillGroups.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border-subtle bg-surface px-6 py-12 text-center">
          <Layers className="mx-auto h-8 w-8 text-faint" />
          <div className="mt-3 text-[14px] font-medium text-primary">
            {t("skillGroups.emptyTitle")}
          </div>
          <p className="mx-auto mt-1 max-w-[440px] text-[13px] text-muted">
            {t("skillGroups.emptyDesc")}
          </p>
          <button
            type="button"
            onClick={openCreateModal}
            className="mt-4 inline-flex items-center gap-1.5 rounded-lg border border-accent-cta bg-accent-cta px-3.5 py-1.5 text-[13px] font-medium text-white shadow-sm transition-colors hover:border-accent-cta-hover hover:bg-accent-cta-hover"
          >
            <Plus className="h-4 w-4" />
            {t("skillGroups.createNew")}
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {skillGroups.map((group) => (
            <div
              key={group.id}
              className="flex flex-col rounded-xl border border-border-subtle bg-surface p-4 shadow-card transition-all hover:border-accent-border hover:shadow-card-hover"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <h2 className="truncate text-[14px] font-semibold text-primary">
                      {group.name}
                    </h2>
                    <span className="rounded-full border border-brand-purple-border bg-brand-purple-bg px-2 py-0.5 text-[11px] font-medium text-brand-purple-text">
                      {t("skillGroups.memberCount", { count: group.members.length })}
                    </span>
                  </div>
                  {group.description && (
                    <p className="mt-1 text-[12px] text-muted">{group.description}</p>
                  )}
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => openEditModal(group)}
                    className="rounded-md p-1.5 text-muted transition-colors hover:bg-surface-hover hover:text-accent"
                    title={t("common.edit")}
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeleteTarget(group)}
                    className="rounded-md p-1.5 text-muted transition-colors hover:bg-surface-hover hover:text-danger"
                    title={t("common.delete")}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              <div className="mt-3 flex flex-wrap gap-1.5">
                {group.members.length === 0 ? (
                  <span className="text-[12px] text-faint">{t("skillGroups.noMembers")}</span>
                ) : (
                  group.members.map((m) => (
                    <span
                      key={`${m.project_id}::${m.skill_id}`}
                      className="rounded-full border border-border-subtle bg-background px-2.5 py-0.5 font-mono text-[11px] text-secondary"
                    >
                      {m.display_name || m.skill_id}
                    </span>
                  ))
                )}
              </div>

              <div className="mt-4 flex items-center justify-end gap-2 border-t border-border-faint pt-3">
                <button
                  type="button"
                  onClick={() => openUndoDialog(group)}
                  className="inline-flex items-center gap-1 rounded-lg border border-border-subtle bg-background px-2.5 py-1 text-[12px] text-secondary transition-colors hover:border-accent-border hover:bg-surface-hover"
                >
                  <Undo2 className="h-3.5 w-3.5" />
                  {t("skillGroups.safeUndo")}
                </button>
                <button
                  type="button"
                  disabled={group.members.length === 0}
                  onClick={() => openApplyDialog(group)}
                  className="inline-flex items-center gap-1 rounded-lg border border-accent-cta bg-accent-cta px-3 py-1 text-[12px] font-medium text-white shadow-sm transition-colors hover:border-accent-cta-hover hover:bg-accent-cta-hover disabled:opacity-50"
                >
                  <Send className="h-3.5 w-3.5" />
                  {projectId ? t("skillGroups.applyToThisProject") : t("skillGroups.applyToProjects")}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Create / Edit Group Modal */}
      {editingGroup && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={() => setEditingGroup(null)} />
          <div className="relative flex max-h-[85vh] w-full max-w-[600px] flex-col overflow-hidden rounded-xl border border-border bg-surface shadow-2xl">
            <div className="flex items-center justify-between border-b border-border-subtle bg-bg-secondary px-4 py-3">
              <h3 className="text-[14px] font-semibold text-primary">
                {editingGroup.id ? t("skillGroups.editTitle") : t("skillGroups.createNew")}
              </h3>
              <button type="button" onClick={() => setEditingGroup(null)} className="text-muted hover:text-primary">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 space-y-3 overflow-y-auto p-4">
              <input
                type="text"
                value={editingGroup.name}
                onChange={(e) => setEditingGroup({ ...editingGroup, name: e.target.value })}
                placeholder={t("skillGroups.namePlaceholder")}
                className="w-full rounded-lg border border-border-subtle bg-background px-3 py-2 text-[13px] text-primary outline-none focus:border-accent-border"
              />
              <input
                type="text"
                value={editingGroup.description}
                onChange={(e) =>
                  setEditingGroup({ ...editingGroup, description: e.target.value })
                }
                placeholder={t("skillGroups.descPlaceholder")}
                className="w-full rounded-lg border border-border-subtle bg-background px-3 py-2 text-[13px] text-primary outline-none focus:border-accent-border"
              />

              <div className="pt-1">
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="text-[12px] font-medium text-secondary">
                    {t("skillGroups.pickMembers", { count: editingGroup.members.length })}
                  </span>
                </div>
                <input
                  type="text"
                  value={memberSearch}
                  onChange={(e) => setMemberSearch(e.target.value)}
                  placeholder={t("skillsDual.searchPlaceholder")}
                  className="mb-2 w-full rounded-lg border border-border-subtle bg-background px-3 py-1.5 text-[12px] text-primary outline-none"
                />
                <div className="max-h-[260px] space-y-1 overflow-y-auto">
                  {selectableSkills.map((skill) => {
                    const selected = editingGroup.members.some(
                      (m) => m.project_id === skill.project_id && m.skill_id === skill.skill_id
                    );
                    return (
                      <button
                        key={`${skill.project_id}::${skill.skill_id}`}
                        type="button"
                        onClick={() => toggleDraftMember(skill)}
                        className={cn(
                          "flex w-full items-center gap-2 rounded-lg border px-3 py-2 text-left text-[12px]",
                          selected
                            ? "border-accent-border bg-accent-bg text-primary"
                            : "border-border-subtle bg-background text-tertiary"
                        )}
                      >
                        <span
                          className={cn(
                            "flex h-4 w-4 shrink-0 items-center justify-center rounded-md border",
                            selected
                              ? "border-accent-cta bg-accent-cta text-white"
                              : "border-border-subtle"
                          )}
                        >
                          {selected && <Check className="h-3 w-3" />}
                        </span>
                        <span className="font-medium">{skill.name}</span>
                        <span className="ml-auto rounded-full bg-surface px-2 py-0.5 text-[11px] text-muted">
                          {skill.project_name}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-2 border-t border-border-subtle bg-bg-secondary px-4 py-3">
              <button
                type="button"
                onClick={() => setEditingGroup(null)}
                className="rounded-lg border border-border-subtle bg-surface px-3 py-1.5 text-[12px] text-secondary"
              >
                {t("common.cancel")}
              </button>
              <button
                type="button"
                disabled={savingGroup || !editingGroup.name.trim()}
                onClick={handleSaveGroup}
                className="rounded-lg border border-accent-cta bg-accent-cta px-3.5 py-1.5 text-[12px] font-medium text-white shadow-sm hover:border-accent-cta-hover hover:bg-accent-cta-hover disabled:opacity-50"
              >
                {savingGroup ? t("common.loading") : t("common.save")}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Apply Group Modal */}
      {applyModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={() => setApplyModal(null)} />
          <div className="relative flex max-h-[85vh] w-full max-w-[540px] flex-col overflow-hidden rounded-xl border border-border bg-surface shadow-2xl">
            <div className="flex items-center justify-between border-b border-border-subtle bg-bg-secondary px-4 py-3">
              <h3 className="text-[14px] font-semibold text-primary">
                {t("skillGroups.applyTitle", { name: applyModal.name })}
              </h3>
              <button type="button" onClick={() => setApplyModal(null)} className="text-muted hover:text-primary">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 space-y-3 overflow-y-auto p-4">
              <div className="space-y-1.5">
                {projects
                  .filter((p) => !p.missing_modus)
                  .map((p) => {
                    const checked = applyTargetIds.has(p.id);
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() =>
                          setApplyTargetIds((prev) => {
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
                      </button>
                    );
                  })}
              </div>

              {applyPlan.length > 0 && (
                <div className="rounded-lg border border-border-subtle bg-background p-3">
                  <div className="text-[12px] font-medium text-secondary">
                    {t("skillsDual.copyPreviewTitle")}
                  </div>
                  <div className="mt-2 space-y-1">
                    {applyPlan.map((item, i) => (
                      <div key={i} className="flex items-center justify-between gap-2 text-[12px]">
                        <span className="truncate font-mono text-secondary">
                          {item.target_project_name} / {item.target_skill_id}
                        </span>
                        <span className="rounded-full bg-surface-hover px-2 py-0.5 text-[11px] text-muted">
                          {t(`skillsDual.planAction_${item.action}`)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
            <div className="flex justify-end gap-2 border-t border-border-subtle bg-bg-secondary px-4 py-3">
              <button
                type="button"
                onClick={() => setApplyModal(null)}
                className="rounded-lg border border-border-subtle bg-surface px-3 py-1.5 text-[12px] text-secondary"
              >
                {t("common.cancel")}
              </button>
              <button
                type="button"
                disabled={applyBusy || applyTargetIds.size === 0}
                onClick={handleConfirmApply}
                className="rounded-lg border border-accent-cta bg-accent-cta px-3.5 py-1.5 text-[12px] font-medium text-white shadow-sm hover:border-accent-cta-hover hover:bg-accent-cta-hover disabled:opacity-50"
              >
                {applyBusy ? t("common.loading") : t("common.confirm")}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Owner-Tracked Safe Undo Modal */}
      {undoModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={() => setUndoModal(null)} />
          <div className="relative flex max-h-[85vh] w-full max-w-[520px] flex-col overflow-hidden rounded-xl border border-border bg-surface shadow-2xl">
            <div className="flex items-center justify-between border-b border-border-subtle bg-bg-secondary px-4 py-3">
              <h3 className="text-[14px] font-semibold text-primary">
                {t("skillGroups.undoTitle", { name: undoModal.name })}
              </h3>
              <button type="button" onClick={() => setUndoModal(null)} className="text-muted hover:text-primary">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-4">
              {undoPlan.length === 0 ? (
                <div className="py-6 text-center text-[13px] text-muted">
                  {t("skillGroups.undoEmpty")}
                </div>
              ) : (
                <div className="space-y-2">
                  <p className="text-[12px] text-muted">{t("skillGroups.undoHint")}</p>
                  {undoPlan.map((item, idx) => (
                    <div
                      key={`${item.project_id}-${item.skill_id}-${idx}`}
                      className="flex items-center justify-between gap-2 rounded-lg border border-border-subtle bg-background px-3 py-2 text-[12px]"
                    >
                      <span className="truncate font-mono text-secondary">
                        {item.project_name} / {item.skill_id}
                      </span>
                      <span
                        className={cn(
                          "shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium",
                          item.action === "remove"
                            ? "border border-danger-border bg-danger-bg text-danger"
                            : "bg-surface-hover text-muted"
                        )}
                      >
                        {t(`skillGroups.undoAction_${item.action}`)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div className="flex justify-end gap-2 border-t border-border-subtle bg-bg-secondary px-4 py-3">
              <button
                type="button"
                onClick={() => setUndoModal(null)}
                className="rounded-lg border border-border-subtle bg-surface px-3 py-1.5 text-[12px] text-secondary"
              >
                {t("common.cancel")}
              </button>
              <button
                type="button"
                disabled={undoBusy || undoPlan.length === 0}
                onClick={handleConfirmUndo}
                className="rounded-lg border border-danger-border bg-danger px-3.5 py-1.5 text-[12px] font-medium text-white shadow-sm hover:opacity-90 disabled:opacity-50"
              >
                {undoBusy ? t("common.loading") : t("skillGroups.confirmUndo")}
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={deleteTarget !== null}
        message={t("skillGroups.deleteConfirm", { name: deleteTarget?.name ?? "" })}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDeleteGroup}
      />
    </div>
  );
}
