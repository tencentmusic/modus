import type { KnowledgeGraphNode } from "../../lib/tauri";

export type KnowledgeKind =
  | "overview"
  | "domain"
  | "reference"
  | "module"
  | "business"
  | "constraint"
  | "cross_domain"
  | "guide"
  | "other";

export interface KnowledgeHierarchy {
  rootPath: string | null;
  roots: string[];
  nodeByPath: Map<string, KnowledgeGraphNode>;
  kindByPath: Map<string, KnowledgeKind>;
  parentByPath: Map<string, string | null>;
  childrenByPath: Map<string, string[]>;
  depthByPath: Map<string, number>;
  descendantCountByPath: Map<string, number>;
  maxDepth: number;
  getAncestorChain: (relativePath: string) => string[];
}

export interface KnowledgeTreeItem {
  id: string;
  label: string;
  rawLabel: string;
  folderLabelKey?: string;
  relativePath: string | null;
  kind: KnowledgeKind | "folder";
  docCount: number;
  children: KnowledgeTreeItem[];
}

export interface KnowledgeTreeSection {
  id: string;
  kind: KnowledgeKind;
  labelKey: string;
  docCount: number;
  items: KnowledgeTreeItem[];
}

const ENTRY_FILENAMES = new Set(["skill.md", "readme.md", "index.md"]);

const CANONICAL_TOPIC_ORDER: Record<string, number> = {
  "api.md": 1,
  "object.md": 2,
  "rule.md": 3,
  "state_machine.md": 4,
  "downstream.md": 5,
  "infrastructure.md": 6,
};

const FOLDER_LABEL_KEYS: Record<string, string> = {
  modules: "knowledge.folderModules",
  module: "knowledge.folderModules",
  business: "knowledge.folderBusiness",
  meta: "knowledge.folderMeta",
  experience: "knowledge.folderExperience",
  scenario: "knowledge.folderScenario",
  references: "knowledge.folderReferences",
  reference: "knowledge.folderReferences",
  constraint: "knowledge.groupConstraint",
  constraints: "knowledge.groupConstraint",
};

const SECTION_ORDER: Array<{ kind: KnowledgeKind; labelKey: string }> = [
  { kind: "overview", labelKey: "knowledge.groupOverview" },
  { kind: "domain", labelKey: "knowledge.groupDomain" },
  { kind: "cross_domain", labelKey: "knowledge.groupCrossDomain" },
  { kind: "constraint", labelKey: "knowledge.groupConstraint" },
  { kind: "guide", labelKey: "knowledge.groupGuide" },
  { kind: "reference", labelKey: "knowledge.groupReference" },
  { kind: "other", labelKey: "knowledge.groupOther" },
];

export function isEntryFile(filename: string): boolean {
  return ENTRY_FILENAMES.has(filename.toLowerCase());
}

/**
 * 根据相对路径推断 Modus 知识文档的语义角色，确保领域子文档不会全部被平铺成一级业务域。
 */
export function resolveNodeKind(node: Pick<KnowledgeGraphNode, "relative_path" | "kind">): KnowledgeKind {
  const normalized = node.relative_path.replace(/\\/g, "/");
  const parts = normalized.split("/").filter(Boolean);
  if (parts.length <= 1) {
    return "overview";
  }
  const top = parts[0].toLowerCase();
  if (top === "domain" || top === "domains") {
    if (parts.length === 2 || (parts.length === 3 && isEntryFile(parts[2]))) {
      return "domain";
    }
    const subParts = parts.slice(2).map((p) => p.toLowerCase());
    if (subParts.includes("modules") || subParts.includes("module")) {
      return "module";
    }
    if (subParts.includes("business")) {
      return "business";
    }
    return "reference";
  }
  if (top === "constraint" || top === "constraints") {
    return "constraint";
  }
  if (top === "cross-domain" || top === "cross_domain") {
    return "cross_domain";
  }
  if (top === "guides" || top === "guide" || top === "workflows" || top === "workflow") {
    return "guide";
  }
  if (top === "references" || top === "reference" || top === "adr" || top === "adrs") {
    return "reference";
  }
  if (
    node.kind === "overview" ||
    node.kind === "domain" ||
    node.kind === "reference" ||
    node.kind === "module" ||
    node.kind === "business" ||
    node.kind === "constraint" ||
    node.kind === "cross_domain" ||
    node.kind === "guide"
  ) {
    return node.kind;
  }
  return "other";
}

