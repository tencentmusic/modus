//! 发现已发布的 Modus 知识，在桌面数据库中保存目录索引，并支持按项目图谱、跨项目检索与带冲突校验的编辑写回。
use crate::core::{error::AppError, file_watcher, skill_store::SkillStore};
use regex::Regex;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::{Component, Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};
use tauri::State;
use walkdir::WalkDir;

const MAX_ENTRIES: usize = 100_000;
const MAX_DOCUMENT_BYTES: u64 = 2 * 1024 * 1024;
const KNOWLEDGE_INDEX_KEY: &str = "modus_knowledge_index";

// 用户在扫描期间离开页面并再次发起扫描时，避免较早的扫描最后写入。
static KNOWLEDGE_SCAN_LOCK: Mutex<()> = Mutex::new(());

#[derive(Debug, Deserialize, Serialize)]
pub struct KnowledgeDocument {
    pub path: String,
    pub relative_path: String,
    pub project_path: String,
    pub project_name: String,
    pub title: String,
    pub description: Option<String>,
    pub category: String,
    pub modified_at: Option<u64>,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct KnowledgeScan {
    pub documents: Vec<KnowledgeDocument>,
    pub warnings: Vec<String>,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct KnowledgeIndex {
    pub root: String,
    pub scanned_at: i64,
    #[serde(flatten)]
    pub scan: KnowledgeScan,
}

fn is_knowledge_root(path: &Path) -> bool {
    path.file_name().is_some_and(|n| n == "knowledge")
        && path
            .parent()
            .and_then(Path::file_name)
            .is_some_and(|n| n == "modus")
}

fn read_document(path: &Path) -> Result<String, AppError> {
    // Bound reads even if the file grows after metadata was checked.
    use std::io::Read;
    let file = std::fs::File::open(path)?;
    if !file.metadata()?.is_file() {
        return Err(AppError::invalid_input("Expected a Markdown file"));
    }
    let mut bytes = Vec::new();
    file.take(MAX_DOCUMENT_BYTES + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > MAX_DOCUMENT_BYTES {
        return Err(AppError::invalid_input("Knowledge document exceeds 2 MiB"));
    }
    String::from_utf8(bytes).map_err(|error| AppError::invalid_input(error.to_string()))
}

fn metadata(content: &str, fallback: &str) -> (String, Option<String>) {
    let mut title = None;
    let mut description = None;
    if let Some(rest) = content
        .strip_prefix("---\n")
        .or_else(|| content.strip_prefix("---\r\n"))
    {
        if let Some(end) = rest.lines().position(|line| line.trim() == "---") {
            let yaml = rest.lines().take(end).collect::<Vec<_>>().join("\n");
            if let Ok(value) = serde_yaml::from_str::<serde_yaml::Value>(&yaml) {
                title = value
                    .get("displayName")
                    .or_else(|| value.get("name"))
                    .and_then(|v| v.as_str())
                    .map(str::to_owned);
                description = value
                    .get("description")
                    .and_then(|v| v.as_str())
                    .map(str::to_owned);
            }
        }
    }
    let title = title
        .or_else(|| {
            content
                .lines()
                .find_map(|line| line.strip_prefix("# ").map(str::to_owned))
        })
        .unwrap_or_else(|| fallback.to_owned());
    (title, description)
}

fn canonical_root(root: &Path) -> Result<PathBuf, AppError> {
    // Keep the initial workspace portable across users; file paths returned by
    // the picker are already absolute. Only a leading home marker is expanded.
    let expanded = if root == Path::new("~") || root.starts_with("~/") {
        let home = dirs::home_dir()
            .ok_or_else(|| AppError::invalid_input("Home directory unavailable"))?;
        home.join(root.strip_prefix("~").unwrap())
    } else {
        root.to_path_buf()
    };
    dunce::canonicalize(expanded).map_err(AppError::io)
}

fn scan(root: &Path, include_snapshots: bool) -> Result<KnowledgeScan, AppError> {
    let root = canonical_root(root)?;
    if !root.is_dir() {
        return Err(AppError::invalid_input("Select a scan directory"));
    }
    log::info!("modus knowledge: starting scan, include_snapshots={include_snapshots}");
    let mut result = KnowledgeScan {
        documents: Vec::new(),
        warnings: Vec::new(),
    };
    // Do not follow links: a project may link a host skill back into the same
    // tree, and scanning that alias would duplicate knowledge or escape root.
    let walker = WalkDir::new(&root)
        .follow_links(false)
        .into_iter()
        .filter_entry(|e| {
            if e.depth() == 0 {
                return true;
            }
            let name = e.file_name().to_string_lossy();
            !name.starts_with('.')
                && !matches!(
                    name.as_ref(),
                    "node_modules" | "target" | "dist" | "__pycache__"
                )
                && (include_snapshots
                    || !matches!(name.as_ref(), "evaluation" | "evaluations" | "fixtures"))
        });
    for (index, entry) in walker.enumerate() {
        if index >= MAX_ENTRIES {
            result
                .warnings
                .push("Scan stopped after 100000 entries; choose a narrower directory.".into());
            break;
        }
        let entry = match entry {
            Ok(entry) => entry,
            // 根目录无法读取时保留上次索引，子目录中的错误仍记录为告警。
            Err(error) if error.depth() == 0 => return Err(AppError::io(error)),
            Err(error) => {
                result.warnings.push(error.to_string());
                continue;
            }
        };
        if !entry.file_type().is_file()
            || entry
                .path()
                .extension()
                .map_or(true, |e| !e.eq_ignore_ascii_case("md"))
        {
            continue;
        }
        let Some(knowledge) = entry.path().ancestors().find(|p| is_knowledge_root(p)) else {
            continue;
        };
        let project = knowledge.parent().and_then(Path::parent).unwrap();
        let relative = entry.path().strip_prefix(knowledge).unwrap();
        let content = match read_document(entry.path()) {
            Ok(content) => content,
            Err(error) => {
                result
                    .warnings
                    .push(format!("{}: {error}", entry.path().display()));
                continue;
            }
        };
        let (title, description) = metadata(&content, &relative.to_string_lossy());
        let category = if relative.components().count() > 1 {
            relative
                .components()
                .next()
                .unwrap()
                .as_os_str()
                .to_string_lossy()
                .into_owned()
        } else {
            "overview".into()
        };
        result.documents.push(KnowledgeDocument {
            path: entry.path().to_string_lossy().into_owned(),
            relative_path: relative.to_string_lossy().replace('\\', "/"),
            project_path: project.to_string_lossy().into_owned(),
            project_name: project
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .into_owned(),
            title,
            description,
            category,
            modified_at: entry
                .metadata()
                .ok()
                .and_then(|m| m.modified().ok())
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_secs()),
        });
    }
    result.documents.sort_by(|a, b| a.path.cmp(&b.path));
    log::info!(
        "modus knowledge: scan complete, documents={}, warnings={}",
        result.documents.len(),
        result.warnings.len()
    );
    Ok(result)
}

fn load_index(store: &SkillStore) -> Result<Option<KnowledgeIndex>, AppError> {
    let Some(value) = store.get_setting(KNOWLEDGE_INDEX_KEY).map_err(AppError::db)? else {
        return Ok(None);
    };
    let index: KnowledgeIndex = serde_json::from_str(&value).map_err(|error| {
        log::warn!("modus knowledge: failed to decode saved index: {error}");
        AppError::internal("无法读取上次的知识库索引，请重新扫描。")
    })?;
    log::debug!(
        "modus knowledge: restored index, documents={}, warnings={}",
        index.scan.documents.len(),
        index.scan.warnings.len()
    );
    Ok(Some(index))
}

fn scan_index(
    store: &SkillStore,
    root: String,
    include_snapshots: bool,
) -> Result<KnowledgeIndex, AppError> {
    let _guard = KNOWLEDGE_SCAN_LOCK
        .lock()
        .map_err(|_| AppError::internal("知识库扫描锁不可用"))?;
    let scan = scan(Path::new(&root), include_snapshots)?;
    let index = KnowledgeIndex {
        root,
        scanned_at: chrono::Utc::now().timestamp_millis(),
        scan,
    };

    if !include_snapshots {
        // 用一条 SQLite 写入同时替换根路径与索引。扫描过程中始终可读取旧索引。
        let value = serde_json::to_string(&index).map_err(AppError::internal)?;
        store
            .set_setting(KNOWLEDGE_INDEX_KEY, &value)
            .map_err(AppError::db)?;
        log::info!(
            "modus knowledge: saved index, documents={}",
            index.scan.documents.len()
        );
    }
    Ok(index)
}

#[tauri::command]
pub async fn get_modus_knowledge_index(
    store: State<'_, Arc<SkillStore>>,
) -> Result<Option<KnowledgeIndex>, AppError> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || load_index(&store)).await?
}

