import { invoke } from "@tauri-apps/api/core";

// ── Types ──

export type ToolCategory = "coding" | "lobster";

export interface ToolInfo {
  key: string;
  display_name: string;
  installed: boolean;
  skills_dir: string;
  enabled: boolean;
  is_custom: boolean;
  has_path_override: boolean;
  project_relative_skills_dir: string | null;
  has_project_path_override: boolean;
  category: ToolCategory;
}

export interface ManagedSkill {
  id: string;
  name: string;
  description: string | null;
  source_type: string;
  source_ref: string | null;
  source_ref_resolved: string | null;
  source_subpath: string | null;
  source_branch: string | null;
  source_revision: string | null;
  remote_revision: string | null;
  update_status: string;
  last_checked_at: number | null;
  last_check_error: string | null;
  central_path: string;
  enabled: boolean;
  created_at: number;
  updated_at: number;
  status: string;
  targets: SkillTarget[];
  preset_ids: string[];
  tags: string[];
}

export interface SkillTarget {
  id: string;
  skill_id: string;
  tool: string;
  target_path: string;
  mode: string;
  status: string;
  synced_at: number | null;
}

export interface SkillToolToggle {
  tool: string;
  display_name: string;
  installed: boolean;
  globally_enabled: boolean;
  enabled: boolean;
  deployed: boolean;
}

export interface SkillDocument {
  skill_id: string;
  filename: string;
  content: string;
  central_path: string;
}

export interface SourceSkillDocument {
  skill_id: string;
  filename: string;
  content: string;
  source_label: string;
  revision: string;
}

export type SkillSourceDiffStatus = "added" | "removed" | "modified";
export type SkillSourceDiffContentKind =
  | "text"
  | "binary"
  | "too_large"
  | "permission_only";

export interface SkillSourceDiffEntry {
  relative_path: string;
  status: SkillSourceDiffStatus;
  content_kind: SkillSourceDiffContentKind;
  original_text: string | null;
  updated_text: string | null;
  executable_before: boolean;
  executable_after: boolean;
}

export interface SkillSourceDiff {
  skill_id: string;
  source_label: string;
  revision: string;
  entries: SkillSourceDiffEntry[];
}

export interface Preset {
  id: string;
  name: string;
  description: string | null;
  icon: string | null;
  sort_order: number;
  skill_count: number;
  created_at: number;
  updated_at: number;
}

export interface DiscoveredGroup {
  name: string;
  fingerprint: string | null;
  locations: { id: string; tool: string; found_path: string }[];
  imported: boolean;
  found_at: number;
}

export interface ScanResult {
  tools_scanned: number;
  skills_found: number;
  groups: DiscoveredGroup[];
}

export interface SkillsShSkill {
  id: string;
  skill_id: string;
  name: string;
  source: string;
  installs: number;
}

export interface SyncHealth {
  in_sync: number;
  project_newer: number;
  center_newer: number;
  diverged: number;
  project_only: number;
}

export interface ProjectDomainSummary {
  slug: string;
  title: string;
  relative_path: string;
}

export interface ProjectAgentBadge {
  key: string;
  display_name: string;
  skill_count: number;
}

export interface Project {
  id: string;
  name: string;
  path: string;
  workspace_type: "project" | "linked";
  missing_modus?: boolean;
  linked_agent_name: string | null;
  supports_skill_toggle: boolean;
  sort_order: number;
  skill_count: number;
  sync_health: SyncHealth;
  git_branch?: string | null;
  knowledge_count?: number;
  domains?: ProjectDomainSummary[];
  managed_skill_count?: number;
  unmanaged_skill_count?: number;
  drifted_skill_count?: number;
  connected_agents?: ProjectAgentBadge[];
  created_at: number;
  updated_at: number;
}

export interface ProjectAgentTarget {
  key: string;
  display_name: string;
  enabled: boolean;
  installed: boolean;
  is_custom: boolean;
}

export interface ProjectSkill {
  name: string;
  dir_name: string;
  relative_path: string;
  description: string | null;
  path: string;
  files: string[];
  enabled: boolean;
  agent: string;
  agent_display_name: string;
  tags: string[];
  in_center: boolean;
  sync_status: "project_only" | "in_sync" | "project_newer" | "center_newer" | "diverged";
  center_skill_id: string | null;
}

export interface ProjectSkillDocument {
  skill_name: string;
  filename: string;
  content: string;
}

// ── Tools ──

export const getToolStatus = () => invoke<ToolInfo[]>("get_tool_status");

export const setToolEnabled = (key: string, enabled: boolean) =>
  invoke<void>("set_tool_enabled", { key, enabled });

export const setAllToolsEnabled = (enabled: boolean) =>
  invoke<void>("set_all_tools_enabled", { enabled });

