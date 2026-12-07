//! 项目级双轨技能（`.modus/skills/` 受管中立源 + 平台目录历史未纳管技能）与技能组合管理。
use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::{Component, Path, PathBuf};
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::State;

use crate::commands::projects::{
    agent_skill_configs, ensure_dir_within_root, ensure_safe_skill_relative_path,
    project_agent_targets_for_record, resolve_agent_skills_roots, set_project_skill_enabled_state,
    slugify_skill_dir_name, ProjectAgentTargetDto,
};
use crate::core::{
    content_hash,
    error::AppError,
    file_watcher,
    project_scanner,
    skill_metadata,
    skill_store::{ProjectRecord, SkillStore},
    sync_engine,
};

const SKILL_GROUPS_SETTING_KEY: &str = "modus_project_skill_groups_v1";
const SKILL_OWNERS_SETTING_KEY: &str = "modus_project_skill_owners_v1";
const MAX_SKILL_DOC_BYTES: u64 = 2 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlatformSkillStatusDto {
    pub agent: String,
    pub agent_display_name: String,
    pub relative_skills_dir: String,
    /// "in_sync" | "outdated" | "disabled" | "not_deployed"
    pub status: String,
    pub enabled: bool,
    pub path: Option<String>,
    pub relative_path: Option<String>,
    pub content_hash: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ManagedProjectSkillDto {
    pub project_id: String,
    pub project_name: String,
    pub skill_id: String,
    pub name: String,
    pub description: Option<String>,
    pub path: String,
    pub files: Vec<String>,
    pub content_hash: String,
    pub modified_at: Option<i64>,
    pub platforms: Vec<PlatformSkillStatusDto>,
    pub group_ids: Vec<String>,
    pub owners: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UnmanagedProjectSkillDto {
    pub project_id: String,
    pub project_name: String,
    pub dir_name: String,
    pub relative_path: String,
    pub name: String,
    pub description: Option<String>,
    pub path: String,
    pub files: Vec<String>,
    pub agent: String,
    pub agent_display_name: String,
    pub enabled: bool,
    pub content_hash: String,
    pub modified_at: Option<i64>,
    pub has_managed_name_conflict: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProjectDualSkillsDto {
    pub project_id: String,
    pub project_name: String,
    pub project_path: String,
    pub missing_modus: bool,
    pub agents: Vec<ProjectAgentTargetDto>,
    pub managed: Vec<ManagedProjectSkillDto>,
    pub unmanaged: Vec<UnmanagedProjectSkillDto>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProjectSkillDiffDto {
    pub project_id: String,
    pub skill_id: String,
    pub agent: String,
    pub agent_display_name: String,
    pub modus_path: String,
    pub platform_path: String,
    pub modus_content: String,
    pub platform_content: String,
    pub modus_hash: String,
    pub platform_hash: String,
    pub platform_enabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DualSkillDocumentDto {
    pub project_id: String,
    pub managed: bool,
    pub skill_id: String,
    pub agent: Option<String>,
    pub name: String,
    pub description: Option<String>,
    pub filename: String,
    pub content: String,
    pub content_hash: String,
    pub path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DualSkillItemRef {
    pub project_id: String,
    pub managed: bool,
    pub skill_id: String,
    pub agent: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AdoptPlatformSkillItem {
    pub agent: String,
    pub relative_path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SkillCopySourceInput {
    /// "project_managed" | "project_unmanaged" | "staged_center"
    pub source_kind: String,
    pub project_id: Option<String>,
    pub skill_id: String,
    pub agent: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SkillCopyPlanItemDto {
    pub source_label: String,
    pub source_skill_id: String,
    pub target_project_id: String,
    pub target_project_name: String,
    pub target_skill_id: String,
    /// "copy" | "reuse" | "rename"
    pub action: String,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SkillGroupMemberRef {
    pub project_id: String,
    pub skill_id: String,
    #[serde(default)]
    pub display_name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProjectSkillGroupDto {
    pub id: String,
    pub name: String,
    pub description: Option<String>,
    pub members: Vec<SkillGroupMemberRef>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SaveProjectSkillGroupInput {
    pub id: Option<String>,
    pub name: String,
    pub description: Option<String>,
    pub members: Vec<SkillGroupMemberRef>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SkillGroupUndoPlanItemDto {
    pub project_id: String,
    pub project_name: String,
    pub skill_id: String,
    /// "remove" | "keep_shared" | "keep_manual"
    pub action: String,
    pub remaining_owners: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct BatchActionResultDto {
    pub succeeded: usize,
    pub failed: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ProjectDualSkillSummary {
    pub managed_count: usize,
    pub unmanaged_count: usize,
    pub drifted_count: usize,
    pub connected_agents: Vec<(String, String, usize)>,
}

fn sha256_text(content: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(content.as_bytes());
    hex::encode(hasher.finalize())
}

fn ensure_safe_single_skill_id(skill_id: &str) -> Result<String, AppError> {
    let trimmed = skill_id.trim();
    if trimmed.is_empty() || trimmed == "." || trimmed == ".." {
        return Err(AppError::invalid_input("Invalid skill identifier"));
    }
    let mut components = Path::new(trimmed).components();
    match (components.next(), components.next()) {
        (Some(Component::Normal(_)), None) => Ok(trimmed.to_string()),
        _ => Err(AppError::invalid_input("Invalid skill identifier")),
    }
}

fn modus_skills_root(project_path: &Path) -> PathBuf {
    project_path.join(".modus").join("skills")
}

fn find_skill_md_path(skill_dir: &Path) -> Option<(PathBuf, String)> {
    for candidate in ["SKILL.md", "skill.md"] {
        let p = skill_dir.join(candidate);
        if p.is_file() {
            return Some((p, candidate.to_string()));
        }
    }
    None
}

fn read_skill_md_bounded(skill_dir: &Path) -> Result<(PathBuf, String, String), AppError> {
    use std::io::Read;
    let (path, filename) = find_skill_md_path(skill_dir)
        .ok_or_else(|| AppError::not_found("SKILL.md not found in skill directory"))?;
    let file = std::fs::File::open(&path)?;
    let mut bytes = Vec::new();
    file.take(MAX_SKILL_DOC_BYTES + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > MAX_SKILL_DOC_BYTES {
        return Err(AppError::invalid_input("SKILL.md exceeds 2 MiB"));
    }
    let content = String::from_utf8(bytes).map_err(|e| AppError::invalid_input(e.to_string()))?;
    Ok((path, filename, content))
}

fn write_file_atomic(target: &Path, content: &str) -> Result<(), AppError> {
    if content.len() as u64 > MAX_SKILL_DOC_BYTES {
        return Err(AppError::invalid_input("SKILL.md exceeds 2 MiB"));
    }
    let parent = target
        .parent()
        .ok_or_else(|| AppError::internal("Invalid target parent directory"))?;
    file_watcher::mute_self_writes(target);
    let tmp = parent.join(format!(
        ".modus-skill-tmp-{}-{}.md",
        std::process::id(),
        uuid::Uuid::new_v4()
    ));
    std::fs::write(&tmp, content.as_bytes())?;
    if let Err(err) = std::fs::rename(&tmp, target) {
        let _ = std::fs::remove_file(&tmp);
        return Err(AppError::io(err));
    }
    Ok(())
}

fn copy_dir_contents(src: &Path, dst: &Path) -> Result<(), AppError> {
    sync_engine::ensure_dst_not_inside_src(src, dst).map_err(AppError::io)?;
    file_watcher::mute_self_writes(dst);
    if let Some(parent) = dst.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let parent = dst
        .parent()
        .ok_or_else(|| AppError::internal("Invalid destination parent"))?;
    let staging = parent.join(format!(
        ".modus-copy-tmp-{}-{}",
        std::process::id(),
        uuid::Uuid::new_v4()
    ));

    fn copy_recursive(from: &Path, to: &Path) -> std::io::Result<()> {
        std::fs::create_dir_all(to)?;
        for entry in std::fs::read_dir(from)? {
            let entry = entry?;
            let name = entry.file_name();
            if name == ".git" || name == ".DS_Store" || name == "__pycache__" {
                continue;
            }
            let ft = entry.file_type()?;
            let dest = to.join(&name);
            if ft.is_symlink() {
                continue;
            } else if ft.is_dir() {
                copy_recursive(&entry.path(), &dest)?;
            } else if ft.is_file() {
                std::fs::copy(entry.path(), &dest)?;
            }
        }
        Ok(())
    }

    if let Err(err) = copy_recursive(src, &staging) {
        let _ = std::fs::remove_dir_all(&staging);
        return Err(AppError::io(err));
    }

    if std::fs::symlink_metadata(dst).is_ok() {
        sync_engine::remove_target(dst).map_err(AppError::io)?;
    }
    if let Err(err) = std::fs::rename(&staging, dst) {
        let _ = std::fs::remove_dir_all(&staging);
        return Err(AppError::io(err));
    }
    Ok(())
}

/// Replace or insert `description:` in YAML frontmatter without disturbing the body.
pub(crate) fn apply_frontmatter_description(content: &str, new_description: &str) -> String {
    let encoded_desc =
        serde_json::to_string(new_description.trim()).unwrap_or_else(|_| "\"\"".to_string());
    let line_ending = if content.contains("\r\n") { "\r\n" } else { "\n" };

    if let Some(rest) = content
        .strip_prefix("---\r\n")
        .or_else(|| content.strip_prefix("---\n"))
    {
        let lines: Vec<&str> = rest.lines().collect();
        if let Some(end_idx) = lines.iter().position(|line| line.trim() == "---") {
            let fm_lines = &lines[..end_idx];
            let body_lines = &lines[end_idx + 1..];
            let mut updated_fm: Vec<String> = Vec::with_capacity(fm_lines.len() + 1);
            let mut replaced = false;
            let mut i = 0;
            while i < fm_lines.len() {
                let line = fm_lines[i];
                let trimmed = line.trim_start();
                if !replaced && trimmed.starts_with("description:") {
                    updated_fm.push(format!("description: {encoded_desc}"));
                    replaced = true;
                    // Skip folded/block scalar continuation lines indented further.
                    let after_colon = trimmed.trim_start_matches("description:").trim();
                    if matches!(after_colon, "|" | ">" | "|-" | ">-" | "|+" | ">+")
                        || after_colon.is_empty()
                    {
                        let base_indent = line.len() - trimmed.len();
                        i += 1;
                        while i < fm_lines.len() {
                            let next = fm_lines[i];
                            let next_trimmed = next.trim_start();
                            let next_indent = next.len() - next_trimmed.len();
                            if next_trimmed.is_empty() || next_indent > base_indent {
                                i += 1;
                            } else {
                                break;
                            }
                        }
                        continue;
                    }
                } else {
                    updated_fm.push(line.to_string());
                }
                i += 1;
            }
            if !replaced {
                updated_fm.push(format!("description: {encoded_desc}"));
            }
            let mut out = String::new();
            out.push_str("---");
            out.push_str(line_ending);
            for line in updated_fm {
                out.push_str(&line);
                out.push_str(line_ending);
            }
            out.push_str("---");
            if !body_lines.is_empty() {
                out.push_str(line_ending);
                out.push_str(&body_lines.join(line_ending));
            }
            if content.ends_with('\n') && !out.ends_with('\n') {
                out.push_str(line_ending);
            }
            return out;
        }
    }

    format!("---{line_ending}description: {encoded_desc}{line_ending}---{line_ending}{content}")
}

fn load_skill_groups(store: &SkillStore) -> Result<Vec<ProjectSkillGroupDto>, AppError> {
    let Some(raw) = store
        .get_setting(SKILL_GROUPS_SETTING_KEY)
        .map_err(AppError::db)?
    else {
        return Ok(Vec::new());
    };
    serde_json::from_str(&raw).map_err(AppError::internal)
}

fn save_skill_groups(
    store: &SkillStore,
    groups: &[ProjectSkillGroupDto],
) -> Result<(), AppError> {
    let raw = serde_json::to_string(groups).map_err(AppError::internal)?;
    store
        .set_setting(SKILL_GROUPS_SETTING_KEY, &raw)
        .map_err(AppError::db)
}

/// Maps `"<project_id>::<skill_id>"` -> sorted unique group owner IDs (or `"manual"`).
fn load_skill_owners(store: &SkillStore) -> Result<BTreeMap<String, Vec<String>>, AppError> {
    let Some(raw) = store
        .get_setting(SKILL_OWNERS_SETTING_KEY)
        .map_err(AppError::db)?
    else {
        return Ok(BTreeMap::new());
    };
    serde_json::from_str(&raw).map_err(AppError::internal)
}

fn save_skill_owners(
    store: &SkillStore,
    owners: &BTreeMap<String, Vec<String>>,
) -> Result<(), AppError> {
    let raw = serde_json::to_string(owners).map_err(AppError::internal)?;
    store
        .set_setting(SKILL_OWNERS_SETTING_KEY, &raw)
        .map_err(AppError::db)
}

fn owner_key(project_id: &str, skill_id: &str) -> String {
    format!("{project_id}::{skill_id}")
}

fn list_top_level_files(dir: &Path) -> Vec<String> {
    let mut files = Vec::new();
    if let Ok(entries) = std::fs::read_dir(dir) {
        for entry in entries.flatten() {
            if entry.path().is_file() {
                if let Some(name) = entry.path().file_name() {
                    files.push(name.to_string_lossy().into_owned());
                }
            }
        }
    }
    files.sort();
    files
}

fn scan_modus_managed_dirs(project_path: &Path) -> Vec<(String, PathBuf, String, Option<String>, Vec<String>, String, Option<i64>)> {
    let root = modus_skills_root(project_path);
    if !root.is_dir() {
        return Vec::new();
    }
    let Ok(entries) = std::fs::read_dir(&root) else {
        return Vec::new();
    };
    let mut items = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_dir() || !skill_metadata::is_valid_skill_dir(&path) {
            continue;
        }
        let Some(skill_id) = path.file_name().map(|n| n.to_string_lossy().into_owned()) else {
            continue;
        };
        if skill_id.starts_with('.') {
            continue;
        }
        let meta = skill_metadata::parse_skill_md(&path);
        let name = meta
            .name
            .filter(|n| !n.trim().is_empty())
            .unwrap_or_else(|| skill_id.clone());
        let files = list_top_level_files(&path);
        let content_entries = content_hash::list_content_files(&path);
        let hash = content_hash::hash_entries(&content_entries);
        let modified_at = content_hash::latest_modified_ms(&content_entries);
        items.push((skill_id, path, name, meta.description, files, hash, modified_at));
    }
    items.sort_by(|a, b| a.0.to_lowercase().cmp(&b.0.to_lowercase()));
    items
}

fn build_project_dual_skills_internal(
    store: &SkillStore,
    rec: &ProjectRecord,
    configs: &[project_scanner::AgentSkillConfig],
    groups: &[ProjectSkillGroupDto],
    owners_map: &BTreeMap<String, Vec<String>>,
) -> ProjectDualSkillsDto {
    let missing_modus = rec.missing_modus();
    let agents = project_agent_targets_for_record(store, rec);
    if missing_modus || rec.workspace_type != "project" {
        return ProjectDualSkillsDto {
            project_id: rec.id.clone(),
            project_name: rec.name.clone(),
            project_path: rec.path.clone(),
            missing_modus,
            agents,
            managed: Vec::new(),
            unmanaged: Vec::new(),
        };
    }

    let project_path = Path::new(&rec.path);
    let managed_raw = scan_modus_managed_dirs(project_path);
    let managed_id_set: HashSet<String> = managed_raw
        .iter()
        .map(|(skill_id, ..)| skill_id.to_lowercase())
        .collect();

    let platform_skills = project_scanner::read_project_skills(project_path, configs);

    // Index platform copies by `(agent_key, dir_name_lower)` so managed skills can resolve per-agent state.
    let mut platform_by_key: HashMap<(String, String), &project_scanner::ProjectSkillInfo> =
        HashMap::new();
    let mut matched_platform_paths: HashSet<String> = HashSet::new();

    for pskill in &platform_skills {
        let dir_lower = pskill.dir_name.to_lowercase();
        let rel_lower = pskill.relative_path.to_lowercase();
        if managed_id_set.contains(&dir_lower) && rel_lower == dir_lower {
            let entry = platform_by_key
                .entry((pskill.agent.clone(), dir_lower))
                .or_insert(pskill);
            // Prefer enabled entry if both enabled and disabled somehow exist.
            if pskill.enabled && !entry.enabled {
                *entry = pskill;
            }
            matched_platform_paths.insert(pskill.path.clone());
        }
    }

    let mut managed = Vec::with_capacity(managed_raw.len());
    for (skill_id, path, name, description, files, hash, modified_at) in managed_raw {
        let id_lower = skill_id.to_lowercase();
        let mut platforms = Vec::with_capacity(configs.len());
        for cfg in configs {
            if let Some(copy) = platform_by_key.get(&(cfg.key.clone(), id_lower.clone())) {
                let copy_hash = copy.content_hash.clone().unwrap_or_default();
                let status = if !copy.enabled {
                    "disabled".to_string()
                } else if copy_hash == hash {
                    "in_sync".to_string()
                } else {
                    "outdated".to_string()
                };
                platforms.push(PlatformSkillStatusDto {
                    agent: cfg.key.clone(),
                    agent_display_name: cfg.display_name.clone(),
                    relative_skills_dir: cfg.relative_skills_dir.clone(),
                    status,
                    enabled: copy.enabled,
                    path: Some(copy.path.clone()),
                    relative_path: Some(copy.relative_path.clone()),
                    content_hash: copy.content_hash.clone(),
                });
            } else {
                platforms.push(PlatformSkillStatusDto {
                    agent: cfg.key.clone(),
                    agent_display_name: cfg.display_name.clone(),
                    relative_skills_dir: cfg.relative_skills_dir.clone(),
                    status: "not_deployed".to_string(),
                    enabled: false,
                    path: None,
                    relative_path: None,
                    content_hash: None,
                });
            }
        }

        let group_ids: Vec<String> = groups
            .iter()
            .filter(|g| {
                g.members
                    .iter()
                    .any(|m| m.project_id == rec.id && m.skill_id == skill_id)
            })
            .map(|g| g.id.clone())
            .collect();
        let owners = owners_map
            .get(&owner_key(&rec.id, &skill_id))
            .cloned()
            .unwrap_or_default();

        managed.push(ManagedProjectSkillDto {
            project_id: rec.id.clone(),
            project_name: rec.name.clone(),
            skill_id,
            name,
            description,
            path: path.to_string_lossy().into_owned(),
            files,
            content_hash: hash,
            modified_at,
            platforms,
            group_ids,
            owners,
        });
    }

    let mut unmanaged = Vec::new();
    for pskill in &platform_skills {
        if matched_platform_paths.contains(&pskill.path) {
            continue;
        }
        let has_conflict = managed_id_set.contains(&pskill.dir_name.to_lowercase());
        unmanaged.push(UnmanagedProjectSkillDto {
            project_id: rec.id.clone(),
            project_name: rec.name.clone(),
            dir_name: pskill.dir_name.clone(),
            relative_path: pskill.relative_path.clone(),
            name: pskill.name.clone(),
            description: pskill.description.clone(),
            path: pskill.path.clone(),
            files: pskill.files.clone(),
            agent: pskill.agent.clone(),
            agent_display_name: pskill.agent_display_name.clone(),
            enabled: pskill.enabled,
            content_hash: pskill.content_hash.clone().unwrap_or_default(),
            modified_at: pskill.last_modified_at,
            has_managed_name_conflict: has_conflict,
        });
    }

    ProjectDualSkillsDto {
        project_id: rec.id.clone(),
        project_name: rec.name.clone(),
        project_path: rec.path.clone(),
        missing_modus,
        agents,
        managed,
        unmanaged,
    }
}

/// Fast summary used by `commands::projects::project_to_dto`.
pub(crate) fn summarize_project_dual_skills(
    rec: &ProjectRecord,
    configs: &[project_scanner::AgentSkillConfig],
) -> ProjectDualSkillSummary {
    if rec.workspace_type != "project" || rec.missing_modus() {
        return ProjectDualSkillSummary::default();
    }
    let project_path = Path::new(&rec.path);
    let managed_raw = scan_modus_managed_dirs(project_path);
    let managed_hashes: HashMap<String, String> = managed_raw
        .iter()
        .map(|(id, _, _, _, _, hash, _)| (id.to_lowercase(), hash.clone()))
        .collect();

    let platform_skills = project_scanner::read_project_skills(project_path, configs);
    let mut unmanaged_count = 0usize;
    let mut drifted_skills: HashSet<String> = HashSet::new();
    let mut agent_counts: BTreeMap<String, (String, usize)> = BTreeMap::new();

    for cfg in configs {
        let enabled_dir = project_path.join(&cfg.relative_skills_dir);
        let disabled_dir = project_path.join(format!("{}-disabled", &cfg.relative_skills_dir));
        if enabled_dir.is_dir() || disabled_dir.is_dir() {
            agent_counts
                .entry(cfg.key.clone())
                .or_insert_with(|| (cfg.display_name.clone(), 0));
        }
    }

    for pskill in &platform_skills {
        let entry = agent_counts
            .entry(pskill.agent.clone())
            .or_insert_with(|| (pskill.agent_display_name.clone(), 0));
        entry.1 += 1;

        let dir_lower = pskill.dir_name.to_lowercase();
        let rel_lower = pskill.relative_path.to_lowercase();
        if rel_lower == dir_lower {
            if let Some(managed_hash) = managed_hashes.get(&dir_lower) {
                if pskill.enabled && pskill.content_hash.as_deref() != Some(managed_hash.as_str()) {
                    drifted_skills.insert(dir_lower);
                }
                continue;
            }
        }
        unmanaged_count += 1;
    }

    let connected_agents = agent_counts
        .into_iter()
        .map(|(k, (display_name, count))| (k, display_name, count))
        .collect();

    ProjectDualSkillSummary {
        managed_count: managed_raw.len(),
        unmanaged_count,
        drifted_count: drifted_skills.len(),
        connected_agents,
    }
}

fn require_modus_project(store: &SkillStore, project_id: &str) -> Result<ProjectRecord, AppError> {
    let rec = store
        .get_project_by_id(project_id)
        .map_err(AppError::db)?
        .ok_or_else(|| AppError::not_found("Project not found"))?;
    if rec.workspace_type != "project" {
        return Err(AppError::invalid_input("Only Modus projects are supported"));
    }
    if rec.missing_modus() {
        return Err(AppError::invalid_input(
            "项目缺少 .modus/ 目录，当前处于暂停状态。",
        ));
    }
    Ok(rec)
}

fn resolve_dual_skill_dir(
    store: &SkillStore,
    rec: &ProjectRecord,
    managed: bool,
    skill_id: &str,
    agent: Option<&str>,
) -> Result<PathBuf, AppError> {
    if managed {
        let safe_id = ensure_safe_single_skill_id(skill_id)?;
        let root = modus_skills_root(Path::new(&rec.path));
        let dir = root.join(&safe_id);
        ensure_dir_within_root(&dir, &root)?;
        if !dir.is_dir() {
            return Err(AppError::not_found("Managed skill directory not found"));
        }
        return Ok(dir);
    }

    let agent_key = agent.ok_or_else(|| AppError::invalid_input("Agent key is required"))?;
    ensure_safe_skill_relative_path(skill_id)?;
    let (skills_root, disabled_root) = resolve_agent_skills_roots(store, rec, agent_key)
        .ok_or_else(|| AppError::invalid_input("Unknown agent key"))?;
    let enabled_dir = skills_root.join(skill_id);
    if enabled_dir.is_dir() {
        ensure_dir_within_root(&enabled_dir, &skills_root)?;
        return Ok(enabled_dir);
    }
    if let Some(disabled) = disabled_root {
        let disabled_dir = disabled.join(skill_id);
        if disabled_dir.is_dir() {
            ensure_dir_within_root(&disabled_dir, &disabled)?;
            return Ok(disabled_dir);
        }
    }
    Err(AppError::not_found("Platform skill directory not found"))
}

fn resolve_copy_source_dir(
    store: &SkillStore,
    src: &SkillCopySourceInput,
) -> Result<(PathBuf, String, String), AppError> {
    match src.source_kind.as_str() {
        "project_managed" => {
            let pid = src
                .project_id
                .as_deref()
                .ok_or_else(|| AppError::invalid_input("Missing source project_id"))?;
            let rec = require_modus_project(store, pid)?;
            let dir = resolve_dual_skill_dir(store, &rec, true, &src.skill_id, None)?;
            let meta = skill_metadata::parse_skill_md(&dir);
            let label = meta.name.unwrap_or_else(|| src.skill_id.clone());
            Ok((dir, src.skill_id.clone(), label))
        }
        "project_unmanaged" => {
            let pid = src
                .project_id
                .as_deref()
                .ok_or_else(|| AppError::invalid_input("Missing source project_id"))?;
            let rec = require_modus_project(store, pid)?;
            let dir =
                resolve_dual_skill_dir(store, &rec, false, &src.skill_id, src.agent.as_deref())?;
            let dir_name = dir
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_else(|| slugify_skill_dir_name(&src.skill_id));
            let meta = skill_metadata::parse_skill_md(&dir);
            let label = meta.name.unwrap_or_else(|| dir_name.clone());
            Ok((dir, dir_name, label))
        }
        "staged_center" => {
            let skill = store
                .get_skill_by_id(&src.skill_id)
                .map_err(AppError::db)?
                .ok_or_else(|| AppError::not_found("Staged skill not found"))?;
            let dir = PathBuf::from(&skill.central_path);
            if !dir.is_dir() {
                return Err(AppError::not_found("Staged skill directory missing on disk"));
            }
            let dir_name = dir
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .filter(|n| !n.is_empty())
                .unwrap_or_else(|| slugify_skill_dir_name(&skill.name));
            Ok((dir, dir_name, skill.name))
        }
        _ => Err(AppError::invalid_input("Unsupported copy source kind")),
    }
}

fn plan_target_skill_slot(
    target_project_path: &Path,
    base_slug: &str,
    source_hash: &str,
    reserved_slots: &mut HashSet<String>,
) -> (String, String, String) {
    let root = modus_skills_root(target_project_path);
    let safe_base = slugify_skill_dir_name(base_slug);
    let candidate = root.join(&safe_base);

    if candidate.is_dir() {
        let existing_hash = content_hash::hash_directory(&candidate).unwrap_or_default();
        if existing_hash == source_hash {
            return (
                safe_base,
                "reuse".to_string(),
                "目标项目已存在完全一致的同名受管技能，将直接复用。".to_string(),
            );
        }
        let mut suffix = 2usize;
        loop {
            let alt = format!("{safe_base}-{suffix}");
            if !root.join(&alt).exists() && !reserved_slots.contains(&alt) {
                reserved_slots.insert(alt.clone());
                return (
                    alt,
                    "rename".to_string(),
                    "目标项目已有同名但内容不同的受管技能，将自动重命名写入避免覆盖。".to_string(),
                );
            }
            suffix += 1;
        }
    }

    if reserved_slots.contains(&safe_base) {
        let mut suffix = 2usize;
        loop {
            let alt = format!("{safe_base}-{suffix}");
            if !root.join(&alt).exists() && !reserved_slots.contains(&alt) {
                reserved_slots.insert(alt.clone());
                return (
                    alt,
                    "rename".to_string(),
                    "本次批量写入存在同名项，将自动追加序号区分。".to_string(),
                );
            }
            suffix += 1;
        }
    }

    reserved_slots.insert(safe_base.clone());
    (
        safe_base,
        "copy".to_string(),
        "将独立拷贝写入目标项目的 .modus/skills/。".to_string(),
    )
}

// ── Tauri Commands ──

#[tauri::command]
pub async fn get_project_dual_skills(
    project_id: String,
    store: State<'_, Arc<SkillStore>>,
) -> Result<ProjectDualSkillsDto, AppError> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let rec = store
            .get_project_by_id(&project_id)
            .map_err(AppError::db)?
            .ok_or_else(|| AppError::not_found("Project not found"))?;
        let configs = agent_skill_configs(&store);
        let groups = load_skill_groups(&store)?;
        let owners = load_skill_owners(&store)?;
        Ok(build_project_dual_skills_internal(
            &store, &rec, &configs, &groups, &owners,
        ))
    })
    .await?
}

#[tauri::command]
pub async fn get_all_projects_dual_skills(
    store: State<'_, Arc<SkillStore>>,
) -> Result<Vec<ProjectDualSkillsDto>, AppError> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let records = store.get_all_projects().map_err(AppError::db)?;
        let configs = agent_skill_configs(&store);
        let groups = load_skill_groups(&store)?;
        let owners = load_skill_owners(&store)?;
        Ok(records
            .iter()
            .filter(|rec| rec.workspace_type == "project")
            .map(|rec| build_project_dual_skills_internal(&store, rec, &configs, &groups, &owners))
            .collect())
    })
    .await?
}

#[tauri::command]
pub async fn read_dual_skill_document(
    project_id: String,
    managed: bool,
    skill_id: String,
    agent: Option<String>,
    store: State<'_, Arc<SkillStore>>,
) -> Result<DualSkillDocumentDto, AppError> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let rec = require_modus_project(&store, &project_id)?;
        let dir = resolve_dual_skill_dir(&store, &rec, managed, &skill_id, agent.as_deref())?;
        let (path, filename, content) = read_skill_md_bounded(&dir)?;
        let meta = skill_metadata::parse_skill_md(&dir);
        let name = meta
            .name
            .filter(|n| !n.trim().is_empty())
            .unwrap_or_else(|| skill_id.clone());
        Ok(DualSkillDocumentDto {
            project_id,
            managed,
            skill_id,
            agent,
            name,
            description: meta.description,
            filename,
            content_hash: sha256_text(&content),
            content,
            path: path.to_string_lossy().into_owned(),
        })
    })
    .await?
}

#[tauri::command]
pub async fn save_dual_skill_document(
    project_id: String,
    managed: bool,
    skill_id: String,
    agent: Option<String>,
    description: Option<String>,
    content: String,
    expected_hash: Option<String>,
    store: State<'_, Arc<SkillStore>>,
) -> Result<DualSkillDocumentDto, AppError> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let rec = require_modus_project(&store, &project_id)?;
        let dir = resolve_dual_skill_dir(&store, &rec, managed, &skill_id, agent.as_deref())?;
        let (path, filename, current) = read_skill_md_bounded(&dir)?;
        let current_hash = sha256_text(&current);
        if let Some(expected) = expected_hash.as_deref() {
            if !expected.is_empty() && expected != current_hash {
                return Err(AppError::invalid_input(
                    "CONFLICT: SKILL.md 已被外部修改，请重新加载后再保存。",
                ));
            }
        }
        let final_content = match description.as_deref() {
            Some(desc) => apply_frontmatter_description(&content, desc),
            None => content,
        };
        write_file_atomic(&path, &final_content)?;
        let meta = skill_metadata::parse_skill_md(&dir);
        let name = meta
            .name
            .filter(|n| !n.trim().is_empty())
            .unwrap_or_else(|| skill_id.clone());
        Ok(DualSkillDocumentDto {
            project_id,
            managed,
            skill_id,
            agent,
            name,
            description: meta.description,
            filename,
            content_hash: sha256_text(&final_content),
            content: final_content,
            path: path.to_string_lossy().into_owned(),
        })
    })
    .await?
}

#[tauri::command]
pub async fn batch_update_dual_skill_descriptions(
    items: Vec<DualSkillItemRef>,
    description: String,
    store: State<'_, Arc<SkillStore>>,
) -> Result<BatchActionResultDto, AppError> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut res = BatchActionResultDto::default();
        for item in items {
            let outcome = (|| -> Result<(), AppError> {
                let rec = require_modus_project(&store, &item.project_id)?;
                let dir = resolve_dual_skill_dir(
                    &store,
                    &rec,
                    item.managed,
                    &item.skill_id,
                    item.agent.as_deref(),
                )?;
                let (path, _, current) = read_skill_md_bounded(&dir)?;
                let updated = apply_frontmatter_description(&current, &description);
                write_file_atomic(&path, &updated)
            })();
            match outcome {
                Ok(()) => res.succeeded += 1,
                Err(err) => res.failed.push(format!("{}: {err}", item.skill_id)),
            }
        }
        Ok(res)
    })
    .await?
}