#[tauri::command]
pub async fn scan_modus_knowledge(
    root: String,
    include_snapshots: bool,
    store: State<'_, Arc<SkillStore>>,
) -> Result<KnowledgeIndex, AppError> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || scan_index(&store, root, include_snapshots)).await?
}

fn load_document(root: &Path, path: &Path) -> Result<String, AppError> {
    let root = canonical_root(root)?;
    let path = dunce::canonicalize(path)?;
    // Revalidate on every read rather than trusting a stale frontend row.
    if !path.starts_with(&root)
        || path
            .extension()
            .map_or(true, |e| !e.eq_ignore_ascii_case("md"))
        || !path.ancestors().any(is_knowledge_root)
    {
        return Err(AppError::invalid_input(
            "Document is outside the Modus knowledge tree",
        ));
    }
    log::debug!("modus knowledge: reading document");
    read_document(&path)
}

#[tauri::command]
pub async fn get_modus_knowledge_document(root: String, path: String) -> Result<String, AppError> {
    tauri::async_runtime::spawn_blocking(move || load_document(Path::new(&root), Path::new(&path)))
        .await?
}

// ── Per-project Modus knowledge graph, editor write-back, and cross-project search ──

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct ProjectDomainSummaryDto {
    pub slug: String,
    pub title: String,
    pub relative_path: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct KnowledgeGraphNodeDto {
    pub relative_path: String,
    pub path: String,
    pub title: String,
    pub description: Option<String>,
    pub kind: String,
    pub group_key: String,
    pub out_links: Vec<String>,
    pub in_links: Vec<String>,
    pub modified_at: Option<u64>,
    pub content_hash: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct DomainHandoffDto {
    pub from_domain: String,
    pub to_domain: String,
    pub from_node: Option<String>,
    pub to_node: Option<String>,
    pub summary: String,
    pub evidence_path: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct ProjectKnowledgeGraphDto {
    pub project_id: String,
    pub project_name: String,
    pub project_path: String,
    pub knowledge_root: String,
    pub nodes: Vec<KnowledgeGraphNodeDto>,
    pub handoffs: Vec<DomainHandoffDto>,
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct ProjectKnowledgeDocumentDto {
    pub project_id: String,
    pub path: String,
    pub relative_path: String,
    pub title: String,
    pub description: Option<String>,
    pub content: String,
    pub content_hash: String,
    pub modified_at: Option<u64>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct CrossProjectKnowledgeHitDto {
    pub project_id: String,
    pub project_name: String,
    pub project_path: String,
    pub relative_path: String,
    pub title: String,
    pub description: Option<String>,
    pub kind: String,
    pub snippet: String,
    pub modified_at: Option<u64>,
}

fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    hex::encode(hasher.finalize())
}

fn markdown_link_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"\[[^\]]*\]\(([^)\s]+)(?:\s+[^)]*)?\)").unwrap())
}

fn is_entry_filename(name: &str) -> bool {
    name.eq_ignore_ascii_case("SKILL.md")
        || name.eq_ignore_ascii_case("README.md")
        || name.eq_ignore_ascii_case("index.md")
}

/// 按 Modus 知识库稳定布局区分文档角色（总览/业务域入口/模块/业务材料/专题参考/约束/跨领域/指南），
/// 避免把领域下的全部子文档混同为一级业务域节点。
fn classify_knowledge_doc(relative_path: &str) -> (String, String) {
    let normalized = relative_path.replace('\\', "/");
    let parts: Vec<&str> = normalized.split('/').collect();
    if parts.len() == 1 {
        return ("overview".to_string(), "overview".to_string());
    }
    match parts[0] {
        "domain" | "domains" => {
            let group = if parts.len() >= 3 {
                format!("{}/{}", parts[0], parts[1])
            } else {
                parts[0].to_string()
            };
            if parts.len() == 2 || (parts.len() == 3 && is_entry_filename(parts[2])) {
                ("domain".to_string(), group)
            } else if parts
                .iter()
                .skip(2)
                .any(|seg| seg.eq_ignore_ascii_case("modules") || seg.eq_ignore_ascii_case("module"))
            {
                ("module".to_string(), group)
            } else if parts
                .iter()
                .skip(2)
                .any(|seg| seg.eq_ignore_ascii_case("business"))
            {
                ("business".to_string(), group)
            } else {
                ("reference".to_string(), group)
            }
        }
        "constraint" | "constraints" => ("constraint".to_string(), parts[0].to_string()),
        "cross-domain" | "cross_domain" => ("cross_domain".to_string(), parts[0].to_string()),
        "guides" | "guide" | "workflows" | "workflow" => ("guide".to_string(), parts[0].to_string()),
        "references" | "reference" | "adr" | "adrs" => ("reference".to_string(), parts[0].to_string()),
        other => ("other".to_string(), other.to_string()),
    }
}

fn normalize_relative_md_path(base_rel: &str, raw_target: &str) -> Option<String> {
    let trimmed = raw_target.trim().trim_matches(|c| c == '<' || c == '>');
    if trimmed.is_empty()
        || trimmed.starts_with('#')
        || trimmed.starts_with("http://")
        || trimmed.starts_with("https://")
        || trimmed.starts_with("mailto:")
        || trimmed.starts_with("data:")
    {
        return None;
    }
    let without_anchor = trimmed.split('#').next().unwrap_or("").split('?').next().unwrap_or("");
    if without_anchor.is_empty() {
        return None;
    }
    let lower = without_anchor.to_ascii_lowercase();
    if !lower.ends_with(".md") {
        return None;
    }
    let base_dir = Path::new(base_rel).parent().unwrap_or_else(|| Path::new(""));
    let joined = if let Some(stripped) = without_anchor.strip_prefix('/') {
        PathBuf::from(stripped)
    } else {
        base_dir.join(without_anchor)
    };
    let mut stack: Vec<String> = Vec::new();
    for component in joined.components() {
        match component {
            Component::CurDir => {}
            Component::ParentDir => {
                stack.pop()?;
            }
            Component::Normal(seg) => {
                stack.push(seg.to_string_lossy().into_owned());
            }
            Component::RootDir | Component::Prefix(_) => return None,
        }
    }
    if stack.is_empty() {
        None
    } else {
        Some(stack.join("/"))
    }
}

fn extract_markdown_links(base_rel: &str, content: &str, existing: &HashSet<String>) -> Vec<String> {
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    for cap in markdown_link_regex().captures_iter(content) {
        let Some(target) = cap.get(1).map(|m| m.as_str()) else {
            continue;
        };
        if let Some(resolved) = normalize_relative_md_path(base_rel, target) {
            if resolved != base_rel && existing.contains(&resolved) && seen.insert(resolved.clone())
            {
                out.push(resolved);
            }
        }
    }
    out
}

fn resolve_domain_node(
    token: &str,
    domain_lookup: &HashMap<String, String>,
) -> Option<String> {
    let cleaned = token
        .trim()
        .trim_matches(|c| c == '`' || c == '*' || c == '_')
        .trim();
    if cleaned.is_empty() {
        return None;
    }
    if let Some(hit) = domain_lookup.get(&cleaned.to_lowercase()) {
        return Some(hit.clone());
    }
    // Extract slug inside markdown link or parentheses if present.
    if let Some(cap) = markdown_link_regex().captures(cleaned) {
        if let Some(target) = cap.get(1) {
            let link = target.as_str();
            for (k, v) in domain_lookup {
                if link.to_lowercase().contains(k) {
                    return Some(v.clone());
                }
            }
        }
    }
    for (k, v) in domain_lookup {
        if cleaned.to_lowercase().contains(k) {
            return Some(v.clone());
        }
    }
    None
}

fn strip_markdown_decorations(text: &str) -> String {
    let mut out = text.trim().to_string();
    // Replace `[label](url)` with `label`.
    out = markdown_link_regex()
        .replace_all(&out, |caps: &regex::Captures<'_>| {
            let full = caps.get(0).map(|m| m.as_str()).unwrap_or("");
            if let Some(end) = full.find("](") {
                full[1..end].to_string()
            } else {
                full.to_string()
            }
        })
        .into_owned();
    out.replace(['`', '*'], "").trim().to_string()
}