export const getToolOrder = () => invoke<string[]>("get_tool_order_cmd");

export const setToolOrder = (order: string[]) =>
  invoke<void>("set_tool_order_cmd", { order });

export const setCustomToolPath = (key: string, path: string) =>
  invoke<void>("set_custom_tool_path", { key, path });

export const resetCustomToolPath = (key: string) =>
  invoke<void>("reset_custom_tool_path", { key });

export const setCustomToolProjectPath = (
  key: string,
  projectRelativeSkillsDir: string | null,
) =>
  invoke<void>("set_custom_tool_project_path", {
    key,
    projectRelativeSkillsDir,
  });

export const resetCustomToolProjectPath = (key: string) =>
  invoke<void>("reset_custom_tool_project_path", { key });

export const addCustomTool = (
  key: string,
  displayName: string,
  skillsDir: string,
  projectRelativeSkillsDir?: string,
) =>
  invoke<void>("add_custom_tool", {
    key,
    displayName,
    skillsDir,
    projectRelativeSkillsDir: projectRelativeSkillsDir ?? null,
  });

export const removeCustomTool = (key: string) =>
  invoke<void>("remove_custom_tool", { key });

// ── Skills ──

export const getManagedSkills = () =>
  invoke<ManagedSkill[]>("get_managed_skills");

export const getSkillsForPreset = (presetId: string) =>
  invoke<ManagedSkill[]>("get_skills_for_preset", {
    presetId,
  });

export const getSkillDocument = (skillId: string) =>
  invoke<SkillDocument>("get_skill_document", { skillId });

export const getSourceSkillDocument = (skillId: string) =>
  invoke<SourceSkillDocument>("get_source_skill_document", { skillId });

export const getSkillSourceDiff = (skillId: string) =>
  invoke<SkillSourceDiff>("get_skill_source_diff", { skillId });

export const deleteManagedSkill = (skillId: string) =>
  invoke<void>("delete_managed_skill", { skillId });

export interface BatchDeleteSkillsResult {
  deleted: number;
  failed: string[];
}

export interface InstallLocalResult {
  skill_id: string;
  name: string;
}

export const deleteManagedSkills = (skillIds: string[]) =>
  invoke<BatchDeleteSkillsResult>("delete_managed_skills", { skillIds });

export const installLocal = (sourcePath: string, name?: string) =>
  invoke<InstallLocalResult>("install_local", { sourcePath, name: name || null });

export const installGit = (repoUrl: string, name?: string) =>
  invoke<void>("install_git", { repoUrl, name: name || null });

export interface GitSkillPreview {
  /** Path relative to the resolved scan root, using `/` separators. Stable key. */
  rel_path: string;
  name: string;
  description: string | null;
}

export interface GitPreviewResult {
  temp_dir: string;
  skills: GitSkillPreview[];
}

export interface SkillInstallItem {
  rel_path: string;
  name: string;
}

export const previewGitInstall = (repoUrl: string) =>
  invoke<GitPreviewResult>("preview_git_install", { repoUrl });

export const confirmGitInstall = (repoUrl: string, tempDir: string, items: SkillInstallItem[]) =>
  invoke<void>("confirm_git_install", { repoUrl, tempDir, items });

export const cancelGitPreview = (tempDir: string) =>
  invoke<void>("cancel_git_preview", { tempDir });

export const installFromSkillssh = (source: string, skillId: string) =>
  invoke<void>("install_from_skillssh", { source, skillId });

export const cancelInstall = (key: string) =>
  invoke<boolean>("cancel_install", { key });

export const checkSkillUpdate = (skillId: string, force?: boolean) =>
  invoke<ManagedSkill>("check_skill_update", {
    skillId,
    force: force ?? false,
  });

export const checkAllSkillUpdates = (force?: boolean) =>
  invoke<void>("check_all_skill_updates", {
    force: force ?? false,
  });

export interface UpdateSkillResult {
  skill: ManagedSkill;
  /** False when a monorepo commit didn't touch this skill's subdirectory. */
  content_changed: boolean;
  /**
   * What the update would remove. Non-empty means **nothing was changed** —
   * show these and call again with `removal_approval` if the user accepts.
   */
  pending_removals: PendingRemoval[];
  /**
   * Identifies exactly what `pending_removals` describes. Passing it back
   * approves that list at that revision and nothing else.
   */
  removal_approval: string | null;
}

export interface PendingRemoval {
  /** `"library"`, or the agent key whose deployed copy holds it. */
  location: string;
  path: string;
}

/** `approvedRemovals` carries back `removal_approval` from a declined call. */
export const updateSkill = (skillId: string, approvedRemovals?: string | null) =>
  invoke<UpdateSkillResult>("update_skill", {
    skillId,
    approvedRemovals: approvedRemovals ?? null,
  });