#[tauri::command]
pub async fn read_project_skill_diff(
    project_id: String,
    skill_id: String,
    agent: String,
    store: State<'_, Arc<SkillStore>>,
) -> Result<ProjectSkillDiffDto, AppError> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let rec = require_modus_project(&store, &project_id)?;
        let safe_id = ensure_safe_single_skill_id(&skill_id)?;
        let modus_dir = modus_skills_root(Path::new(&rec.path)).join(&safe_id);
        let (modus_md_path, _, modus_content) = read_skill_md_bounded(&modus_dir)?;
        let modus_hash = content_hash::hash_directory(&modus_dir).unwrap_or_default();

        let (skills_root, disabled_root) = resolve_agent_skills_roots(&store, &rec, &agent)
            .ok_or_else(|| AppError::invalid_input("Unknown agent key"))?;
        let enabled_dir = skills_root.join(&safe_id);
        let (platform_dir, platform_enabled) = if enabled_dir.is_dir() {
            (enabled_dir, true)
        } else if let Some(disabled_dir) = disabled_root.map(|r| r.join(&safe_id)).filter(|d| d.is_dir()) {
            (disabled_dir, false)
        } else {
            return Err(AppError::not_found("Platform copy does not exist"));
        };
        let (platform_md_path, _, platform_content) = read_skill_md_bounded(&platform_dir)?;
        let platform_hash = content_hash::hash_directory(&platform_dir).unwrap_or_default();

        let agent_display_name = agent_skill_configs(&store)
            .into_iter()
            .find(|c| c.key == agent)
            .map(|c| c.display_name)
            .unwrap_or_else(|| agent.clone());

        Ok(ProjectSkillDiffDto {
            project_id,
            skill_id: safe_id,
            agent,
            agent_display_name,
            modus_path: modus_md_path.to_string_lossy().into_owned(),
            platform_path: platform_md_path.to_string_lossy().into_owned(),
            modus_content,
            platform_content,
            modus_hash,
            platform_hash,
            platform_enabled,
        })
    })
    .await?
}

