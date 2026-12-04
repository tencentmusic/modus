import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Search,
  Download,
  FolderOpen,
  GitBranch,
  Check,
  Trash2,
  ArrowRight,
  Loader2,
  Package,
} from "lucide-react";
import { open as dialogOpen } from "@tauri-apps/plugin-dialog";
import { toast } from "sonner";
import { useApp } from "../context/AppContext";
import * as api from "../lib/tauri";
import type {
  GitPreviewResult,
  SkillCopyPlanItem,
  SkillsShSkill,
} from "../lib/tauri";
import { getErrorMessage } from "../lib/error";
import { cn } from "../utils";

type SourceTab = "market" | "local" | "git";

export function InstallSkills() {
  const { t } = useTranslation();
  const { managedSkills, projects, refreshManagedSkills, refreshProjects } = useApp();

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [sourceTab, setSourceTab] = useState<SourceTab>("market");

  // Step 1: Market
  const [marketBoard, setMarketBoard] = useState<"all-time" | "trending" | "hot">("all-time");
  const [marketQuery, setMarketQuery] = useState("");
  const [marketItems, setMarketItems] = useState<SkillsShSkill[]>([]);
  const [marketLoading, setMarketLoading] = useState(false);
  const [installingId, setInstallingId] = useState<string | null>(null);

  // Step 1: Git
  const [gitUrl, setGitUrl] = useState("");
  const [gitPreview, setGitPreview] = useState<GitPreviewResult | null>(null);
  const [gitSelectedPaths, setGitSelectedPaths] = useState<Set<string>>(new Set());
  const [gitLoading, setGitLoading] = useState(false);

  // Step 2: Staged skills selection
  const [selectedStagedIds, setSelectedStagedIds] = useState<Set<string>>(new Set());
  const [stagedSearch, setStagedSearch] = useState("");

  // Step 3: Target Modus projects & preview
  const [targetProjectIds, setTargetProjectIds] = useState<Set<string>>(new Set());
  const [copyPlan, setCopyPlan] = useState<SkillCopyPlanItem[]>([]);
  const [planning, setPlanning] = useState(false);
  const [writing, setWriting] = useState(false);

  // Fetch skills.sh market list
  useEffect(() => {
    if (step !== 1 || sourceTab !== "market") return;
    let cancelled = false;
    setMarketLoading(true);
    const trimmed = marketQuery.trim();
    const timer = setTimeout(() => {
      const req = trimmed
        ? api.searchSkillssh(trimmed, 30)
        : api.fetchLeaderboard(marketBoard);
      req
        .then((res) => {
          if (!cancelled) setMarketItems(res);
        })
        .catch((err) => {
          if (!cancelled) toast.error(getErrorMessage(err, t("common.error")));
        })
        .finally(() => {
          if (!cancelled) setMarketLoading(false);
        });
    }, trimmed ? 260 : 0);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [step, sourceTab, marketBoard, marketQuery, t]);

  const handleDownloadFromMarket = async (skill: SkillsShSkill) => {
    setInstallingId(skill.id);
    const toastId = toast.loading(t("installWizard.downloading", { name: skill.name || skill.skill_id }));
    try {
      await api.installFromSkillssh(skill.source, skill.skill_id);
      await refreshManagedSkills();
      toast.success(t("installWizard.stagedSuccess", { name: skill.name || skill.skill_id }), {
        id: toastId,
      });
    } catch (err) {
      toast.error(getErrorMessage(err, t("common.error")), { id: toastId });
    } finally {
      setInstallingId(null);
    }
  };

  const handleImportLocalFolder = async () => {
    const dir = await dialogOpen({ directory: true, multiple: false });
    if (!dir) return;
    const toastId = toast.loading(t("common.loading"));
    try {
      const res = await api.installLocal(dir as string);
      await refreshManagedSkills();
      setSelectedStagedIds((prev) => new Set(prev).add(res.skill_id));
      toast.success(t("installWizard.stagedSuccess", { name: res.name }), { id: toastId });
    } catch (err) {
      toast.error(getErrorMessage(err, t("common.error")), { id: toastId });
    }
  };

  const handleBatchImportFolder = async () => {
    const dir = await dialogOpen({ directory: true, multiple: false });
    if (!dir) return;
    const toastId = toast.loading(t("common.loading"));
    try {
      const res = await api.batchImportFolder(dir as string);
      await refreshManagedSkills();
      toast.success(
        t("install.local.batchSuccess", { imported: res.imported, skipped: res.skipped }),
        { id: toastId }
      );
    } catch (err) {
      toast.error(getErrorMessage(err, t("common.error")), { id: toastId });
    }
  };

  const handlePreviewGit = async () => {
    if (!gitUrl.trim()) return;
    setGitLoading(true);
    try {
      const preview = await api.previewGitInstall(gitUrl.trim());
      setGitPreview(preview);
      setGitSelectedPaths(new Set(preview.skills.map((s) => s.rel_path)));
    } catch (err) {
      toast.error(getErrorMessage(err, t("common.error")));
    } finally {
      setGitLoading(false);
    }
  };

  const handleConfirmGit = async () => {
    if (!gitPreview || gitSelectedPaths.size === 0) return;
    setGitLoading(true);
    try {
      const items = gitPreview.skills
        .filter((s) => gitSelectedPaths.has(s.rel_path))
        .map((s) => ({ rel_path: s.rel_path, name: s.name }));
      await api.confirmGitInstall(gitUrl.trim(), gitPreview.temp_dir, items);
      setGitPreview(null);
      setGitUrl("");
      await refreshManagedSkills();
      toast.success(t("installWizard.gitStagedSuccess", { count: items.length }));
      setStep(2);
    } catch (err) {
      toast.error(getErrorMessage(err, t("common.error")));
    } finally {
      setGitLoading(false);
    }
  };

  const handleDeleteStaged = async (skillId: string) => {
    try {
      await api.deleteManagedSkill(skillId);
      setSelectedStagedIds((prev) => {
        const next = new Set(prev);
        next.delete(skillId);
        return next;
      });
      await refreshManagedSkills();
    } catch (err) {
      toast.error(getErrorMessage(err, t("common.error")));
    }
  };

  const filteredStaged = useMemo(() => {
    const q = stagedSearch.trim().toLowerCase();
    return managedSkills.filter(
      (s) =>
        !q ||
        s.name.toLowerCase().includes(q) ||
        (s.description ?? "").toLowerCase().includes(q)
    );
  }, [managedSkills, stagedSearch]);

  // Step 3 dry-run preview
  useEffect(() => {
    if (step !== 3 || selectedStagedIds.size === 0 || targetProjectIds.size === 0) {
      setCopyPlan([]);
      return;
    }
    let cancelled = false;
    setPlanning(true);
    const sources = [...selectedStagedIds].map((skill_id) => ({
      source_kind: "staged_center" as const,
      skill_id,
    }));
    api
      .planCopySkillsToProjects(sources, [...targetProjectIds])
      .then((plan) => {
        if (!cancelled) setCopyPlan(plan);
      })
      .catch((err) => {
        if (!cancelled) toast.error(getErrorMessage(err, t("common.error")));
      })
      .finally(() => {
        if (!cancelled) setPlanning(false);
      });
    return () => {
      cancelled = true;
    };
  }, [step, selectedStagedIds, targetProjectIds, t]);

  const handleWriteToProjects = async () => {
    if (selectedStagedIds.size === 0 || targetProjectIds.size === 0) return;
    setWriting(true);
    try {
      const sources = [...selectedStagedIds].map((skill_id) => ({
        source_kind: "staged_center" as const,
        skill_id,
      }));
      const res = await api.copySkillsToProjects(sources, [...targetProjectIds], null, null);
      if (res.failed.length > 0) toast.error(res.failed[0]);
      if (res.succeeded > 0) {
        toast.success(t("installWizard.writtenToast", { count: res.succeeded }));
      }
      await refreshProjects();
    } catch (err) {
      toast.error(getErrorMessage(err, t("common.error")));
    } finally {
      setWriting(false);
    }
  };

  const eligibleProjects = projects.filter((p) => !p.missing_modus);

  return (
    <div className="space-y-5 pb-6">
      <div>
        <h1 className="text-[17px] font-semibold tracking-tight text-primary">
          {t("installWizard.title")}
        </h1>
        <p className="mt-1 text-[13px] text-muted">{t("installWizard.subtitle")}</p>
      </div>

      {/* 3-Step Indicator */}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        {(
          [
            { n: 1, title: t("installWizard.step1Title"), desc: t("installWizard.step1Desc") },
            {
              n: 2,
              title: t("installWizard.step2Title", { count: managedSkills.length }),
              desc: t("installWizard.step2Desc"),
            },
            {
              n: 3,
              title: t("installWizard.step3Title", { count: selectedStagedIds.size }),
              desc: t("installWizard.step3Desc"),
            },
          ] as const
        ).map((s) => (
          <button
            key={s.n}
            type="button"
            onClick={() => setStep(s.n)}
            className={cn(
              "flex items-start gap-2.5 rounded-xl border p-3 text-left shadow-card transition-all outline-none",
              step === s.n
                ? "border-accent-border bg-accent-bg text-primary"
                : "border-border-subtle bg-surface text-tertiary hover:border-accent-border"
            )}
          >
            <span
              className={cn(
                "flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[12px] font-semibold",
                step === s.n ? "bg-accent-cta text-white shadow-sm" : "bg-bg-secondary text-muted"
              )}
            >
              {s.n}
            </span>
            <div className="min-w-0">
              <div className={cn("truncate text-[13px] font-semibold", step === s.n ? "text-accent" : "text-primary")}>
                {s.title}
              </div>
              <div className="mt-0.5 text-[11px] text-muted">{s.desc}</div>
            </div>
          </button>
        ))}
      </div>

      {/* STEP 1: Acquire into Staging */}
      {step === 1 && (
        <div className="space-y-4 rounded-xl border border-border-subtle bg-surface p-4 shadow-card">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex rounded-lg border border-border-subtle bg-bg-secondary p-0.5">
              {(
                [
                  { id: "market", label: "skills.sh" },
                  { id: "local", label: t("installWizard.sourceLocal") },
                  { id: "git", label: t("installWizard.sourceGit") },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setSourceTab(tab.id)}
                  className={cn(
                    "rounded-md px-3 py-1.5 text-[12px] font-medium transition-all outline-none",
                    sourceTab === tab.id
                      ? "bg-surface text-accent shadow-sm"
                      : "text-muted hover:text-secondary"
                  )}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setStep(2)}
              className="inline-flex items-center gap-1 rounded-lg border border-border-subtle bg-background px-3 py-1.5 text-[12px] font-medium text-secondary hover:bg-surface-hover"
            >
              {t("installWizard.goToStaging", { count: managedSkills.length })}
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>

          {sourceTab === "market" && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex min-w-[240px] flex-1 items-center gap-2 rounded-lg border border-border-subtle bg-background px-3 py-1.5">
                  <Search className="h-3.5 w-3.5 text-muted" />
                  <input
                    type="text"
                    value={marketQuery}
                    onChange={(e) => setMarketQuery(e.target.value)}
                    placeholder={t("installWizard.marketSearchPlaceholder")}
                    className="w-full bg-transparent text-[13px] text-primary outline-none"
                  />
                </div>
                <div className="inline-flex rounded-lg border border-border-subtle bg-bg-secondary p-0.5">
                  {(["all-time", "trending", "hot"] as const).map((b) => (
                    <button
                      key={b}
                      type="button"
                      onClick={() => setMarketBoard(b)}
                      className={cn(
                        "rounded-md px-2.5 py-1 text-[12px] font-medium transition-all",
                        marketBoard === b ? "bg-surface text-accent shadow-sm" : "text-muted hover:text-secondary"
                      )}
                    >
                      {b}
                    </button>
                  ))}
                </div>
              </div>

              {marketLoading ? (
                <div className="flex items-center justify-center gap-2 py-10 text-[13px] text-muted">
                  <Loader2 className="h-4 w-4 animate-spin text-accent" />
                  {t("common.loading")}
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
                  {marketItems.slice(0, 24).map((item) => (
                    <div
                      key={item.id}
                      className="flex items-center justify-between gap-3 rounded-lg border border-border-subtle bg-background p-3 transition-colors hover:border-accent-border"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[13px] font-semibold text-primary">
                          {item.name || item.skill_id}
                        </div>
                        <div className="truncate font-mono text-[11px] text-faint">
                          {item.source} · {item.installs.toLocaleString()}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={installingId === item.id}
                        onClick={() => handleDownloadFromMarket(item)}
                        className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-accent-cta bg-accent-cta px-2.5 py-1 text-[12px] font-medium text-white shadow-sm transition-colors hover:border-accent-cta-hover hover:bg-accent-cta-hover disabled:opacity-50"
                      >
                        <Download className="h-3.5 w-3.5" />
                        {installingId === item.id ? t("common.loading") : t("installWizard.downloadStage")}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {sourceTab === "local" && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <button
                type="button"
                onClick={handleImportLocalFolder}
                className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border-subtle bg-background p-6 text-center transition-colors hover:border-accent-border hover:bg-accent-bg"
              >
                <FolderOpen className="h-6 w-6 text-accent" />
                <div className="text-[13px] font-medium text-primary">
                  {t("installWizard.importSingleLocal")}
                </div>
                <div className="text-[12px] text-muted">{t("installWizard.importSingleLocalDesc")}</div>
              </button>
              <button
                type="button"
                onClick={handleBatchImportFolder}
                className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border-subtle bg-background p-6 text-center transition-colors hover:border-brand-purple-border hover:bg-brand-purple-bg"
              >
                <Package className="h-6 w-6 text-brand-purple" />
                <div className="text-[13px] font-medium text-primary">
                  {t("installWizard.importBatchLocal")}
                </div>
                <div className="text-[12px] text-muted">{t("installWizard.importBatchLocalDesc")}</div>
              </button>
            </div>
          )}

          {sourceTab === "git" && (
            <div className="space-y-3">
              <div className="flex gap-2">
                <input
                  type="text"
                  value={gitUrl}
                  onChange={(e) => setGitUrl(e.target.value)}
                  placeholder="https://github.com/owner/repo"
                  className="flex-1 rounded-lg border border-border-subtle bg-background px-3 py-2 font-mono text-[12px] text-primary outline-none focus:border-accent-border"
                />
                <button
                  type="button"
                  disabled={gitLoading || !gitUrl.trim()}
                  onClick={handlePreviewGit}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-accent-cta bg-accent-cta px-3.5 py-2 text-[12px] font-medium text-white shadow-sm hover:border-accent-cta-hover hover:bg-accent-cta-hover disabled:opacity-50"
                >
                  <GitBranch className="h-3.5 w-3.5" />
                  {gitLoading ? t("common.loading") : t("installWizard.previewGit")}
                </button>
              </div>

              {gitPreview && (
                <div className="space-y-2 rounded-lg border border-border-subtle bg-background p-3">
                  <div className="text-[12px] font-medium text-secondary">
                    {t("installWizard.gitFoundSkills", { count: gitPreview.skills.length })}
                  </div>
                  <div className="max-h-[220px] space-y-1 overflow-y-auto">
                    {gitPreview.skills.map((s) => {
                      const checked = gitSelectedPaths.has(s.rel_path);
                      return (
                        <button
                          key={s.rel_path}
                          type="button"
                          onClick={() =>
                            setGitSelectedPaths((prev) => {
                              const next = new Set(prev);
                              if (next.has(s.rel_path)) next.delete(s.rel_path);
                              else next.add(s.rel_path);
                              return next;
                            })
                          }
                          className={cn(
                            "flex w-full items-center gap-2 rounded-lg border px-3 py-2 text-left text-[12px]",
                            checked
                              ? "border-accent-border bg-accent-bg text-primary"
                              : "border-border-subtle bg-surface text-tertiary"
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
                          <span className="font-medium">{s.name}</span>
                          <span className="ml-auto font-mono text-[11px] text-faint">{s.rel_path}</span>
                        </button>
                      );
                    })}
                  </div>
                  <div className="flex justify-end gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => {
                        api.cancelGitPreview(gitPreview.temp_dir).catch(() => {});
                        setGitPreview(null);
                      }}
                      className="rounded-lg border border-border-subtle bg-surface px-3 py-1 text-[12px] text-secondary"
                    >
                      {t("common.cancel")}
                    </button>
                    <button
                      type="button"
                      disabled={gitLoading || gitSelectedPaths.size === 0}
                      onClick={handleConfirmGit}
                      className="rounded-lg border border-accent-cta bg-accent-cta px-3 py-1 text-[12px] font-medium text-white shadow-sm hover:border-accent-cta-hover hover:bg-accent-cta-hover disabled:opacity-50"
                    >
                      {t("installWizard.downloadSelectedToStage", { count: gitSelectedPaths.size })}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* STEP 2: Pick from Downloaded Staging */}
      {step === 2 && (
        <div className="space-y-3 rounded-xl border border-border-subtle bg-surface p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-[220px] flex-1 items-center gap-2 rounded-lg border border-border-subtle bg-background px-3 py-1.5">
              <Search className="h-3.5 w-3.5 text-muted" />
              <input
                type="text"
                value={stagedSearch}
                onChange={(e) => setStagedSearch(e.target.value)}
                placeholder={t("installWizard.stagingSearchPlaceholder")}
                className="w-full bg-transparent text-[13px] text-primary outline-none"
              />
            </div>
            <button
              type="button"
              disabled={selectedStagedIds.size === 0}
              onClick={() => setStep(3)}
              className="inline-flex items-center gap-1 rounded-lg border border-accent-cta bg-accent-cta px-3 py-1.5 text-[12px] font-medium text-white shadow-sm hover:border-accent-cta-hover hover:bg-accent-cta-hover disabled:opacity-50"
            >
              {t("installWizard.nextChooseProjects", { count: selectedStagedIds.size })}
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>

          {filteredStaged.length === 0 ? (
            <div className="py-10 text-center text-[13px] text-muted">
              {t("installWizard.stagingEmpty")}
            </div>
          ) : (
            <div className="space-y-1.5">
              {filteredStaged.map((skill) => {
                const checked = selectedStagedIds.has(skill.id);
                return (
                  <div
                    key={skill.id}
                    className={cn(
                      "flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5",
                      checked
                        ? "border-accent-border bg-accent-bg"
                        : "border-border-subtle bg-background"
                    )}
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedStagedIds((prev) => {
                          const next = new Set(prev);
                          if (next.has(skill.id)) next.delete(skill.id);
                          else next.add(skill.id);
                          return next;
                        })
                      }
                      className="flex min-w-0 flex-1 items-start gap-2.5 text-left outline-none"
                    >
                      <span
                        className={cn(
                          "mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-md border",
                          checked
                            ? "border-accent-cta bg-accent-cta text-white"
                            : "border-border-subtle bg-surface"
                        )}
                      >
                        {checked && <Check className="h-3 w-3" />}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[13px] font-medium text-primary">
                          {skill.name}
                        </div>
                        <div className="truncate text-[12px] text-muted">
                          {skill.description || skill.source_ref || skill.source_type}
                        </div>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteStaged(skill.id)}
                      className="rounded-md p-1.5 text-muted transition-colors hover:text-danger"
                      title={t("common.delete")}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* STEP 3: Choose Target Modus Projects & Preview Writes into .modus/skills/ */}
      {step === 3 && (
        <div className="space-y-4 rounded-xl border border-border-subtle bg-surface p-4 shadow-card">
          {selectedStagedIds.size === 0 ? (
            <div className="py-8 text-center text-[13px] text-muted">
              {t("installWizard.selectSkillsFirst")}
            </div>
          ) : (
            <>
              <div>
                <div className="text-[13px] font-semibold text-primary">
                  {t("installWizard.pickTargetProjects")}
                </div>
                <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {eligibleProjects.map((p) => {
                    const checked = targetProjectIds.has(p.id);
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() =>
                          setTargetProjectIds((prev) => {
                            const next = new Set(prev);
                            if (next.has(p.id)) next.delete(p.id);
                            else next.add(p.id);
                            return next;
                          })
                        }
                        className={cn(
                          "flex items-center gap-2 rounded-lg border px-3 py-2 text-left text-[13px]",
                          checked
                            ? "border-accent-border bg-accent-bg text-primary"
                            : "border-border-subtle bg-background text-tertiary"
                        )}
                      >
                        <span
                          className={cn(
                            "flex h-4 w-4 shrink-0 items-center justify-center rounded-md border",
                            checked
                              ? "border-accent-cta bg-accent-cta text-white"
                              : "border-border-subtle"
                          )}
                        >
                          {checked && <Check className="h-3 w-3" />}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-medium">{p.name}</div>
                          <div className="truncate font-mono text-[11px] text-faint">{p.path}</div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {targetProjectIds.size > 0 && (
                <div className="rounded-lg border border-border-subtle bg-background p-3">
                  <div className="text-[12px] font-semibold text-secondary">
                    {t("skillsDual.copyPreviewTitle")}
                  </div>
                  {planning ? (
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

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setStep(2)}
                  className="rounded-lg border border-border-subtle bg-background px-3 py-1.5 text-[12px] text-secondary"
                >
                  {t("installWizard.backToStaging")}
                </button>
                <button
                  type="button"
                  disabled={writing || targetProjectIds.size === 0}
                  onClick={handleWriteToProjects}
                  className="rounded-lg border border-accent-cta bg-accent-cta px-4 py-1.5 text-[12px] font-medium text-white shadow-sm hover:border-accent-cta-hover hover:bg-accent-cta-hover disabled:opacity-50"
                >
                  {writing ? t("common.loading") : t("installWizard.confirmWrite")}
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