export interface BatchUpdateSkillsResult {
  refreshed: number;
  unchanged: number;
  /** Skills left alone because updating would have removed files. */
  held_back: string[];
  failed: string[];
}

export const batchUpdateSkills = (skillIds: string[]) =>
  invoke<BatchUpdateSkillsResult>("batch_update_skills", { skillIds });

export interface ReimportSkillResult {
  skill: ManagedSkill;
  /** Non-empty means nothing was changed — see UpdateSkillResult. */
  pending_removals: PendingRemoval[];
  /** Approves exactly `pending_removals` — see UpdateSkillResult. */
  removal_approval: string | null;
}

export const reimportLocalSkill = (skillId: string, approvedRemovals?: string | null) =>
  invoke<ReimportSkillResult>("reimport_local_skill", {
    skillId,
    approvedRemovals: approvedRemovals ?? null,
  });

export const relinkLocalSkillSource = (
  skillId: string,
  sourcePath: string,
  approvedRemovals?: string | null,
) =>
  invoke<ReimportSkillResult>("relink_local_skill_source", {
    skillId,
    sourcePath,
    approvedRemovals: approvedRemovals ?? null,
  });

export const detachLocalSkillSource = (skillId: string) =>
  invoke<ManagedSkill>("detach_local_skill_source", { skillId });

export interface BatchImportResult {
  imported: number;
  skipped: number;
  errors: string[];
}

export const batchImportFolder = (folderPath: string) =>
  invoke<BatchImportResult>("batch_import_folder", { folderPath });

export const getAllTags = () => invoke<string[]>("get_all_tags");

export const setSkillTags = (skillId: string, tags: string[]) =>
  invoke<void>("set_skill_tags", { skillId, tags });

export const renameTag = (oldName: string, newName: string) =>
  invoke<void>("rename_tag", { oldName, newName });

export const deleteTag = (name: string) =>
  invoke<void>("delete_tag", { name });

// ── Sync ──

export const syncSkillToTool = (skillId: string, tool: string) =>
  invoke<void>("sync_skill_to_tool", { skillId, tool });

export const unsyncSkillFromTool = (skillId: string, tool: string) =>
  invoke<void>("unsync_skill_from_tool", { skillId, tool });

export const getSkillToolToggles = (skillId: string, presetId: string) =>
  invoke<SkillToolToggle[]>("get_skill_tool_toggles", { skillId, presetId });

export const setSkillToolToggle = (
  skillId: string,
  presetId: string,
  tool: string,
  enabled: boolean
) =>
  invoke<void>("set_skill_tool_toggle", { skillId, presetId, tool, enabled });

// ── Scan ──

export const scanLocalSkills = () => invoke<ScanResult>("scan_local_skills");

export const importExistingSkill = (sourcePath: string, name?: string) =>
  invoke<void>("import_existing_skill", { sourcePath, name: name || null });

export const importAllDiscovered = () =>
  invoke<void>("import_all_discovered");

// ── Browse ──

export const fetchLeaderboard = (board: string) =>
  invoke<SkillsShSkill[]>("fetch_leaderboard", { board });

export const searchSkillssh = (query: string, limit?: number) =>
  invoke<SkillsShSkill[]>("search_skillssh", {
    query,
    limit: limit ?? null,
  });

// ── Settings ──

export const getSettings = (key: string) =>
  invoke<string | null>("get_settings", { key });

export const setSettings = (key: string, value: string) =>
  invoke<void>("set_settings", { key, value });

export const getCentralRepoPath = () =>
  invoke<string>("get_central_repo_path");

export const getCentralRepoPathOverride = () =>
  invoke<string | null>("get_central_repo_path_override");

export const getCentralRepoPendingPath = () =>
  invoke<string | null>("get_central_repo_pending_path");

export const getCentralRepoWarnings = () =>
  invoke<string[]>("get_central_repo_warnings");

export const setCentralRepoPath = (path?: string | null) =>
  invoke<string>("set_central_repo_path", { path: path ?? null });

export const appExit = () => invoke<void>("app_exit");

export const hideToTray = () => invoke<void>("hide_to_tray");

export const openCentralRepoFolder = () =>
  invoke<void>("open_central_repo_folder");

export interface DiagnosticInfo {
  app_version: string;
  os: string;
  os_version: string;
  arch: string;
  central_repo_path: string;
  central_repo_path_overridden: boolean;
}

export const getDiagnosticInfo = () =>
  invoke<DiagnosticInfo>("get_diagnostic_info");

export interface LogExcerpt {
  log_path: string;
  excerpt: string;
  line_count: number;
  has_warnings: boolean;
}

export const getRecentLogExcerpt = () =>
  invoke<LogExcerpt>("get_recent_log_excerpt");