function sectionKindForPath(relativePath: string, resolvedKind: KnowledgeKind): KnowledgeKind {
  const top = relativePath.replace(/\\/g, "/").split("/")[0]?.toLowerCase() ?? "";
  if (top === "domain" || top === "domains") return "domain";
  if (top === "constraint" || top === "constraints") return "constraint";
  if (top === "cross-domain" || top === "cross_domain") return "cross_domain";
  if (top === "guides" || top === "guide" || top === "workflows" || top === "workflow") return "guide";
  if (top === "references" || top === "reference" || top === "adr" || top === "adrs") return "reference";
  if (resolvedKind === "overview") return "overview";
  return "other";
}

function findEntryInDir(dir: string, byLowerPath: Map<string, string>): string | null {
  const prefix = dir ? `${dir}/` : "";
  for (const name of ["skill.md", "readme.md", "index.md"]) {
    const hit = byLowerPath.get(`${prefix}${name}`.toLowerCase());
    if (hit) return hit;
  }
  return null;
}

function compareSiblingNodes(
  a: KnowledgeGraphNode,
  b: KnowledgeGraphNode,
  kindByPath: Map<string, KnowledgeKind>
): number {
  const kindRank = (p: string): number => {
    const k = kindByPath.get(p) ?? "other";
    switch (k) {
      case "overview":
        return 0;
      case "domain":
        return 1;
      case "cross_domain":
        return 2;
      case "constraint":
        return 3;
      case "guide":
        return 4;
      case "reference":
        return 5;
      case "module":
        return 6;
      case "business":
        return 7;
      default:
        return 8;
    }
  };
  const ra = kindRank(a.relative_path);
  const rb = kindRank(b.relative_path);
  if (ra !== rb) return ra - rb;

  const fa = a.relative_path.split("/").pop()?.toLowerCase() ?? "";
  const fb = b.relative_path.split("/").pop()?.toLowerCase() ?? "";
  const ta = CANONICAL_TOPIC_ORDER[fa] ?? 99;
  const tb = CANONICAL_TOPIC_ORDER[fb] ?? 99;
  if (ta !== tb) return ta - tb;

  return a.title.localeCompare(b.title, "zh-Hans-CN") || a.relative_path.localeCompare(b.relative_path);
}

/**
 * 构建知识文档的真实父子层级树（用于星图分层布局、折叠统计与路径面包屑）。
 */