#[tauri::command]
pub async fn deploy_modus_skills_to_platforms(
    project_id: String,
    skill_ids: Vec<String>,
    agents: Vec<String>,
    store: State<'_, Arc<SkillStore>>,
) -> Result<BatchActionResultDto, AppError> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let rec = require_modus_project(&store, &project_id)?;
        let mut res = BatchActionResultDto::default();
        for skill_id in &skill_ids {
            let safe_id = match ensure_safe_single_skill_id(skill_id) {
                Ok(id) => id,
                Err(err) => {
                    res.failed.push(format!("{skill_id}: {err}"));
                    continue;
                }
            };
            let src_dir = modus_skills_root(Path::new(&rec.path)).join(&safe_id);
            if !src_dir.is_dir() {
                res.failed.push(format!("{safe_id}: source missing in .modus/skills"));
                continue;
            }
            for agent in &agents {
                let Some((skills_root, disabled_root)) =
                    resolve_agent_skills_roots(&store, &rec, agent)
                else {
                    res.failed.push(format!("{safe_id} -> {agent}: unknown agent"));
                    continue;
                };
                // Remove stale disabled copy if re-deploying as enabled.
                if let Some(disabled) = disabled_root {
                    let disabled_copy = disabled.join(&safe_id);
                    if std::fs::symlink_metadata(&disabled_copy).is_ok() {
                        let _ = sync_engine::remove_target(&disabled_copy);
                    }
                }
                let dst = skills_root.join(&safe_id);
                match copy_dir_contents(&src_dir, &dst) {
                    Ok(()) => res.succeeded += 1,
                    Err(err) => res.failed.push(format!("{safe_id} -> {agent}: {err}")),
                }
            }
        }
        Ok(res)
    })
    .await?
}