fn parse_domain_handoffs(
    overview_rel: &str,
    content: &str,
    existing: &HashSet<String>,
    domain_lookup: &HashMap<String, String>,
) -> Vec<DomainHandoffDto> {
    let mut handoffs = Vec::new();
    let mut in_section = false;
    let mut header_seen = false;
    let mut separator_seen = false;

    for raw_line in content.lines() {
        let line = raw_line.trim();
        if line.starts_with('#') {
            let heading = line.trim_start_matches('#').trim().to_lowercase();
            if heading.contains("业务域之间的关系")
                || heading.contains("域间协作")
                || heading.contains("domain relationships")
                || heading.contains("domain handoff")
            {
                in_section = true;
                header_seen = false;
                separator_seen = false;
                continue;
            }
            if in_section {
                break;
            }
            continue;
        }
        if !in_section {
            continue;
        }
        if !line.starts_with('|') {
            if separator_seen && !line.is_empty() {
                break;
            }
            continue;
        }
        let cells: Vec<&str> = line
            .trim_matches('|')
            .split('|')
            .map(str::trim)
            .collect();
        if cells.len() < 3 {
            continue;
        }
        if !header_seen {
            header_seen = true;
            continue;
        }
        if !separator_seen
            && cells
                .iter()
                .all(|c| c.chars().all(|ch| ch == '-' || ch == ':' || ch == ' '))
        {
            separator_seen = true;
            continue;
        }
        if !separator_seen {
            continue;
        }

        let raw_from = cells[0];
        let raw_to = cells[1];
        let raw_summary = cells[2];
        let evidence_cell = cells.get(3).copied().unwrap_or(raw_summary);

        let from_domain = strip_markdown_decorations(raw_from);
        let to_domain = strip_markdown_decorations(raw_to);
        if from_domain.is_empty() || to_domain.is_empty() {
            continue;
        }

        let mut evidence_path = None;
        for candidate in [evidence_cell, raw_summary, raw_from, raw_to] {
            for cap in markdown_link_regex().captures_iter(candidate) {
                if let Some(target) = cap.get(1).map(|m| m.as_str()) {
                    if let Some(resolved) = normalize_relative_md_path(overview_rel, target) {
                        if existing.contains(&resolved) {
                            evidence_path = Some(resolved);
                            break;
                        }
                    }
                }
            }
            if evidence_path.is_some() {
                break;
            }
        }

        let from_node = resolve_domain_node(raw_from, domain_lookup);
        let to_node = resolve_domain_node(raw_to, domain_lookup);
        handoffs.push(DomainHandoffDto {
            from_domain,
            to_domain,
            from_node,
            to_node,
            summary: strip_markdown_decorations(raw_summary),
            evidence_path,
        });
    }

    handoffs
}