export function buildKnowledgeHierarchy(nodes: KnowledgeGraphNode[]): KnowledgeHierarchy {
  const nodeByPath = new Map<string, KnowledgeGraphNode>();
  const kindByPath = new Map<string, KnowledgeKind>();
  const byLowerPath = new Map<string, string>();

  for (const node of nodes) {
    nodeByPath.set(node.relative_path, node);
    kindByPath.set(node.relative_path, resolveNodeKind(node));
    byLowerPath.set(node.relative_path.toLowerCase(), node.relative_path);
  }

  const rootNode =
    nodes.find((n) => n.relative_path.toLowerCase() === "architecture-overview.md") ??
    nodes.find((n) => kindByPath.get(n.relative_path) === "overview") ??
    nodes[0] ??
    null;
  const rootPath = rootNode?.relative_path ?? null;

  // 若某个 domain/<slug>/ 下缺少 SKILL.md / README.md / index.md，则挑最浅层文档作为该域兜底根。
  const domainFallbackEntry = new Map<string, string>();
  for (const node of nodes) {
    const parts = node.relative_path.split("/");
    if (parts.length >= 3 && (parts[0] === "domain" || parts[0] === "domains")) {
      const domainDir = `${parts[0]}/${parts[1]}`;
      if (!findEntryInDir(domainDir, byLowerPath)) {
        const existing = domainFallbackEntry.get(domainDir);
        if (
          !existing ||
          parts.length < existing.split("/").length ||
          (parts.length === existing.split("/").length && node.relative_path < existing)
        ) {
          domainFallbackEntry.set(domainDir, node.relative_path);
        }
      }
    }
  }

  const parentByPath = new Map<string, string | null>();
  for (const node of nodes) {
    const rel = node.relative_path;
    if (rel === rootPath) {
      parentByPath.set(rel, null);
      continue;
    }

    const parts = rel.split("/");
    const fileName = parts[parts.length - 1] ?? "";
    let foundParent: string | null = null;

    // 1. 同目录非入口文件优先挂在同目录入口文档下（如 business/foo.md -> business/index.md）
    if (parts.length >= 2 && !isEntryFile(fileName)) {
      const sameDir = parts.slice(0, -1).join("/");
      const sameDirEntry = findEntryInDir(sameDir, byLowerPath);
      if (sameDirEntry && sameDirEntry !== rel) {
        foundParent = sameDirEntry;
      }
    }

    // 2. 沿目录层级向上查找最近的父文档（支持同名专题分片如 api/x.md -> api.md，以及目录入口 SKILL.md/index.md）
    if (!foundParent) {
      const startDepth = isEntryFile(fileName) ? parts.length - 2 : parts.length - 1;
      for (let d = startDepth; d >= 1; d -= 1) {
        const dirPath = parts.slice(0, d).join("/");
        // 检查同名文档（例如 domain/x/references/api/orders.md -> domain/x/references/api.md）
        const siblingDoc = byLowerPath.get(`${dirPath}.md`.toLowerCase());
        if (siblingDoc && siblingDoc !== rel) {
          foundParent = siblingDoc;
          break;
        }
        // 检查该目录的入口文档（例如 domain/x/SKILL.md 或 business/index.md）
        const dirEntry = findEntryInDir(dirPath, byLowerPath);
        if (dirEntry && dirEntry !== rel) {
          foundParent = dirEntry;
          break;
        }
        // 兜底：domain/<slug> 无入口文件时挂到该域最浅文档
        const fallback = domainFallbackEntry.get(dirPath);
        if (fallback && fallback !== rel) {
          foundParent = fallback;
          break;
        }
      }
    }

    if (!foundParent && rootPath && rootPath !== rel) {
      foundParent = rootPath;
    }

    parentByPath.set(rel, foundParent);
  }

  // 防环校验并构建 children 映射
  const childrenByPath = new Map<string, string[]>();
  for (const node of nodes) {
    childrenByPath.set(node.relative_path, []);
  }
  const roots: string[] = [];

  for (const node of nodes) {
    const rel = node.relative_path;
    let parent = parentByPath.get(rel) ?? null;
    if (parent) {
      const seen = new Set<string>([rel]);
      let cursor: string | null = parent;
      while (cursor) {
        if (seen.has(cursor)) {
          parent = null;
          parentByPath.set(rel, null);
          break;
        }
        seen.add(cursor);
        cursor = parentByPath.get(cursor) ?? null;
      }
    }
    if (parent && childrenByPath.has(parent)) {
      childrenByPath.get(parent)!.push(rel);
    } else {
      roots.push(rel);
    }
  }

  for (const [key, list] of childrenByPath) {
    list.sort((a, b) => compareSiblingNodes(nodeByPath.get(a)!, nodeByPath.get(b)!, kindByPath));
    childrenByPath.set(key, list);
  }
  roots.sort((a, b) => {
    if (a === rootPath) return -1;
    if (b === rootPath) return 1;
    return compareSiblingNodes(nodeByPath.get(a)!, nodeByPath.get(b)!, kindByPath);
  });

  const depthByPath = new Map<string, number>();
  const descendantCountByPath = new Map<string, number>();
  let maxDepth = 0;

  const visit = (path: string, depth: number): number => {
    depthByPath.set(path, depth);
    if (depth > maxDepth) maxDepth = depth;
    let total = 0;
    for (const child of childrenByPath.get(path) ?? []) {
      total += 1 + visit(child, depth + 1);
    }
    descendantCountByPath.set(path, total);
    return total;
  };
  for (const r of roots) {
    visit(r, 0);
  }

  const getAncestorChain = (relativePath: string): string[] => {
    const chain: string[] = [];
    const seen = new Set<string>();
    let cursor: string | null = relativePath;
    while (cursor && nodeByPath.has(cursor) && !seen.has(cursor)) {
      seen.add(cursor);
      chain.push(cursor);
      cursor = parentByPath.get(cursor) ?? null;
    }
    return chain.reverse();
  };

  return {
    rootPath,
    roots,
    nodeByPath,
    kindByPath,
    parentByPath,
    childrenByPath,
    depthByPath,
    descendantCountByPath,
    maxDepth,
    getAncestorChain,
  };
}

interface DirTrieNode {
  segment: string;
  dirPath: string;
  files: KnowledgeGraphNode[];
  subdirs: Map<string, DirTrieNode>;
}