#[tauri::command]
pub async fn withdraw_platform_skills(
    project_id: String,
    skill_ids: Vec<String>,
    agents: Vec<String>,
    store: State<'_, Arc<SkillStore>>,
) -> Result<BatchActionResultDto, AppError> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let rec = require_modus_project(&store, &project_id)?;
        let mut res = BatchActionResultDto::default();
        for skill_id in &skill_ids {
            let safe_id = match ensure_safe_single_skill_id(skill_id) {
                Ok(id) => id,
                Err(err) => {
                    res.failed.push(format!("{skill_id}: {err}"));
                    continue;
                }
            };
            for agent in &agents {
                let Some((skills_root, disabled_root)) =
                    resolve_agent_skills_roots(&store, &rec, agent)
                else {
                    continue;
                };
                let enabled_path = skills_root.join(&safe_id);
                let mut removed_any = false;
                if std::fs::symlink_metadata(&enabled_path).is_ok() {
                    if let Err(err) = sync_engine::remove_target(&enabled_path) {
                        res.failed.push(format!("{safe_id} ({agent}): {err}"));
                        continue;
                    }
                    removed_any = true;
                }
                if let Some(disabled) = disabled_root {
                    let disabled_path = disabled.join(&safe_id);
                    if std::fs::symlink_metadata(&disabled_path).is_ok() {
                        if let Err(err) = sync_engine::remove_target(&disabled_path) {
                            res.failed.push(format!("{safe_id} ({agent}): {err}"));
                            continue;
                        }
                        removed_any = true;
                    }
                }
                if removed_any {
                    res.succeeded += 1;
                }
            }
        }
        Ok(res)
    })
    .await?
}