fn collect_project_knowledge_files(
    knowledge_root: &Path,
) -> (Vec<(PathBuf, String, Option<u64>)>, Vec<String>) {
    let mut files = Vec::new();
    let mut warnings = Vec::new();
    if !knowledge_root.is_dir() {
        return (files, warnings);
    }

    let walker = WalkDir::new(knowledge_root)
        .follow_links(false)
        .into_iter()
        .filter_entry(|e| {
            if e.depth() == 0 {
                return true;
            }
            let name = e.file_name().to_string_lossy();
            !name.starts_with('.')
                && !matches!(
                    name.as_ref(),
                    "node_modules" | "target" | "dist" | "__pycache__"
                )
        });

    for (index, entry) in walker.enumerate() {
        if index >= MAX_ENTRIES {
            warnings.push("Knowledge scan stopped after 100000 entries.".into());
            break;
        }
        let entry = match entry {
            Ok(entry) => entry,
            Err(err) => {
                warnings.push(err.to_string());
                continue;
            }
        };
        if !entry.file_type().is_file()
            || entry
                .path()
                .extension()
                .map_or(true, |e| !e.eq_ignore_ascii_case("md"))
        {
            continue;
        }
        let Ok(relative) = entry.path().strip_prefix(knowledge_root) else {
            continue;
        };
        let modified_at = entry
            .metadata()
            .ok()
            .and_then(|m| m.modified().ok())
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_secs());
        files.push((
            entry.path().to_path_buf(),
            relative.to_string_lossy().replace('\\', "/"),
            modified_at,
        ));
    }

    files.sort_by(|a, b| a.1.cmp(&b.1));
    (files, warnings)
}

/// Lightweight per-project knowledge summary for Project Overview cards.
pub(crate) fn summarize_project_knowledge(project_path: &Path) -> (usize, Vec<ProjectDomainSummaryDto>) {
    let knowledge_root = project_path.join("modus").join("knowledge");
    if !knowledge_root.is_dir() {
        return (0, Vec::new());
    }
    let (files, _) = collect_project_knowledge_files(&knowledge_root);
    let count = files.len();

    let mut domains: BTreeMap<String, ProjectDomainSummaryDto> = BTreeMap::new();
    for (abs_path, rel_path, _) in &files {
        let parts: Vec<&str> = rel_path.split('/').collect();
        if parts.len() >= 2 && (parts[0] == "domain" || parts[0] == "domains") {
            let slug = if parts.len() >= 3 {
                parts[1].to_string()
            } else {
                parts[1].trim_end_matches(".md").to_string()
            };
            let is_entry = parts
                .last()
                .is_some_and(|f| f.eq_ignore_ascii_case("SKILL.md") || f.eq_ignore_ascii_case("README.md"));
            if !domains.contains_key(&slug) || is_entry {
                let title = read_document(abs_path)
                    .map(|content| metadata(&content, &slug).0)
                    .unwrap_or_else(|_| slug.clone());
                domains.insert(
                    slug.clone(),
                    ProjectDomainSummaryDto {
                        slug,
                        title,
                        relative_path: rel_path.clone(),
                    },
                );
            }
        }
    }

    (count, domains.into_values().collect())
}