export interface LogExportResult {
  zip_path: string;
  file_count: number;
}

export const exportLogsZip = () =>
  invoke<LogExportResult>("export_logs_zip");

export interface PanicInfo {
  timestamp: string;
  message: string;
}

export const checkLastPanic = () =>
  invoke<PanicInfo | null>("check_last_panic");

export const clearLastPanic = () =>
  invoke<void>("clear_last_panic");

/**
 * Diagnostic-only: write a named startup event with elapsed ms (from
 * performance.timeOrigin) into the backend log file. Used to correlate
 * WebView2 boot and frontend boot timing with Rust-side startup logs
 * when debugging slow launches (see issue #153).
 */
export const logStartupEvent = (label: string, elapsedMs: number) =>
  invoke<void>("log_startup_event", { label, elapsedMs: Math.round(elapsedMs) });

// ── Git Backup ──

export type GitUpstreamHealth =
  | "healthy"
  | "no_remote"
  | "no_upstream"
  | "unrelated_histories"
  | "detached";

export interface GitBackupStatus {
  is_repo: boolean;
  remote_url: string | null;
  branch: string | null;
  has_changes: boolean;
  changed_skill_count: number;
  ahead: number;
  behind: number;
  last_commit: string | null;
  last_commit_time: string | null;
  current_snapshot_tag: string | null;
  restored_from_tag: string | null;
  upstream_health: GitUpstreamHealth;
}

export interface GitBackupVersion {
  tag: string;
  commit: string;
  message: string;
  committed_at: string;
  /** Device name of the machine that made this backup (empty for old commits). */
  author: string;
}

export interface GitBackupSizeReport {
  total_bytes: number;
  /** `excluded`: oversized and kept out of the backup (§3.6); false = already tracked, warning only. */
  oversized: { name: string; bytes: number; excluded: boolean }[];
  skill_limit_bytes: number;
  repo_warn_bytes: number;
}

export const gitBackupStatus = () =>
  invoke<GitBackupStatus>("git_backup_status");

export const gitBackupFetch = () => invoke<void>("git_backup_fetch");

export const gitBackupInit = () => invoke<void>("git_backup_init");

/** Returns the sanitized URL actually configured (credentials moved to the OS keychain). */
export const gitBackupSetRemote = (url: string) =>
  invoke<string>("git_backup_set_remote", { url });

/** Strip embedded credentials into the OS keychain; returns the URL safe to persist. */
export const gitBackupSanitizeRemoteUrl = (url: string) =>
  invoke<string>("git_backup_sanitize_remote_url", { url });

export interface GithubBackupConnectResult {
  url: string;
  login: string;
  repo_created: boolean;
  /** False when a pre-existing PUBLIC repository was connected. */
  repo_private: boolean;
  remote_has_content: boolean;
}

/** GitHub guided connect (PAT): validates the token, finds or creates the
 * private backup repo, stores the token in the OS keychain, saves the URL. */
export const githubBackupConnect = (token: string, repoName: string) =>
  invoke<GithubBackupConnectResult>("github_backup_connect", { token, repoName });

export interface GithubDeviceFlowStart {
  device_code: string;
  user_code: string;
  verification_uri: string;
  expires_in: number;
  interval: number;
}

export interface GithubDevicePollResult {
  status: "pending" | "slow_down" | "connected";
  result: GithubBackupConnectResult | null;
}

export const githubDeviceFlowStart = () =>
  invoke<GithubDeviceFlowStart>("github_device_flow_start");

/** One poll; on authorization the backend completes the whole connect and the
 * OAuth token never reaches the webview. */
export const githubDeviceFlowPoll = (deviceCode: string, repoName: string) =>
  invoke<GithubDevicePollResult>("github_device_flow_poll", { deviceCode, repoName });

/** Migrate token-in-URL remotes to the OS keychain. Returns the sanitized URL if migrated. */
export const gitBackupMigrateCredentials = () =>
  invoke<string | null>("git_backup_migrate_credentials");

export const gitBackupSizeReport = () =>
  invoke<GitBackupSizeReport>("git_backup_size_report");

/** This machine's device name (§4.3): saved setting or persisted hostname default. */
export const backupDeviceName = () => invoke<string>("backup_device_name");

/** Rename this device; only affects future backups. Returns the sanitized name. */
export const backupSetDeviceName = (name: string) =>
  invoke<string>("backup_set_device_name", { name });

export const gitBackupRemoveRemote = () =>
  invoke<void>("git_backup_remove_remote");

export const gitBackupCommit = (message: string) =>
  invoke<void>("git_backup_commit", { message });

export const gitBackupPush = () => invoke<void>("git_backup_push");

export interface MergeUpdatedSkill {
  skill_id: string;
  path: string;
  /** Device (commit author) that last touched this skill on the remote. */
  from_device: string;
}