function createDirTrie(segment: string, dirPath: string): DirTrieNode {
  return { segment, dirPath, files: [], subdirs: new Map() };
}

function sortTreeItems(items: KnowledgeTreeItem[]): KnowledgeTreeItem[] {
  return items.sort((a, b) => {
    // 专题文档在前，普通文件其次，目录文件夹在后（业务域分支按名称排）
    const rank = (item: KnowledgeTreeItem): number => {
      if (item.kind === "domain") return 1;
      if (item.kind === "overview") return 0;
      if (item.kind === "reference") return 2;
      if (item.kind === "constraint") return 2;
      if (item.kind === "cross_domain") return 2;
      if (item.kind === "guide") return 2;
      if (item.kind === "module") return 3;
      if (item.kind === "business") return 4;
      if (item.kind === "folder") {
        const seg = item.rawLabel.toLowerCase();
        if (seg === "modules" || seg === "module") return 3;
        if (seg === "business") return 4;
        return 5;
      }
      return 6;
    };
    const ra = rank(a);
    const rb = rank(b);
    if (ra !== rb) return ra - rb;

    const ta = CANONICAL_TOPIC_ORDER[a.rawLabel.toLowerCase()] ?? 99;
    const tb = CANONICAL_TOPIC_ORDER[b.rawLabel.toLowerCase()] ?? 99;
    if (ta !== tb) return ta - tb;

    return a.label.localeCompare(b.label, "zh-Hans-CN") || a.rawLabel.localeCompare(b.rawLabel);
  });
}

function buildItemsFromTrie(
  trie: DirTrieNode,
  allNodeByLowerPath: Map<string, KnowledgeGraphNode>,
  options: { unwrapReferencesDir: boolean }
): KnowledgeTreeItem[] {
  const items: KnowledgeTreeItem[] = [];
  const consumedSubdirs = new Set<string>();

  // 将同名目录（例如 api.md 与 api/，team-standard.md 与 team-standard/）折叠到对应文档节点下
  for (const file of trie.files) {
    const fileName = file.relative_path.split("/").pop() ?? file.relative_path;
    const stem = fileName.replace(/\.md$/i, "");
    const matchingSubdir = trie.subdirs.get(stem) ?? trie.subdirs.get(stem.toLowerCase());
    let children: KnowledgeTreeItem[] = [];
    if (matchingSubdir) {
      consumedSubdirs.add(matchingSubdir.segment);
      children = buildItemsFromTrie(matchingSubdir, allNodeByLowerPath, options);
    }
    const childDocs = children.reduce((sum, c) => sum + c.docCount, 0);
    items.push({
      id: file.relative_path,
      label: file.title,
      rawLabel: fileName,
      relativePath: file.relative_path,
      kind: resolveNodeKind(file),
      docCount: 1 + childDocs,
      children,
    });
  }

  for (const [seg, sub] of trie.subdirs) {
    if (consumedSubdirs.has(seg)) continue;

    // 领域目录下的 references/ 仅作容器包装且无独立入口文档时，直接透传子项减少冗余缩进
    const subEntryInFiltered = sub.files.find((f) => isEntryFile(f.relative_path.split("/").pop() ?? ""));
    if (
      options.unwrapReferencesDir &&
      seg.toLowerCase() === "references" &&
      !subEntryInFiltered
    ) {
      items.push(...buildItemsFromTrie(sub, allNodeByLowerPath, options));
      continue;
    }

    const entryNode =
      subEntryInFiltered ??
      allNodeByLowerPath.get(`${sub.dirPath}/skill.md`.toLowerCase()) ??
      allNodeByLowerPath.get(`${sub.dirPath}/readme.md`.toLowerCase()) ??
      allNodeByLowerPath.get(`${sub.dirPath}/index.md`.toLowerCase()) ??
      null;

    const remainingSub: DirTrieNode = subEntryInFiltered
      ? {
          ...sub,
          files: sub.files.filter((f) => f.relative_path !== subEntryInFiltered.relative_path),
        }
      : sub;

    const children = buildItemsFromTrie(remainingSub, allNodeByLowerPath, options);
    const childDocs = children.reduce((sum, c) => sum + c.docCount, 0);

    if (subEntryInFiltered) {
      items.push({
        id: subEntryInFiltered.relative_path,
        label: subEntryInFiltered.title,
        rawLabel: seg,
        relativePath: subEntryInFiltered.relative_path,
        kind: resolveNodeKind(subEntryInFiltered),
        docCount: 1 + childDocs,
        children,
      });
    } else if (children.length > 0) {
      // 搜索过滤后入口文档不在命中集内，但保留其语义标题作为父分支上下文
      const folderLabelKey = entryNode ? undefined : FOLDER_LABEL_KEYS[seg.toLowerCase()];
      items.push({
        id: `folder:${sub.dirPath}`,
        label: entryNode ? entryNode.title : seg,
        rawLabel: seg,
        folderLabelKey,
        relativePath: entryNode ? entryNode.relative_path : null,
        kind: entryNode ? resolveNodeKind(entryNode) : "folder",
        docCount: childDocs,
        children,
      });
    }
  }

  return sortTreeItems(items);
}