pub(crate) fn build_project_knowledge_graph(
    project_id: &str,
    project_name: &str,
    project_path: &Path,
) -> Result<ProjectKnowledgeGraphDto, AppError> {
    let knowledge_root = project_path.join("modus").join("knowledge");
    let (files, mut warnings) = collect_project_knowledge_files(&knowledge_root);

    let mut loaded: Vec<(PathBuf, String, Option<u64>, String, String, Option<String>, String)> =
        Vec::with_capacity(files.len());
    let mut existing_set: HashSet<String> = HashSet::with_capacity(files.len());

    for (abs_path, rel_path, modified_at) in files {
        match read_document(&abs_path) {
            Ok(content) => {
                let hash = sha256_hex(content.as_bytes());
                let (title, description) = metadata(&content, &rel_path);
                existing_set.insert(rel_path.clone());
                loaded.push((abs_path, rel_path, modified_at, content, title, description, hash));
            }
            Err(err) => {
                warnings.push(format!("{rel_path}: {err}"));
            }
        }
    }

    let mut domain_lookup: HashMap<String, String> = HashMap::new();
    for (_, rel_path, _, _, title, _, _) in &loaded {
        let parts: Vec<&str> = rel_path.split('/').collect();
        if parts.len() >= 2 && (parts[0] == "domain" || parts[0] == "domains") {
            let slug = if parts.len() >= 3 {
                parts[1].to_lowercase()
            } else {
                parts[1].trim_end_matches(".md").to_lowercase()
            };
            let is_entry = parts
                .last()
                .is_some_and(|f| f.eq_ignore_ascii_case("SKILL.md") || f.eq_ignore_ascii_case("README.md"));
            if !domain_lookup.contains_key(&slug) || is_entry {
                domain_lookup.insert(slug, rel_path.clone());
                domain_lookup.insert(title.to_lowercase(), rel_path.clone());
            }
        }
    }

    let mut in_links_map: HashMap<String, Vec<String>> = HashMap::new();
    let mut nodes: Vec<KnowledgeGraphNodeDto> = Vec::with_capacity(loaded.len());
    let mut handoffs: Vec<DomainHandoffDto> = Vec::new();

    for (abs_path, rel_path, modified_at, content, title, description, content_hash) in loaded {
        let (kind, group_key) = classify_knowledge_doc(&rel_path);
        let out_links = extract_markdown_links(&rel_path, &content, &existing_set);
        for target in &out_links {
            in_links_map
                .entry(target.clone())
                .or_default()
                .push(rel_path.clone());
        }
        if rel_path.eq_ignore_ascii_case("architecture-overview.md")
            || (kind == "overview" && handoffs.is_empty())
        {
            let parsed = parse_domain_handoffs(&rel_path, &content, &existing_set, &domain_lookup);
            if !parsed.is_empty() {
                handoffs = parsed;
            }
        }
        nodes.push(KnowledgeGraphNodeDto {
            relative_path: rel_path,
            path: abs_path.to_string_lossy().into_owned(),
            title,
            description,
            kind,
            group_key,
            out_links,
            in_links: Vec::new(),
            modified_at,
            content_hash,
        });
    }

    for node in &mut nodes {
        if let Some(mut incoming) = in_links_map.remove(&node.relative_path) {
            incoming.sort();
            incoming.dedup();
            node.in_links = incoming;
        }
    }

    Ok(ProjectKnowledgeGraphDto {
        project_id: project_id.to_string(),
        project_name: project_name.to_string(),
        project_path: project_path.to_string_lossy().into_owned(),
        knowledge_root: knowledge_root.to_string_lossy().into_owned(),
        nodes,
        handoffs,
        warnings,
    })
}

fn validate_project_knowledge_target(
    project_path: &Path,
    relative_path: &str,
) -> Result<(PathBuf, PathBuf, String), AppError> {
    let normalized = relative_path.trim().replace('\\', "/");
    if normalized.is_empty() {
        return Err(AppError::invalid_input("Knowledge document path is empty"));
    }
    let rel = Path::new(&normalized);
    let mut saw_normal = false;
    for comp in rel.components() {
        match comp {
            Component::Normal(_) => saw_normal = true,
            _ => {
                return Err(AppError::invalid_input(
                    "Invalid knowledge document relative path",
                ));
            }
        }
    }
    if !saw_normal
        || rel
            .extension()
            .map_or(true, |ext| !ext.eq_ignore_ascii_case("md"))
    {
        return Err(AppError::invalid_input("Expected a .md knowledge document"));
    }

    let knowledge_root_raw = project_path.join("modus").join("knowledge");
    let knowledge_root = dunce::canonicalize(&knowledge_root_raw)
        .map_err(|_| AppError::not_found("Project modus/knowledge directory not found"))?;
    if !knowledge_root.is_dir() {
        return Err(AppError::not_found("Project modus/knowledge directory not found"));
    }

    // Refuse symlinks at every segment inside modus/knowledge.
    let mut cursor = knowledge_root.clone();
    for comp in rel.components() {
        cursor = cursor.join(comp.as_os_str());
        let meta = std::fs::symlink_metadata(&cursor)
            .map_err(|_| AppError::not_found("Knowledge document not found"))?;
        if meta.file_type().is_symlink() {
            return Err(AppError::invalid_input(
                "Refusing to read or write symlinked knowledge document",
            ));
        }
    }

    let target_canonical = dunce::canonicalize(&cursor)?;
    if !target_canonical.starts_with(&knowledge_root) || !target_canonical.is_file() {
        return Err(AppError::invalid_input(
            "Document is outside the project modus/knowledge tree",
        ));
    }

    Ok((knowledge_root, target_canonical, normalized))
}