/** Outcome of a sync merge (merge-engine design §8). With the default
 * system engine only `engine` is meaningful. */
export interface MergeSummary {
  engine: "object" | "system";
  up_to_date: boolean;
  fast_forward: boolean;
  updated: MergeUpdatedSkill[];
  kept_local: string[];
  new_conflicts: string[];
  pending_total: number;
  old_client_warning: string | null;
  legacy_fallback: boolean;
}

export const gitBackupPull = () => invoke<MergeSummary>("git_backup_pull");

/** Outcome of the one-transaction sync (commit → merge → snapshot → push,
 * with automatic retry when another device pushes concurrently). */
export interface SyncOutcome {
  committed: boolean;
  merge: MergeSummary | null;
  pushed: boolean;
  snapshot_tag: string | null;
}

export const gitBackupSync = (message: string) =>
  invoke<SyncOutcome>("git_backup_sync", { message });

/** One "needs attention" sync conflict (merge-engine design §4). */
export interface PendingConflict {
  skill_id: string;
  theirs_commit: string;
  theirs_path: string | null;
  detected_at: number;
}

export const gitBackupPendingConflicts = () =>
  invoke<PendingConflict[]>("git_backup_pending_conflicts");

export type ResolveConflictAction = "keep_local" | "use_remote" | "keep_both";

/** Resolve a pending conflict; returns the safety snapshot tag. */
export const gitBackupResolveConflict = (
  skillId: string,
  action: ResolveConflictAction,
) => invoke<string>("git_backup_resolve_conflict", { skillId, action });

/** Local skills that differ from the remote's same-named copies stop the
 *  clone (`CLONE_LOCAL_DIFFERS`) unless `setAside` is exactly that list, as
 *  the user confirmed it: their local versions are then saved to a folder
 *  beside the library, which this resolves to (otherwise `null`). */
export const gitBackupClone = (url: string, setAside: string[] = []) =>
  invoke<string | null>("git_backup_clone", { url, setAside });

/** What a re-clone left beside the library: the previous `.git` when its
 *  history could not be proven to be on the remote, and the set-aside local
 *  versions (see `gitBackupClone`). */
export interface RecloneResult {
  kept_git: string | null;
  local_copies: string | null;
}

export const gitBackupReclone = (url: string, setAside: string[] = []) =>
  invoke<RecloneResult>("git_backup_reclone", { url, setAside });

export const gitBackupCreateSnapshot = () =>
  invoke<string>("git_backup_create_snapshot");

export const gitBackupListVersions = (limit?: number) =>
  invoke<GitBackupVersion[]>("git_backup_list_versions", {
    limit: typeof limit === "number" ? limit : null,
  });

/** Returns the safety-point tag that captured the pre-restore state. */
export const gitBackupRestoreVersion = (tag: string) =>
  invoke<string>("git_backup_restore_version", { tag });

// ── Presets ──

export const getPresets = () => invoke<Preset[]>("get_presets");

export const getActivePreset = () =>
  invoke<Preset | null>("get_active_preset");

export const createPreset = (name: string, description?: string, icon?: string) =>
  invoke<Preset>("create_preset", {
    name,
    description: description || null,
    icon: icon || null,
  });

export const updatePreset = (
  id: string,
  name: string,
  description?: string,
  icon?: string
) =>
  invoke<void>("update_preset", {
    id,
    name,
    description: description || null,
    icon: icon || null,
  });

export const deletePreset = (id: string) =>
  invoke<void>("delete_preset", { id });

/** @deprecated v1.16+: clicking a scene no longer applies. Use applyPresetToDefault. */
export const switchPreset = (id: string) =>
  invoke<void>("switch_preset", { id });

export const applyPresetToDefault = (id: string) =>
  invoke<void>("apply_preset_to_default", { id });

export const addSkillToPreset = (skillId: string, presetId: string) =>
  invoke<void>("add_skill_to_preset", { skillId, presetId });

export const removeSkillFromPreset = (skillId: string, presetId: string) =>
  invoke<void>("remove_skill_from_preset", { skillId, presetId });

export const reorderPresets = (ids: string[]) =>
  invoke<void>("reorder_presets", { ids });

export const reorderProjects = (ids: string[]) =>
  invoke<void>("reorder_projects", { ids });

export const getPresetSkillOrder = (presetId: string) =>
  invoke<string[]>("get_preset_skill_order", { presetId });

export const reorderPresetSkills = (presetId: string, skillIds: string[]) =>
  invoke<void>("reorder_preset_skills", { presetId, skillIds });

// ── Projects ──

export const getProjects = () => invoke<Project[]>("get_projects");

export const addProject = (path: string) =>
  invoke<Project>("add_project", { path });

