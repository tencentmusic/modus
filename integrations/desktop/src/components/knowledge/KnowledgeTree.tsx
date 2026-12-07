import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Search,
  ChevronDown,
  ChevronRight,
  FileText,
  Folder,
  FolderOpen,
  Code2,
  ChevronsUpDown,
} from "lucide-react";
import type { KnowledgeGraphNode } from "../../lib/tauri";
import { cn } from "../../utils";
import {
  buildKnowledgeTree,
  collectAncestorTreeIds,
  type KnowledgeTreeItem,
} from "./knowledgeHierarchy";

interface Props {
  nodes: KnowledgeGraphNode[];
  selectedPath: string | null;
  onSelect: (relativePath: string) => void;
}

function collectAllBranchIds(items: KnowledgeTreeItem[], out: Set<string>) {
  for (const item of items) {
    if (item.children.length > 0) {
      out.add(item.id);
      collectAllBranchIds(item.children, out);
    }
  }
}

export function KnowledgeTree({ nodes, selectedPath, onSelect }: Props) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [showRawNames, setShowRawNames] = useState(false);
  const [collapsedSections, setCollapsedSections] = useState<Set<string>>(new Set());
  const [expandedItems, setExpandedItems] = useState<Set<string>>(new Set());
  // 允许用户显式折叠当前选中文档所在的祖先分支，同时切换文档时自动重新展开新路径
  const [suppressedAutoExpand, setSuppressedAutoExpand] = useState<Set<string>>(new Set());

  const sections = useMemo(() => buildKnowledgeTree(nodes, query), [nodes, query]);
  const isSearching = query.trim().length > 0;

  const allBranchIds = useMemo(() => {
    const ids = new Set<string>();
    for (const section of sections) {
      collectAllBranchIds(section.items, ids);
    }
    return ids;
  }, [sections]);

  const selectedAncestors = useMemo(
    () => collectAncestorTreeIds(sections, selectedPath),
    [sections, selectedPath]
  );

  const selectionScope = selectedPath ?? "";

  const isSectionCollapsed = (sectionId: string) => {
    if (isSearching) return false;
    const autoOpen =
      selectedAncestors.has(sectionId) &&
      !suppressedAutoExpand.has(`${selectionScope}::${sectionId}`);
    if (autoOpen) return false;
    return collapsedSections.has(sectionId);
  };

  const isItemExpanded = (itemId: string) => {
    if (isSearching) return true;
    if (expandedItems.has(itemId)) return true;
    return (
      selectedAncestors.has(itemId) && !suppressedAutoExpand.has(`${selectionScope}::${itemId}`)
    );
  };

  const toggleSection = (sectionId: string) => {
    const currentlyCollapsed = isSectionCollapsed(sectionId);
    const scopeKey = `${selectionScope}::${sectionId}`;
    setCollapsedSections((prev) => {
      const next = new Set(prev);
      if (currentlyCollapsed) next.delete(sectionId);
      else next.add(sectionId);
      return next;
    });
    setSuppressedAutoExpand((prev) => {
      const next = new Set(prev);
      if (currentlyCollapsed) next.delete(scopeKey);
      else if (selectedAncestors.has(sectionId)) next.add(scopeKey);
      return next;
    });
  };

  const toggleItem = (itemId: string) => {
    const currentlyExpanded = isItemExpanded(itemId);
    const scopeKey = `${selectionScope}::${itemId}`;
    setExpandedItems((prev) => {
      const next = new Set(prev);
      if (currentlyExpanded) next.delete(itemId);
      else next.add(itemId);
      return next;
    });
    setSuppressedAutoExpand((prev) => {
      const next = new Set(prev);
      if (currentlyExpanded && selectedAncestors.has(itemId)) next.add(scopeKey);
      else next.delete(scopeKey);
      return next;
    });
  };

  const allExpanded = allBranchIds.size > 0 && expandedItems.size >= allBranchIds.size;

  const handleToggleExpandAll = () => {
    if (allExpanded) {
      setExpandedItems(new Set());
      const nextSuppressed = new Set<string>();
      for (const id of selectedAncestors) {
        if (!id.startsWith("section:")) {
          nextSuppressed.add(`${selectionScope}::${id}`);
        }
      }
      setSuppressedAutoExpand(nextSuppressed);
    } else {
      setCollapsedSections(new Set());
      setSuppressedAutoExpand(new Set());
      setExpandedItems(new Set(allBranchIds));
    }
  };

  const renderItem = (item: KnowledgeTreeItem, depth: number) => {
    const hasChildren = item.children.length > 0;
    const isExpanded = isItemExpanded(item.id);
    const isActive = item.relativePath !== null && item.relativePath === selectedPath;
    const displayLabel = showRawNames
      ? item.rawLabel
      : item.folderLabelKey
        ? t(item.folderLabelKey)
        : item.label;

    const handleRowClick = () => {
      if (item.relativePath) {
        onSelect(item.relativePath);
        if (hasChildren && !isExpanded) {
          toggleItem(item.id);
        }
      } else if (hasChildren) {
        toggleItem(item.id);
      }
    };

    return (
      <div key={item.id}>
        <div
          className={cn(
            "group flex items-center gap-1 rounded-lg border px-1.5 py-1 transition-colors",
            isActive
              ? "border-accent-border bg-accent-bg text-accent"
              : "border-transparent text-tertiary hover:bg-surface-hover hover:text-primary"
          )}
        >
          {hasChildren ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                toggleItem(item.id);
              }}
              aria-label={isExpanded ? t("knowledge.collapseBranch") : t("knowledge.expandBranch")}
              className="flex h-4 w-4 shrink-0 items-center justify-center rounded-md text-faint hover:bg-surface-active hover:text-primary outline-none"
            >
              {isExpanded ? (
                <ChevronDown className="h-3 w-3" />
              ) : (
                <ChevronRight className="h-3 w-3" />
              )}
            </button>
          ) : (
            <span className="h-4 w-4 shrink-0" />
          )}

          <button
            type="button"
            onClick={handleRowClick}
            title={item.relativePath ?? item.rawLabel}
            className="flex min-w-0 flex-1 items-center gap-1.5 text-left outline-none"
          >
            {hasChildren ? (
              isExpanded ? (
                <FolderOpen
                  className={cn(
                    "h-3.5 w-3.5 shrink-0",
                    isActive ? "text-accent" : "text-muted"
                  )}
                />
              ) : (
                <Folder
                  className={cn(
                    "h-3.5 w-3.5 shrink-0",
                    isActive ? "text-accent" : "text-muted"
                  )}
                />
              )
            ) : (
              <FileText
                className={cn(
                  "h-3.5 w-3.5 shrink-0",
                  isActive ? "text-accent" : "text-faint"
                )}
              />
            )}

            <span
              className={cn(
                "min-w-0 flex-1 truncate text-[12px]",
                hasChildren || isActive ? "font-medium" : "font-normal",
                showRawNames && "font-mono text-[11px]"
              )}
            >
              {displayLabel}
            </span>

            {hasChildren && (
              <span className="shrink-0 rounded-full bg-background px-1.5 py-0.5 text-[11px] tabular-nums text-faint">
                {item.docCount}
              </span>
            )}
          </button>
        </div>

        {hasChildren && isExpanded && (
          <div
            className={cn(
              "mt-0.5 space-y-0.5 border-l border-border-subtle pl-1.5",
              depth === 0 ? "ml-3" : "ml-2.5"
            )}
          >
            {item.children.map((child) => renderItem(child, depth + 1))}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="flex h-full flex-col overflow-hidden rounded-xl border border-border-subtle bg-surface">
      <div className="border-b border-border-subtle bg-bg-secondary p-2.5">
        <div className="flex items-center gap-2 rounded-lg border border-border-subtle bg-background px-2.5 py-1.5">
          <Search className="h-3.5 w-3.5 shrink-0 text-muted" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("knowledge.treeSearchPlaceholder")}
            className="w-full bg-transparent text-[12px] text-primary outline-none placeholder:text-faint"
          />
        </div>
        <div className="mt-2 flex items-center justify-between gap-1 px-0.5">
          <span className="text-[11px] text-muted">
            {t("knowledge.docCount", { count: nodes.length })}
          </span>
          <div className="flex items-center gap-1">
            {allBranchIds.size > 0 && (
              <button
                type="button"
                onClick={handleToggleExpandAll}
                title={allExpanded ? t("knowledge.collapseAll") : t("knowledge.expandAll")}
                className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-muted transition-colors hover:bg-surface-hover hover:text-secondary outline-none"
              >
                <ChevronsUpDown className="h-3 w-3" />
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowRawNames((v) => !v)}
              className={cn(
                "inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] transition-colors outline-none",
                showRawNames
                  ? "bg-accent-bg text-accent-light"
                  : "text-muted hover:bg-surface-hover hover:text-secondary"
              )}
            >
              <Code2 className="h-3 w-3" />
              {t("knowledge.rawFilenameToggle")}
            </button>
          </div>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-2 scrollbar-hide">
        {sections.length === 0 ? (
          <div className="py-8 text-center text-[12px] text-muted">
            {t("knowledge.treeEmpty")}
          </div>
        ) : (
          <div className="space-y-2.5">
            {sections.map((section) => {
              const collapsed = isSectionCollapsed(section.id);
              return (
                <div key={section.id}>
                  <button
                    type="button"
                    onClick={() => toggleSection(section.id)}
                    className="flex w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-[11px] font-semibold uppercase tracking-[0.05em] text-muted hover:text-primary outline-none"
                  >
                    {collapsed ? (
                      <ChevronRight className="h-3 w-3 shrink-0" />
                    ) : (
                      <ChevronDown className="h-3 w-3 shrink-0" />
                    )}
                    <span className="flex-1 truncate">{t(section.labelKey)}</span>
                    <span className="tabular-nums text-faint">{section.docCount}</span>
                  </button>

                  {!collapsed && (
                    <div className="mt-0.5 space-y-0.5">
                      {section.items.map((item) => renderItem(item, 0))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