pub(crate) fn load_project_knowledge_doc(
    project_id: &str,
    project_path: &Path,
    relative_path: &str,
) -> Result<ProjectKnowledgeDocumentDto, AppError> {
    let (_, target, normalized) = validate_project_knowledge_target(project_path, relative_path)?;
    let content = read_document(&target)?;
    let content_hash = sha256_hex(content.as_bytes());
    let (title, description) = metadata(&content, &normalized);
    let modified_at = std::fs::metadata(&target)
        .ok()
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs());

    Ok(ProjectKnowledgeDocumentDto {
        project_id: project_id.to_string(),
        path: target.to_string_lossy().into_owned(),
        relative_path: normalized,
        title,
        description,
        content,
        content_hash,
        modified_at,
    })
}

pub(crate) fn save_project_knowledge_doc(
    project_id: &str,
    project_path: &Path,
    relative_path: &str,
    content: &str,
    expected_hash: Option<&str>,
) -> Result<ProjectKnowledgeDocumentDto, AppError> {
    if content.len() as u64 > MAX_DOCUMENT_BYTES {
        return Err(AppError::invalid_input("Knowledge document exceeds 2 MiB"));
    }
    let (_, target, normalized) = validate_project_knowledge_target(project_path, relative_path)?;

    let current = read_document(&target)?;
    let current_hash = sha256_hex(current.as_bytes());
    if let Some(expected) = expected_hash {
        if !expected.is_empty() && expected != current_hash {
            return Err(AppError::invalid_input(
                "CONFLICT: 文件已在磁盘上被外部修改，请先刷新或复制备份后再保存。",
            ));
        }
    }

    let parent = target
        .parent()
        .ok_or_else(|| AppError::internal("Invalid knowledge document parent directory"))?;
    file_watcher::mute_self_writes(&target);

    // Atomic write in the same directory so a crash never truncates a knowledge doc.
    let tmp_name = format!(
        ".modus-tmp-{}-{}.md",
        std::process::id(),
        uuid::Uuid::new_v4()
    );
    let tmp_path = parent.join(tmp_name);
    std::fs::write(&tmp_path, content.as_bytes())?;
    if let Err(err) = std::fs::rename(&tmp_path, &target) {
        let _ = std::fs::remove_file(&tmp_path);
        return Err(AppError::io(err));
    }

    load_project_knowledge_doc(project_id, project_path, &normalized)
}

fn build_search_snippet(content: &str, query_lower: &str) -> String {
    let body = if let Some(rest) = content
        .strip_prefix("---\n")
        .or_else(|| content.strip_prefix("---\r\n"))
    {
        if let Some(end) = rest.lines().position(|line| line.trim() == "---") {
            rest.lines().skip(end + 1).collect::<Vec<_>>().join("\n")
        } else {
            content.to_string()
        }
    } else {
        content.to_string()
    };

    for line in body.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if trimmed.to_lowercase().contains(query_lower) {
            return trimmed.chars().take(160).collect();
        }
    }
    body.lines()
        .map(str::trim)
        .find(|line| !line.is_empty() && !line.starts_with('#'))
        .unwrap_or("")
        .chars()
        .take(160)
        .collect()
}

pub(crate) fn search_projects_knowledge_internal(
    store: &SkillStore,
    query: &str,
    limit: usize,
) -> Result<Vec<CrossProjectKnowledgeHitDto>, AppError> {
    let trimmed = query.trim();
    if trimmed.is_empty() {
        return Ok(Vec::new());
    }
    let query_lower = trimmed.to_lowercase();
    let max_results = limit.clamp(1, 200);
    let projects = store.get_all_projects().map_err(AppError::db)?;

    let mut scored: Vec<(u8, CrossProjectKnowledgeHitDto)> = Vec::new();
    for project in projects {
        if project.workspace_type != "project" || project.missing_modus() {
            continue;
        }
        let knowledge_root = Path::new(&project.path).join("modus").join("knowledge");
        if !knowledge_root.is_dir() {
            continue;
        }
        let (files, _) = collect_project_knowledge_files(&knowledge_root);
        for (abs_path, rel_path, modified_at) in files {
            let Ok(content) = read_document(&abs_path) else {
                continue;
            };
            let (title, description) = metadata(&content, &rel_path);
            let title_match = title.to_lowercase().contains(&query_lower);
            let path_match = rel_path.to_lowercase().contains(&query_lower);
            let desc_match = description
                .as_deref()
                .is_some_and(|d| d.to_lowercase().contains(&query_lower));
            let body_match = !title_match
                && !path_match
                && !desc_match
                && content.to_lowercase().contains(&query_lower);

            if !(title_match || path_match || desc_match || body_match) {
                continue;
            }
            let rank = if title_match {
                0
            } else if path_match {
                1
            } else if desc_match {
                2
            } else {
                3
            };
            let (kind, _) = classify_knowledge_doc(&rel_path);
            let snippet = build_search_snippet(&content, &query_lower);
            scored.push((
                rank,
                CrossProjectKnowledgeHitDto {
                    project_id: project.id.clone(),
                    project_name: project.name.clone(),
                    project_path: project.path.clone(),
                    relative_path: rel_path,
                    title,
                    description,
                    kind,
                    snippet,
                    modified_at,
                },
            ));
        }
    }

    scored.sort_by(|a, b| {
        a.0.cmp(&b.0)
            .then_with(|| a.1.project_name.cmp(&b.1.project_name))
            .then_with(|| a.1.relative_path.cmp(&b.1.relative_path))
    });
    scored.truncate(max_results);
    Ok(scored.into_iter().map(|(_, hit)| hit).collect())
}