/**
 * 构建左侧文档目录树：按一级分类分节，节内保留真实多级目录与文档父子层级。
 */
export function buildKnowledgeTree(
  nodes: KnowledgeGraphNode[],
  query = ""
): KnowledgeTreeSection[] {
  const q = query.trim().toLowerCase();
  const filtered = nodes.filter(
    (n) =>
      !q ||
      n.title.toLowerCase().includes(q) ||
      n.relative_path.toLowerCase().includes(q) ||
      (n.description ?? "").toLowerCase().includes(q)
  );

  const allNodeByLowerPath = new Map<string, KnowledgeGraphNode>();
  for (const node of nodes) {
    allNodeByLowerPath.set(node.relative_path.toLowerCase(), node);
  }

  const buckets = new Map<KnowledgeKind, KnowledgeGraphNode[]>();
  for (const node of filtered) {
    const resolved = resolveNodeKind(node);
    const bucketKey = sectionKindForPath(node.relative_path, resolved);
    const list = buckets.get(bucketKey) ?? [];
    list.push(node);
    buckets.set(bucketKey, list);
  }

  const sections: KnowledgeTreeSection[] = [];
  for (const def of SECTION_ORDER) {
    const list = buckets.get(def.kind);
    if (!list || list.length === 0) continue;

    const rootTrie = createDirTrie("", "");
    for (const node of list) {
      const parts = node.relative_path.replace(/\\/g, "/").split("/").filter(Boolean);
      // 去掉已知的顶层分组目录前缀（如 domain/、constraint/、cross-domain/），避免重复一层外壳
      const stripTop =
        parts.length >= 2 &&
        (def.kind === "domain" ||
          def.kind === "constraint" ||
          def.kind === "cross_domain" ||
          def.kind === "guide" ||
          def.kind === "reference");
      const dirSegments = stripTop ? parts.slice(1, -1) : parts.slice(0, -1);
      const basePrefix = stripTop ? parts[0] : "";

      let cursor = rootTrie;
      let accPath = basePrefix;
      for (const seg of dirSegments) {
        accPath = accPath ? `${accPath}/${seg}` : seg;
        let next = cursor.subdirs.get(seg);
        if (!next) {
          next = createDirTrie(seg, accPath);
          cursor.subdirs.set(seg, next);
        }
        cursor = next;
      }
      cursor.files.push(node);
    }

    const items = buildItemsFromTrie(rootTrie, allNodeByLowerPath, {
      unwrapReferencesDir: def.kind === "domain",
    });

    sections.push({
      id: `section:${def.kind}`,
      kind: def.kind,
      labelKey: def.labelKey,
      docCount: list.length,
      items,
    });
  }

  return sections;
}

/**
 * 找出包含目标文档路径的所有祖先树节点 ID，用于选中文档时自动展开目录树分支。
 */
export function collectAncestorTreeIds(
  sections: KnowledgeTreeSection[],
  targetRelativePath: string | null
): Set<string> {
  const result = new Set<string>();
  if (!targetRelativePath) return result;

  const searchItems = (items: KnowledgeTreeItem[], trail: string[]): boolean => {
    for (const item of items) {
      if (item.relativePath === targetRelativePath) {
        for (const id of trail) result.add(id);
        return true;
      }
      if (item.children.length > 0 && searchItems(item.children, [...trail, item.id])) {
        return true;
      }
    }
    return false;
  };

  for (const section of sections) {
    if (searchItems(section.items, [section.id])) {
      break;
    }
  }
  return result;
}