export const addLinkedWorkspace = (name: string, path: string, disabledPath?: string) =>
  invoke<Project>("add_linked_workspace", {
    name,
    path,
    disabledPath: disabledPath ?? null,
  });

export const removeProject = (id: string) =>
  invoke<void>("remove_project", { id });

/** Shows a workspace's folder in the OS file manager, selecting the folder. */
export const revealProjectFolder = (projectId: string) =>
  invoke<void>("reveal_project_folder", { projectId });

export const scanProjects = (root: string) =>
  invoke<string[]>("scan_projects", { root });

export const getProjectAgentTargets = (projectId: string) =>
  invoke<ProjectAgentTarget[]>("get_project_agent_targets", { projectId });

export const getProjectSkills = (projectId: string) =>
  invoke<ProjectSkill[]>("get_project_skills", { projectId });

export const getProjectSkillDocument = (projectId: string, skillRelativePath: string, agent: string) =>
  invoke<ProjectSkillDocument>("get_project_skill_document", { projectId, skillRelativePath, agent });

export const importProjectSkillToCenter = (projectId: string, skillRelativePath: string, agent: string) =>
  invoke<void>("import_project_skill_to_center", { projectId, skillRelativePath, agent });

export const exportSkillToProject = (skillId: string, projectId: string, agents?: string[]) =>
  invoke<void>("export_skill_to_project", { skillId, projectId, agents: agents ?? null });

export const updateProjectSkillToCenter = (projectId: string, skillRelativePath: string, agent: string) =>
  invoke<void>("update_project_skill_to_center", { projectId, skillRelativePath, agent });

export const updateProjectSkillFromCenter = (projectId: string, skillRelativePath: string, agent: string) =>
  invoke<void>("update_project_skill_from_center", { projectId, skillRelativePath, agent });

export const toggleProjectSkill = (projectId: string, skillRelativePath: string, agent: string, enabled: boolean) =>
  invoke<void>("toggle_project_skill", { projectId, skillRelativePath, agent, enabled });

export const deleteProjectSkill = (projectId: string, skillRelativePath: string, agent: string) =>
  invoke<void>("delete_project_skill", { projectId, skillRelativePath, agent });

export const slugifySkillNames = (names: string[]) =>
  invoke<string[]>("slugify_skill_names", { names });

// ── Agent Local Workspace ──

export const getGlobalLocalSkills = (agent: string) =>
  invoke<ProjectSkill[]>("get_global_local_skills", { agent });

export const getGlobalLocalSkillDocument = (agent: string, skillRelativePath: string) =>
  invoke<ProjectSkillDocument>("get_global_local_skill_document", { agent, skillRelativePath });

export const importGlobalLocalSkillToCenter = (agent: string, skillRelativePath: string) =>
  invoke<void>("import_global_local_skill_to_center", { agent, skillRelativePath });

export const updateGlobalLocalSkillFromCenter = (agent: string, skillRelativePath: string) =>
  invoke<void>("update_global_local_skill_from_center", { agent, skillRelativePath });

export const deleteGlobalLocalSkill = (agent: string, skillRelativePath: string) =>
  invoke<void>("delete_global_local_skill", { agent, skillRelativePath });

// ── Modus published knowledge (read-only, separate from deployable skills) ──
export interface KnowledgeDocument {
  path: string;
  relative_path: string;
  project_path: string;
  project_name: string;
  title: string;
  description: string | null;
  category: string;
  modified_at: number | null;
}
export interface KnowledgeIndex {
  root: string;
  scanned_at: number;
  documents: KnowledgeDocument[];
  warnings: string[];
}
export const getModusKnowledgeIndex = () =>
  invoke<KnowledgeIndex | null>("get_modus_knowledge_index");
export const scanModusKnowledge = (root: string, includeSnapshots: boolean) =>
  invoke<KnowledgeIndex>("scan_modus_knowledge", { root, includeSnapshots });
export const getModusKnowledgeDocument = (root: string, path: string) =>
  invoke<string>("get_modus_knowledge_document", { root, path });

// ── Per-project Modus knowledge graph, editor, and cross-project search ──

export interface KnowledgeGraphNode {
  relative_path: string;
  path: string;
  title: string;
  description: string | null;
  kind:
    | "overview"
    | "domain"
    | "module"
    | "business"
    | "constraint"
    | "cross_domain"
    | "reference"
    | "guide"
    | "other"
    | string;
  group_key: string;
  out_links: string[];
  in_links: string[];
  modified_at: number | null;
  content_hash: string;
}

export interface DomainHandoff {
  from_domain: string;
  to_domain: string;
  from_node: string | null;
  to_node: string | null;
  summary: string;
  evidence_path: string | null;
}