#[tauri::command]
pub async fn get_project_knowledge_graph(
    project_id: String,
    store: State<'_, Arc<SkillStore>>,
) -> Result<ProjectKnowledgeGraphDto, AppError> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let project = store
            .get_project_by_id(&project_id)
            .map_err(AppError::db)?
            .ok_or_else(|| AppError::not_found("Project not found"))?;
        build_project_knowledge_graph(&project.id, &project.name, Path::new(&project.path))
    })
    .await?
}

#[tauri::command]
pub async fn get_project_knowledge_document(
    project_id: String,
    relative_path: String,
    store: State<'_, Arc<SkillStore>>,
) -> Result<ProjectKnowledgeDocumentDto, AppError> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let project = store
            .get_project_by_id(&project_id)
            .map_err(AppError::db)?
            .ok_or_else(|| AppError::not_found("Project not found"))?;
        load_project_knowledge_doc(&project.id, Path::new(&project.path), &relative_path)
    })
    .await?
}

#[tauri::command]
pub async fn save_project_knowledge_document(
    project_id: String,
    relative_path: String,
    content: String,
    expected_hash: Option<String>,
    store: State<'_, Arc<SkillStore>>,
) -> Result<ProjectKnowledgeDocumentDto, AppError> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let project = store
            .get_project_by_id(&project_id)
            .map_err(AppError::db)?
            .ok_or_else(|| AppError::not_found("Project not found"))?;
        save_project_knowledge_doc(
            &project.id,
            Path::new(&project.path),
            &relative_path,
            &content,
            expected_hash.as_deref(),
        )
    })
    .await?
}

#[tauri::command]
pub async fn search_registered_projects_knowledge(
    query: String,
    limit: Option<usize>,
    store: State<'_, Arc<SkillStore>>,
) -> Result<Vec<CrossProjectKnowledgeHitDto>, AppError> {
    let store = store.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        search_projects_knowledge_internal(&store, &query, limit.unwrap_or(40))
    })
    .await?
}