#[tauri::command]
pub async fn pull_platform_skill_to_modus(
    project_id: String,
    skill_id: String,
    agent: String,
    store: State<'_, Arc<SkillStore>>,
) -> Result<(), AppError> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let rec = require_modus_project(&store, &project_id)?;
        let safe_id = ensure_safe_single_skill_id(&skill_id)?;
        let (skills_root, disabled_root) = resolve_agent_skills_roots(&store, &rec, &agent)
            .ok_or_else(|| AppError::invalid_input("Unknown agent key"))?;
        let enabled_dir = skills_root.join(&safe_id);
        let src_dir = if enabled_dir.is_dir() {
            enabled_dir
        } else if let Some(d) = disabled_root.map(|r| r.join(&safe_id)).filter(|d| d.is_dir()) {
            d
        } else {
            return Err(AppError::not_found("Platform skill directory not found"));
        };
        let dst_dir = modus_skills_root(Path::new(&rec.path)).join(&safe_id);
        copy_dir_contents(&src_dir, &dst_dir)
    })
    .await?
}

#[tauri::command]
pub async fn adopt_platform_skills_to_modus(
    project_id: String,
    items: Vec<AdoptPlatformSkillItem>,
    overwrite_existing: bool,
    store: State<'_, Arc<SkillStore>>,
) -> Result<BatchActionResultDto, AppError> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let rec = require_modus_project(&store, &project_id)?;
        let modus_root = modus_skills_root(Path::new(&rec.path));
        std::fs::create_dir_all(&modus_root)?;

        let mut res = BatchActionResultDto::default();
        for item in items {
            let outcome = (|| -> Result<(), AppError> {
                let src_dir = resolve_dual_skill_dir(
                    &store,
                    &rec,
                    false,
                    &item.relative_path,
                    Some(&item.agent),
                )?;
                let dir_name = src_dir
                    .file_name()
                    .map(|n| n.to_string_lossy().into_owned())
                    .ok_or_else(|| AppError::invalid_input("Invalid skill directory"))?;
                let safe_id = ensure_safe_single_skill_id(&dir_name)?;
                let dst_dir = modus_root.join(&safe_id);
                if dst_dir.exists() && !overwrite_existing {
                    return Err(AppError::invalid_input(format!(
                        ".modus/skills/{safe_id} 已存在同名技能，请先查看 Diff 或确认覆盖"
                    )));
                }
                copy_dir_contents(&src_dir, &dst_dir)
            })();
            match outcome {
                Ok(()) => res.succeeded += 1,
                Err(err) => res.failed.push(format!("{}: {err}", item.relative_path)),
            }
        }
        Ok(res)
    })
    .await?
}