export interface ProjectKnowledgeGraph {
  project_id: string;
  project_name: string;
  project_path: string;
  knowledge_root: string;
  nodes: KnowledgeGraphNode[];
  handoffs: DomainHandoff[];
  warnings: string[];
}

export interface ProjectKnowledgeDocument {
  project_id: string;
  path: string;
  relative_path: string;
  title: string;
  description: string | null;
  content: string;
  content_hash: string;
  modified_at: number | null;
}

export interface CrossProjectKnowledgeHit {
  project_id: string;
  project_name: string;
  project_path: string;
  relative_path: string;
  title: string;
  description: string | null;
  kind: string;
  snippet: string;
  modified_at: number | null;
}

export const getProjectKnowledgeGraph = (projectId: string) =>
  invoke<ProjectKnowledgeGraph>("get_project_knowledge_graph", { projectId });

export const getProjectKnowledgeDocument = (projectId: string, relativePath: string) =>
  invoke<ProjectKnowledgeDocument>("get_project_knowledge_document", { projectId, relativePath });

export const saveProjectKnowledgeDocument = (
  projectId: string,
  relativePath: string,
  content: string,
  expectedHash?: string | null,
) =>
  invoke<ProjectKnowledgeDocument>("save_project_knowledge_document", {
    projectId,
    relativePath,
    content,
    expectedHash: expectedHash ?? null,
  });

export const searchRegisteredProjectsKnowledge = (query: string, limit?: number) =>
  invoke<CrossProjectKnowledgeHit[]>("search_registered_projects_knowledge", {
    query,
    limit: limit ?? null,
  });

// ── Modus Dual-Track Project Skills & Skill Groups ──

export interface PlatformSkillStatus {
  agent: string;
  agent_display_name: string;
  relative_skills_dir: string;
  status: "in_sync" | "outdated" | "disabled" | "not_deployed";
  enabled: boolean;
  path: string | null;
  relative_path: string | null;
  content_hash: string | null;
}

export interface ManagedProjectSkill {
  project_id: string;
  project_name: string;
  skill_id: string;
  name: string;
  description: string | null;
  path: string;
  files: string[];
  content_hash: string;
  modified_at: number | null;
  platforms: PlatformSkillStatus[];
  group_ids: string[];
  owners: string[];
}

export interface UnmanagedProjectSkill {
  project_id: string;
  project_name: string;
  dir_name: string;
  relative_path: string;
  name: string;
  description: string | null;
  path: string;
  files: string[];
  agent: string;
  agent_display_name: string;
  enabled: boolean;
  content_hash: string;
  modified_at: number | null;
  has_managed_name_conflict: boolean;
}

export interface ProjectDualSkills {
  project_id: string;
  project_name: string;
  project_path: string;
  missing_modus: boolean;
  agents: ProjectAgentTarget[];
  managed: ManagedProjectSkill[];
  unmanaged: UnmanagedProjectSkill[];
}

export interface ProjectSkillDiff {
  project_id: string;
  skill_id: string;
  agent: string;
  agent_display_name: string;
  modus_path: string;
  platform_path: string;
  modus_content: string;
  platform_content: string;
  modus_hash: string;
  platform_hash: string;
  platform_enabled: boolean;
}

export interface DualSkillDocument {
  project_id: string;
  managed: boolean;
  skill_id: string;
  agent: string | null;
  name: string;
  description: string | null;
  filename: string;
  content: string;
  content_hash: string;
  path: string;
}

export interface DualSkillItemRef {
  project_id: string;
  managed: boolean;
  skill_id: string;
  agent?: string | null;
}

export interface AdoptPlatformSkillItem {
  agent: string;
  relative_path: string;
}

export interface SkillCopySourceInput {
  source_kind: "project_managed" | "project_unmanaged" | "staged_center";
  project_id?: string | null;
  skill_id: string;
  agent?: string | null;
}

export interface SkillCopyPlanItem {
  source_label: string;
  source_skill_id: string;
  target_project_id: string;
  target_project_name: string;
  target_skill_id: string;
  action: "copy" | "reuse" | "rename";
  reason: string;
}

export interface SkillGroupMemberRef {
  project_id: string;
  skill_id: string;
  display_name: string;
}

export interface ProjectSkillGroup {
  id: string;
  name: string;
  description: string | null;
  members: SkillGroupMemberRef[];
  created_at: number;
  updated_at: number;
}

export interface SaveProjectSkillGroupInput {
  id?: string | null;
  name: string;
  description?: string | null;
  members: SkillGroupMemberRef[];
}

export interface SkillGroupUndoPlanItem {
  project_id: string;
  project_name: string;
  skill_id: string;
  action: "remove" | "keep_shared" | "keep_manual";
  remaining_owners: string[];
}

export interface BatchActionResult {
  succeeded: number;
  failed: string[];
}

