import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Search, ChevronDown, ChevronRight, FileText, Code2 } from "lucide-react";
import type { KnowledgeGraphNode } from "../../lib/tauri";
import { cn } from "../../utils";

interface Props {
  nodes: KnowledgeGraphNode[];
  selectedPath: string | null;
  onSelect: (relativePath: string) => void;
}

const KIND_ORDER = ["overview", "domain", "cross_domain", "guide", "reference", "other"] as const;

const KIND_LABEL_KEY: Record<string, string> = {
  overview: "knowledge.groupOverview",
  domain: "knowledge.groupDomain",
  cross_domain: "knowledge.groupCrossDomain",
  guide: "knowledge.groupGuide",
  reference: "knowledge.groupReference",
  other: "knowledge.groupOther",
};

export function KnowledgeTree({ nodes, selectedPath, onSelect }: Props) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [showRawNames, setShowRawNames] = useState(false);
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set());

  const grouped = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = nodes.filter(
      (n) =>
        !q ||
        n.title.toLowerCase().includes(q) ||
        n.relative_path.toLowerCase().includes(q) ||
        (n.description ?? "").toLowerCase().includes(q)
    );

    const map = new Map<string, KnowledgeGraphNode[]>();
    for (const node of filtered) {
      const bucket = KIND_ORDER.includes(node.kind as (typeof KIND_ORDER)[number])
        ? node.kind
        : "other";
      const list = map.get(bucket) ?? [];
      list.push(node);
      map.set(bucket, list);
    }

    return KIND_ORDER.filter((k) => (map.get(k)?.length ?? 0) > 0).map((k) => ({
      kind: k,
      label: t(KIND_LABEL_KEY[k] ?? "knowledge.groupOther"),
      items: map.get(k) ?? [],
    }));
  }, [nodes, query, t]);

  const toggleGroup = (kind: string) => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(kind)) next.delete(kind);
      else next.add(kind);
      return next;
    });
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
        <div className="mt-2 flex items-center justify-between px-0.5">
          <span className="text-[11px] text-muted">
            {t("knowledge.docCount", { count: nodes.length })}
          </span>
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

      <div className="flex-1 overflow-y-auto p-2 scrollbar-hide">
        {grouped.length === 0 ? (
          <div className="py-8 text-center text-[12px] text-muted">
            {t("knowledge.treeEmpty")}
          </div>
        ) : (
          <div className="space-y-2">
            {grouped.map((group) => {
              const collapsed = collapsedGroups.has(group.kind);
              return (
                <div key={group.kind}>
                  <button
                    type="button"
                    onClick={() => toggleGroup(group.kind)}
                    className="flex w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-[11px] font-semibold uppercase tracking-[0.05em] text-muted hover:text-primary outline-none"
                  >
                    {collapsed ? (
                      <ChevronRight className="h-3 w-3 shrink-0" />
                    ) : (
                      <ChevronDown className="h-3 w-3 shrink-0" />
                    )}
                    <span className="flex-1 truncate">{group.label}</span>
                    <span className="tabular-nums text-faint">{group.items.length}</span>
                  </button>

                  {!collapsed && (
                    <div className="mt-0.5 space-y-0.5">
                      {group.items.map((node) => {
                        const active = node.relative_path === selectedPath;
                        return (
                          <button
                            key={node.relative_path}
                            type="button"
                            onClick={() => onSelect(node.relative_path)}
                            title={node.relative_path}
                            className={cn(
                              "flex w-full items-start gap-2 rounded-lg px-2 py-1.5 text-left transition-colors outline-none",
                              active
                                ? "bg-surface-active text-primary"
                                : "text-tertiary hover:bg-surface-hover hover:text-secondary"
                            )}
                          >
                            <FileText
                              className={cn(
                                "mt-0.5 h-3.5 w-3.5 shrink-0",
                                active ? "text-accent" : "text-faint"
                              )}
                            />
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-[12px] font-medium">
                                {showRawNames ? node.relative_path : node.title}
                              </div>
                              {!showRawNames && (
                                <div className="truncate font-mono text-[11px] text-faint">
                                  {node.relative_path}
                                </div>
                              )}
                            </div>
                          </button>
                        );
                      })}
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