#[tauri::command]
pub async fn toggle_dual_project_skill(
    project_id: String,
    managed: bool,
    skill_id: String,
    agent: String,
    enabled: bool,
    store: State<'_, Arc<SkillStore>>,
) -> Result<(), AppError> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let rec = require_modus_project(&store, &project_id)?;
        let rel = if managed {
            ensure_safe_single_skill_id(&skill_id)?
        } else {
            ensure_safe_skill_relative_path(&skill_id)?;
            skill_id
        };
        let (skills_root, disabled_root) = resolve_agent_skills_roots(&store, &rec, &agent)
            .ok_or_else(|| AppError::invalid_input("Unknown agent key"))?;
        let disabled_root = disabled_root
            .ok_or_else(|| AppError::invalid_input("This agent does not support disabling"))?;
        file_watcher::mute_self_writes(&skills_root);
        file_watcher::mute_self_writes(&disabled_root);
        set_project_skill_enabled_state(&skills_root, &disabled_root, &rel, enabled)
    })
    .await?
}

#[tauri::command]
pub async fn delete_dual_project_skills(
    items: Vec<DualSkillItemRef>,
    store: State<'_, Arc<SkillStore>>,
) -> Result<BatchActionResultDto, AppError> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let configs = agent_skill_configs(&store);
        let mut owners = load_skill_owners(&store)?;
        let mut res = BatchActionResultDto::default();

        for item in items {
            let outcome = (|| -> Result<(), AppError> {
                let rec = require_modus_project(&store, &item.project_id)?;
                if item.managed {
                    let safe_id = ensure_safe_single_skill_id(&item.skill_id)?;
                    let modus_dir = modus_skills_root(Path::new(&rec.path)).join(&safe_id);
                    if std::fs::symlink_metadata(&modus_dir).is_ok() {
                        sync_engine::remove_target(&modus_dir).map_err(AppError::io)?;
                    }
                    // Also remove matching deployed platform copies in this project.
                    for cfg in &configs {
                        if let Some((skills_root, disabled_root)) =
                            resolve_agent_skills_roots(&store, &rec, &cfg.key)
                        {
                            let p = skills_root.join(&safe_id);
                            if std::fs::symlink_metadata(&p).is_ok() {
                                let _ = sync_engine::remove_target(&p);
                            }
                            if let Some(d_root) = disabled_root {
                                let dp = d_root.join(&safe_id);
                                if std::fs::symlink_metadata(&dp).is_ok() {
                                    let _ = sync_engine::remove_target(&dp);
                                }
                            }
                        }
                    }
                    owners.remove(&owner_key(&rec.id, &safe_id));
                } else {
                    let dir = resolve_dual_skill_dir(
                        &store,
                        &rec,
                        false,
                        &item.skill_id,
                        item.agent.as_deref(),
                    )?;
                    sync_engine::remove_target(&dir).map_err(AppError::io)?;
                }
                Ok(())
            })();
            match outcome {
                Ok(()) => res.succeeded += 1,
                Err(err) => res.failed.push(format!("{}: {err}", item.skill_id)),
            }
        }

        save_skill_owners(&store, &owners)?;
        Ok(res)
    })
    .await?
}