#[cfg(test)]
mod tests {
    use super::*;
    fn write(root: &Path, path: &str, content: &str) {
        let path = root.join(path);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, content).unwrap();
    }
    #[test]
    fn restores_the_last_index_after_reopening_the_store_and_a_failed_refresh() {
        let dir = tempfile::tempdir().unwrap();
        let db_path = dir.path().join("skills.db");
        let root = dir.path().join("workspace");
        let document = "app/modus/knowledge/overview.md";
        write(&root, document, "# Original\n");
        let bad_doc = root.join("app/modus/knowledge/unreadable.md");
        std::fs::write(bad_doc, [0xff]).unwrap();
        let root_text = root.to_string_lossy().into_owned();

        let store = SkillStore::new(&db_path).unwrap();
        assert!(load_index(&store).unwrap().is_none());
        let saved = scan_index(&store, root_text.clone(), false).unwrap();
        drop(store);

        let reopened = SkillStore::new(&db_path).unwrap();
        let restored = load_index(&reopened).unwrap().unwrap();
        assert_eq!(restored.root, root_text);
        assert_eq!(restored.scanned_at, saved.scanned_at);
        assert_eq!(restored.scan.documents[0].title, "Original");
        assert_eq!(restored.scan.warnings, saved.scan.warnings);
        assert_eq!(restored.scan.warnings.len(), 1);

        let missing = root.join("missing");
        assert!(scan_index(&reopened, missing.to_string_lossy().into_owned(), false).is_err());
        let retained = load_index(&reopened).unwrap().unwrap();
        assert_eq!(retained.root, root_text);
        assert_eq!(retained.scan.documents[0].title, "Original");

        write(&root, document, "# Updated\n");
        assert_eq!(
            load_document(&root, &root.join(document)).unwrap(),
            "# Updated\n"
        );
        let refreshed = scan_index(&reopened, root_text, false).unwrap();
        assert_eq!(refreshed.scan.documents[0].title, "Updated");
    }

    #[test]
    fn discovers_published_documents_and_skips_snapshots_and_machine_files() {
        let dir = tempfile::tempdir().unwrap();
        write(
            dir.path(),
            "app/modus/knowledge/domain/orders/SKILL.md",
            "---\nname: orders\ndisplayName: 订单\ndescription: 订单知识\n---\n# Orders",
        );
        write(
            dir.path(),
            "app/modus/knowledge/architecture-overview.md",
            "# Architecture",
        );
        write(dir.path(), "app/.modus/cache/internal.md", "# Internal");
        write(dir.path(), "app/modus/plans/plan.md", "# Plan");
        write(
            dir.path(),
            "evaluation/copy/modus/knowledge/domain/a.md",
            "# Copy",
        );
        write(
            dir.path(),
            "tests/fixtures/demo/modus/knowledge/example.md",
            "# Fixture",
        );
        let result = scan(dir.path(), false).unwrap();
        assert_eq!(result.documents.len(), 2);
        assert!(result.warnings.is_empty());
        let domain = result
            .documents
            .iter()
            .find(|d| d.category == "domain")
            .unwrap();
        assert_eq!(domain.title, "订单");
        assert_eq!(domain.description.as_deref(), Some("订单知识"));
        assert_eq!(domain.project_name, "app");
        assert_eq!(scan(dir.path(), true).unwrap().documents.len(), 4);
        assert_eq!(
            scan(&dir.path().join("app/modus/knowledge"), false)
                .unwrap()
                .documents
                .len(),
            2
        );
    }
    #[test]
    fn bounded_reads_and_invalid_roots_fail_explicitly() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("large.md");
        std::fs::write(&path, vec![b'x'; MAX_DOCUMENT_BYTES as usize + 1]).unwrap();
        assert!(read_document(&path).is_err());
        assert!(scan(&path, false).is_err());
        assert!(scan(&dir.path().join("missing"), false).is_err());
    }
    #[test]
    fn reads_only_markdown_inside_selected_knowledge_tree() {
        let dir = tempfile::tempdir().unwrap();
        write(dir.path(), "app/modus/knowledge/a.md", "# Published");
        write(dir.path(), "app/modus/plans/a.md", "# Plan");
        write(dir.path(), "other/modus/knowledge/a.md", "# Other");
        let root = dir.path().join("app");
        assert_eq!(
            load_document(&root, &root.join("modus/knowledge/a.md")).unwrap(),
            "# Published"
        );
        assert!(load_document(&root, &root.join("modus/plans/a.md")).is_err());
        assert!(load_document(&root, &dir.path().join("other/modus/knowledge/a.md")).is_err());
    }
    #[cfg(unix)]
    #[test]
    fn ignores_symlinked_documents_and_directories() {
        let dir = tempfile::tempdir().unwrap();
        write(dir.path(), "app/modus/knowledge/real.md", "# Real");
        let knowledge = dir.path().join("app/modus/knowledge");
        std::os::unix::fs::symlink(knowledge.join("real.md"), knowledge.join("alias.md")).unwrap();
        std::os::unix::fs::symlink(&knowledge, knowledge.join("loop")).unwrap();
        assert_eq!(scan(dir.path(), false).unwrap().documents.len(), 1);
    }

    #[test]
    fn builds_graph_links_handoffs_and_enforces_hash_lock_on_save() {
        let dir = tempfile::tempdir().unwrap();
        let project = dir.path().join("demo");
        write(
            &project,
            "modus/knowledge/architecture-overview.md",
            "# 架构总览\n\n参考 [订单域](domain/orders/SKILL.md) 与 [支付域](domain/payments/SKILL.md)。\n\n## 业务域之间的关系\n\n| 上游域 | 下游域 | 协作说明 | 依据 |\n| --- | --- | --- | --- |\n| orders | payments | 订单创建后发起支付单 | [跨领域流转](cross-domain/checkout-flow.md) |\n",
        );
        write(
            &project,
            "modus/knowledge/domain/orders/SKILL.md",
            "---\nname: orders\ndisplayName: 订单域\n---\n# 订单域\n\n查看 [跨领域流转](../../cross-domain/checkout-flow.md)\n",
        );
        write(
            &project,
            "modus/knowledge/domain/payments/SKILL.md",
            "---\nname: payments\ndisplayName: 支付域\n---\n# 支付域\n",
        );
        write(
            &project,
            "modus/knowledge/cross-domain/checkout-flow.md",
            "# 结算流转\n",
        );

        let graph = build_project_knowledge_graph("p1", "demo", &project).unwrap();
        assert_eq!(graph.nodes.len(), 4);
        assert_eq!(graph.handoffs.len(), 1);
        assert_eq!(graph.handoffs[0].from_node.as_deref(), Some("domain/orders/SKILL.md"));
        assert_eq!(graph.handoffs[0].to_node.as_deref(), Some("domain/payments/SKILL.md"));
        assert_eq!(
            graph.handoffs[0].evidence_path.as_deref(),
            Some("cross-domain/checkout-flow.md")
        );

        let doc = load_project_knowledge_doc("p1", &project, "cross-domain/checkout-flow.md").unwrap();
        let saved = save_project_knowledge_doc(
            "p1",
            &project,
            "cross-domain/checkout-flow.md",
            "# 结算流转 v2\n",
            Some(&doc.content_hash),
        )
        .unwrap();
        assert_eq!(saved.title, "结算流转 v2");

        // Stale hash must be rejected.
        let conflict = save_project_knowledge_doc(
            "p1",
            &project,
            "cross-domain/checkout-flow.md",
            "# 覆盖尝试\n",
            Some(&doc.content_hash),
        );
        assert!(conflict.is_err());

        // Path traversal must be rejected.
        assert!(save_project_knowledge_doc("p1", &project, "../escape.md", "# x", None).is_err());
    }

    #[test]
    fn classifies_canonical_modus_knowledge_hierarchy_roles() {
        assert_eq!(
            classify_knowledge_doc("architecture-overview.md"),
            ("overview".into(), "overview".into())
        );
        assert_eq!(
            classify_knowledge_doc("domain/expense/SKILL.md"),
            ("domain".into(), "domain/expense".into())
        );
        assert_eq!(
            classify_knowledge_doc("domain/expense/references/api.md"),
            ("reference".into(), "domain/expense".into())
        );
        assert_eq!(
            classify_knowledge_doc("domain/expense/references/modules/budget.md"),
            ("module".into(), "domain/expense".into())
        );
        assert_eq!(
            classify_knowledge_doc("domain/expense/references/business/meta/index.md"),
            ("business".into(), "domain/expense".into())
        );
        assert_eq!(
            classify_knowledge_doc("constraint/team-standard.md"),
            ("constraint".into(), "constraint".into())
        );
        assert_eq!(
            classify_knowledge_doc("cross-domain/checkout-flow.md"),
            ("cross_domain".into(), "cross-domain".into())
        );
    }
}