export const getProjectDualSkills = (projectId: string) =>
  invoke<ProjectDualSkills>("get_project_dual_skills", { projectId });

export const getAllProjectsDualSkills = () =>
  invoke<ProjectDualSkills[]>("get_all_projects_dual_skills");

export const readDualSkillDocument = (
  projectId: string,
  managed: boolean,
  skillId: string,
  agent?: string | null,
) =>
  invoke<DualSkillDocument>("read_dual_skill_document", {
    projectId,
    managed,
    skillId,
    agent: agent ?? null,
  });

export const saveDualSkillDocument = (
  projectId: string,
  managed: boolean,
  skillId: string,
  agent: string | null,
  description: string | null,
  content: string,
  expectedHash?: string | null,
) =>
  invoke<DualSkillDocument>("save_dual_skill_document", {
    projectId,
    managed,
    skillId,
    agent,
    description,
    content,
    expectedHash: expectedHash ?? null,
  });

export const batchUpdateDualSkillDescriptions = (
  items: DualSkillItemRef[],
  description: string,
) =>
  invoke<BatchActionResult>("batch_update_dual_skill_descriptions", {
    items,
    description,
  });

export const readProjectSkillDiff = (projectId: string, skillId: string, agent: string) =>
  invoke<ProjectSkillDiff>("read_project_skill_diff", { projectId, skillId, agent });

export const deployModusSkillsToPlatforms = (
  projectId: string,
  skillIds: string[],
  agents: string[],
) =>
  invoke<BatchActionResult>("deploy_modus_skills_to_platforms", {
    projectId,
    skillIds,
    agents,
  });

export const withdrawPlatformSkills = (
  projectId: string,
  skillIds: string[],
  agents: string[],
) =>
  invoke<BatchActionResult>("withdraw_platform_skills", {
    projectId,
    skillIds,
    agents,
  });

export const pullPlatformSkillToModus = (projectId: string, skillId: string, agent: string) =>
  invoke<void>("pull_platform_skill_to_modus", { projectId, skillId, agent });

export const adoptPlatformSkillsToModus = (
  projectId: string,
  items: AdoptPlatformSkillItem[],
  overwriteExisting = false,
) =>
  invoke<BatchActionResult>("adopt_platform_skills_to_modus", {
    projectId,
    items,
    overwriteExisting,
  });

export const toggleDualProjectSkill = (
  projectId: string,
  managed: boolean,
  skillId: string,
  agent: string,
  enabled: boolean,
) =>
  invoke<void>("toggle_dual_project_skill", {
    projectId,
    managed,
    skillId,
    agent,
    enabled,
  });

export const deleteDualProjectSkills = (items: DualSkillItemRef[]) =>
  invoke<BatchActionResult>("delete_dual_project_skills", { items });

export const planCopySkillsToProjects = (
  sources: SkillCopySourceInput[],
  targetProjectIds: string[],
) =>
  invoke<SkillCopyPlanItem[]>("plan_copy_skills_to_projects", {
    sources,
    targetProjectIds,
  });

export const copySkillsToProjects = (
  sources: SkillCopySourceInput[],
  targetProjectIds: string[],
  ownerId?: string | null,
  deployAgents?: string[] | null,
) =>
  invoke<BatchActionResult>("copy_skills_to_projects", {
    sources,
    targetProjectIds,
    ownerId: ownerId ?? null,
    deployAgents: deployAgents ?? null,
  });

export const getProjectSkillGroups = () =>
  invoke<ProjectSkillGroup[]>("get_project_skill_groups");

export const saveProjectSkillGroup = (input: SaveProjectSkillGroupInput) =>
  invoke<ProjectSkillGroup>("save_project_skill_group", { input });

export const deleteProjectSkillGroup = (groupId: string) =>
  invoke<void>("delete_project_skill_group", { groupId });

export const planApplyProjectSkillGroup = (groupId: string, targetProjectIds: string[]) =>
  invoke<SkillCopyPlanItem[]>("plan_apply_project_skill_group", {
    groupId,
    targetProjectIds,
  });

export const applyProjectSkillGroup = (
  groupId: string,
  targetProjectIds: string[],
  deployAgents?: string[] | null,
) =>
  invoke<BatchActionResult>("apply_project_skill_group", {
    groupId,
    targetProjectIds,
    deployAgents: deployAgents ?? null,
  });

export const planUndoProjectSkillGroup = (groupId: string, projectIds?: string[] | null) =>
  invoke<SkillGroupUndoPlanItem[]>("plan_undo_project_skill_group", {
    groupId,
    projectIds: projectIds ?? null,
  });

export const undoProjectSkillGroup = (groupId: string, projectIds?: string[] | null) =>
  invoke<BatchActionResult>("undo_project_skill_group", {
    groupId,
    projectIds: projectIds ?? null,
  });