fn plan_copy_internal(
    store: &SkillStore,
    sources: &[SkillCopySourceInput],
    target_project_ids: &[String],
) -> Result<Vec<SkillCopyPlanItemDto>, AppError> {
    let mut resolved_sources = Vec::with_capacity(sources.len());
    for src in sources {
        let (dir, dir_name, label) = resolve_copy_source_dir(store, src)?;
        let hash = content_hash::hash_directory(&dir).unwrap_or_default();
        resolved_sources.push((src.skill_id.clone(), dir_name, label, hash));
    }

    let mut plans = Vec::new();
    for target_pid in target_project_ids {
        let target = require_modus_project(store, target_pid)?;
        let mut reserved: HashSet<String> = HashSet::new();
        for (source_skill_id, dir_name, label, hash) in &resolved_sources {
            let (target_skill_id, action, reason) =
                plan_target_skill_slot(Path::new(&target.path), dir_name, hash, &mut reserved);
            plans.push(SkillCopyPlanItemDto {
                source_label: label.clone(),
                source_skill_id: source_skill_id.clone(),
                target_project_id: target.id.clone(),
                target_project_name: target.name.clone(),
                target_skill_id,
                action,
                reason,
            });
        }
    }
    Ok(plans)
}

#[tauri::command]
pub async fn plan_copy_skills_to_projects(
    sources: Vec<SkillCopySourceInput>,
    target_project_ids: Vec<String>,
    store: State<'_, Arc<SkillStore>>,
) -> Result<Vec<SkillCopyPlanItemDto>, AppError> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        plan_copy_internal(&store, &sources, &target_project_ids)
    })
    .await?
}

fn execute_copy_internal(
    store: &SkillStore,
    sources: &[SkillCopySourceInput],
    target_project_ids: &[String],
    owner_id: Option<&str>,
    deploy_agents: &[String],
) -> Result<BatchActionResultDto, AppError> {
    let mut resolved_sources = Vec::with_capacity(sources.len());
    for src in sources {
        let (dir, dir_name, label) = resolve_copy_source_dir(store, src)?;
        let hash = content_hash::hash_directory(&dir).unwrap_or_default();
        resolved_sources.push((dir, dir_name, label, hash));
    }

    let mut owners = load_skill_owners(store)?;
    let mut res = BatchActionResultDto::default();

    for target_pid in target_project_ids {
        let target = match require_modus_project(store, target_pid) {
            Ok(p) => p,
            Err(err) => {
                res.failed.push(format!("{target_pid}: {err}"));
                continue;
            }
        };
        let target_root = modus_skills_root(Path::new(&target.path));
        if let Err(err) = std::fs::create_dir_all(&target_root) {
            res.failed.push(format!("{}: {err}", target.name));
            continue;
        }
        let mut reserved: HashSet<String> = HashSet::new();

        for (src_dir, dir_name, _, hash) in &resolved_sources {
            let (slot, action, _) =
                plan_target_skill_slot(Path::new(&target.path), dir_name, hash, &mut reserved);
            let dst_dir = target_root.join(&slot);
            if action != "reuse" {
                if let Err(err) = copy_dir_contents(src_dir, &dst_dir) {
                    res.failed.push(format!("{} -> {}: {err}", dir_name, target.name));
                    continue;
                }
            }

            if let Some(oid) = owner_id {
                let entry = owners.entry(owner_key(&target.id, &slot)).or_default();
                if action == "reuse" && entry.is_empty() {
                    // Existing unmanaged-by-group skill was already present manually.
                    entry.push("manual".to_string());
                }
                if !entry.iter().any(|existing| existing == oid) {
                    entry.push(oid.to_string());
                }
            }

            for agent in deploy_agents {
                if let Some((skills_root, disabled_root)) =
                    resolve_agent_skills_roots(store, &target, agent)
                {
                    if let Some(d_root) = disabled_root {
                        let dp = d_root.join(&slot);
                        if std::fs::symlink_metadata(&dp).is_ok() {
                            let _ = sync_engine::remove_target(&dp);
                        }
                    }
                    let _ = copy_dir_contents(&dst_dir, &skills_root.join(&slot));
                }
            }

            res.succeeded += 1;
        }
    }

    save_skill_owners(store, &owners)?;
    Ok(res)
}

#[tauri::command]
pub async fn copy_skills_to_projects(
    sources: Vec<SkillCopySourceInput>,
    target_project_ids: Vec<String>,
    owner_id: Option<String>,
    deploy_agents: Option<Vec<String>>,
    store: State<'_, Arc<SkillStore>>,
) -> Result<BatchActionResultDto, AppError> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        execute_copy_internal(
            &store,
            &sources,
            &target_project_ids,
            owner_id.as_deref(),
            deploy_agents.as_deref().unwrap_or(&[]),
        )
    })
    .await?
}

// ── Project Skill Groups (技能组合 / Preset) ──

#[tauri::command]
pub async fn get_project_skill_groups(
    store: State<'_, Arc<SkillStore>>,
) -> Result<Vec<ProjectSkillGroupDto>, AppError> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || load_skill_groups(&store)).await?
}

#[tauri::command]
pub async fn save_project_skill_group(
    input: SaveProjectSkillGroupInput,
    store: State<'_, Arc<SkillStore>>,
) -> Result<ProjectSkillGroupDto, AppError> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let name = input.name.trim().to_string();
        if name.is_empty() {
            return Err(AppError::invalid_input("技能组合名称不能为空"));
        }
        let now = chrono::Utc::now().timestamp_millis();
        let mut groups = load_skill_groups(&store)?;

        let mut deduped_members: Vec<SkillGroupMemberRef> = Vec::new();
        let mut seen = HashSet::new();
        for member in input.members {
            let key = format!("{}::{}", member.project_id, member.skill_id);
            if seen.insert(key) {
                deduped_members.push(member);
            }
        }

        let saved = if let Some(id) = input.id.filter(|s| !s.trim().is_empty()) {
            if let Some(existing) = groups.iter_mut().find(|g| g.id == id) {
                existing.name = name;
                existing.description = input
                    .description
                    .map(|d| d.trim().to_string())
                    .filter(|d| !d.is_empty());
                existing.members = deduped_members;
                existing.updated_at = now;
                existing.clone()
            } else {
                let record = ProjectSkillGroupDto {
                    id,
                    name,
                    description: input
                        .description
                        .map(|d| d.trim().to_string())
                        .filter(|d| !d.is_empty()),
                    members: deduped_members,
                    created_at: now,
                    updated_at: now,
                };
                groups.push(record.clone());
                record
            }
        } else {
            let record = ProjectSkillGroupDto {
                id: uuid::Uuid::new_v4().to_string(),
                name,
                description: input
                    .description
                    .map(|d| d.trim().to_string())
                    .filter(|d| !d.is_empty()),
                members: deduped_members,
                created_at: now,
                updated_at: now,
            };
            groups.push(record.clone());
            record
        };

        save_skill_groups(&store, &groups)?;
        Ok(saved)
    })
    .await?
}

#[tauri::command]
pub async fn delete_project_skill_group(
    group_id: String,
    store: State<'_, Arc<SkillStore>>,
) -> Result<(), AppError> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut groups = load_skill_groups(&store)?;
        groups.retain(|g| g.id != group_id);
        save_skill_groups(&store, &groups)
    })
    .await?
}

fn group_sources(
    store: &SkillStore,
    group_id: &str,
) -> Result<(ProjectSkillGroupDto, Vec<SkillCopySourceInput>), AppError> {
    let groups = load_skill_groups(store)?;
    let group = groups
        .into_iter()
        .find(|g| g.id == group_id)
        .ok_or_else(|| AppError::not_found("技能组合不存在"))?;
    let sources = group
        .members
        .iter()
        .map(|m| SkillCopySourceInput {
            source_kind: "project_managed".to_string(),
            project_id: Some(m.project_id.clone()),
            skill_id: m.skill_id.clone(),
            agent: None,
        })
        .collect();
    Ok((group, sources))
}

#[tauri::command]
pub async fn plan_apply_project_skill_group(
    group_id: String,
    target_project_ids: Vec<String>,
    store: State<'_, Arc<SkillStore>>,
) -> Result<Vec<SkillCopyPlanItemDto>, AppError> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let (_, sources) = group_sources(&store, &group_id)?;
        plan_copy_internal(&store, &sources, &target_project_ids)
    })
    .await?
}

#[tauri::command]
pub async fn apply_project_skill_group(
    group_id: String,
    target_project_ids: Vec<String>,
    deploy_agents: Option<Vec<String>>,
    store: State<'_, Arc<SkillStore>>,
) -> Result<BatchActionResultDto, AppError> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let (_, sources) = group_sources(&store, &group_id)?;
        execute_copy_internal(
            &store,
            &sources,
            &target_project_ids,
            Some(&group_id),
            deploy_agents.as_deref().unwrap_or(&[]),
        )
    })
    .await?
}

fn build_undo_plan_internal(
    store: &SkillStore,
    group_id: &str,
    project_ids: Option<&[String]>,
) -> Result<Vec<SkillGroupUndoPlanItemDto>, AppError> {
    let owners = load_skill_owners(store)?;
    let projects: HashMap<String, ProjectRecord> = store
        .get_all_projects()
        .map_err(AppError::db)?
        .into_iter()
        .map(|p| (p.id.clone(), p))
        .collect();
    let filter_set: Option<HashSet<&str>> =
        project_ids.map(|ids| ids.iter().map(String::as_str).collect());

    let mut plan = Vec::new();
    for (key, list) in &owners {
        if !list.iter().any(|o| o == group_id) {
            continue;
        }
        let Some((pid, skill_id)) = key.split_once("::") else {
            continue;
        };
        if let Some(filter) = &filter_set {
            if !filter.contains(pid) {
                continue;
            }
        }
        let Some(project) = projects.get(pid) else {
            continue;
        };
        let remaining: Vec<String> = list
            .iter()
            .filter(|o| o.as_str() != group_id)
            .cloned()
            .collect();
        let action = if remaining.is_empty() {
            "remove".to_string()
        } else if remaining.iter().any(|o| o == "manual") {
            "keep_manual".to_string()
        } else {
            "keep_shared".to_string()
        };
        plan.push(SkillGroupUndoPlanItemDto {
            project_id: pid.to_string(),
            project_name: project.name.clone(),
            skill_id: skill_id.to_string(),
            action,
            remaining_owners: remaining,
        });
    }
    Ok(plan)
}

#[tauri::command]
pub async fn plan_undo_project_skill_group(
    group_id: String,
    project_ids: Option<Vec<String>>,
    store: State<'_, Arc<SkillStore>>,
) -> Result<Vec<SkillGroupUndoPlanItemDto>, AppError> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        build_undo_plan_internal(&store, &group_id, project_ids.as_deref())
    })
    .await?
}

#[tauri::command]
pub async fn undo_project_skill_group(
    group_id: String,
    project_ids: Option<Vec<String>>,
    store: State<'_, Arc<SkillStore>>,
) -> Result<BatchActionResultDto, AppError> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let plan = build_undo_plan_internal(&store, &group_id, project_ids.as_deref())?;
        let configs = agent_skill_configs(&store);
        let mut owners = load_skill_owners(&store)?;
        let mut res = BatchActionResultDto::default();

        for item in plan {
            let key = owner_key(&item.project_id, &item.skill_id);
            if item.action == "remove" {
                let outcome = (|| -> Result<(), AppError> {
                    let rec = require_modus_project(&store, &item.project_id)?;
                    let safe_id = ensure_safe_single_skill_id(&item.skill_id)?;
                    let modus_dir = modus_skills_root(Path::new(&rec.path)).join(&safe_id);
                    if std::fs::symlink_metadata(&modus_dir).is_ok() {
                        sync_engine::remove_target(&modus_dir).map_err(AppError::io)?;
                    }
                    for cfg in &configs {
                        if let Some((skills_root, disabled_root)) =
                            resolve_agent_skills_roots(&store, &rec, &cfg.key)
                        {
                            let p = skills_root.join(&safe_id);
                            if std::fs::symlink_metadata(&p).is_ok() {
                                let _ = sync_engine::remove_target(&p);
                            }
                            if let Some(d_root) = disabled_root {
                                let dp = d_root.join(&safe_id);
                                if std::fs::symlink_metadata(&dp).is_ok() {
                                    let _ = sync_engine::remove_target(&dp);
                                }
                            }
                        }
                    }
                    owners.remove(&key);
                    Ok(())
                })();
                match outcome {
                    Ok(()) => res.succeeded += 1,
                    Err(err) => res.failed.push(format!("{}: {err}", item.skill_id)),
                }
            } else {
                owners.insert(key, item.remaining_owners);
                res.succeeded += 1;
            }
        }

        save_skill_owners(&store, &owners)?;
        Ok(res)
    })
    .await?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn updates_frontmatter_description_preserving_body() {
        let src = "---\nname: demo\ndescription: old desc\n---\n# Title\nBody\n";
        let out = apply_frontmatter_description(src, "new desc: with colon");
        assert!(out.contains("name: demo"));
        assert!(out.contains("description: \"new desc: with colon\""));
        assert!(out.contains("# Title\nBody"));
    }

    #[test]
    fn plan_target_skill_slot_reuses_identical_and_renames_different() {
        let tmp = tempfile::tempdir().unwrap();
        let project = tmp.path();
        let existing = project.join(".modus/skills/review");
        std::fs::create_dir_all(&existing).unwrap();
        std::fs::write(existing.join("SKILL.md"), "---\nname: review\n---\n# v1\n").unwrap();
        let h1 = content_hash::hash_directory(&existing).unwrap();

        let mut reserved = HashSet::new();
        let (slot_reuse, action_reuse, _) =
            plan_target_skill_slot(project, "review", &h1, &mut reserved);
        assert_eq!(slot_reuse, "review");
        assert_eq!(action_reuse, "reuse");

        let (slot_rename, action_rename, _) =
            plan_target_skill_slot(project, "review", "different-hash", &mut reserved);
        assert_eq!(slot_rename, "review-2");
        assert_eq!(action_rename, "rename");
    }
}
