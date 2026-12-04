import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  Search,
  Layers,
  Sparkles,
  Download,
  Settings as SettingsIcon,
  Folder,
  LayoutGrid,
  BookOpen,
  ArrowRight,
  Loader2,
} from "lucide-react";
import { useApp } from "../context/AppContext";
import * as api from "../lib/tauri";
import type { CrossProjectKnowledgeHit } from "../lib/tauri";
import { cn } from "../utils";

type ItemKind = "knowledge" | "project" | "preset" | "action";

interface PaletteItem {
  id: string;
  kind: ItemKind;
  label: string;
  sublabel?: string;
  badge?: string;
  icon: React.ReactNode;
  shortcut?: string;
  run: () => void;
}

export function CommandPalette() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { projects, skillGroups } = useApp();

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [docHits, setDocHits] = useState<CrossProjectKnowledgeHit[]>([]);
  const [searchingDocs, setSearchingDocs] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const close = useCallback(() => {
    setOpen(false);
    setQuery("");
    setDocHits([]);
    setActiveIndex(0);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable);

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        if (typing && !open) return;
        e.preventDefault();
        setOpen((prev) => !prev);
      } else if (e.key === "Escape" && open) {
        e.preventDefault();
        close();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, close]);

  useEffect(() => {
    if (open) {
      setActiveIndex(0);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  // Debounced cross-project knowledge search when typing inside ⌘K
  useEffect(() => {
    if (!open) return;
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setDocHits([]);
      setSearchingDocs(false);
      return;
    }
    let cancelled = false;
    setSearchingDocs(true);
    const timer = setTimeout(() => {
      api
        .searchRegisteredProjectsKnowledge(trimmed, 12)
        .then((hits) => {
          if (!cancelled) setDocHits(hits);
        })
        .catch(() => {
          if (!cancelled) setDocHits([]);
        })
        .finally(() => {
          if (!cancelled) setSearchingDocs(false);
        });
    }, 180);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [open, query]);

  const items = useMemo<PaletteItem[]>(() => {
    const q = query.trim().toLowerCase();

    const knowledgeItems: PaletteItem[] = docHits.map((hit) => ({
      id: `doc:${hit.project_id}:${hit.relative_path}`,
      kind: "knowledge",
      label: hit.title,
      sublabel: hit.snippet || hit.relative_path,
      badge: hit.project_name,
      icon: <BookOpen className="h-3.5 w-3.5 text-brand-teal" />,
      run: () =>
        navigate(
          `/project/${hit.project_id}?tab=docs&doc=${encodeURIComponent(hit.relative_path)}`
        ),
    }));

    const projectItems: PaletteItem[] = projects
      .filter(
        (p) =>
          !q ||
          p.name.toLowerCase().includes(q) ||
          p.path.toLowerCase().includes(q) ||
          (p.git_branch ?? "").toLowerCase().includes(q)
      )
      .slice(0, 6)
      .map((p) => ({
        id: `proj:${p.id}`,
        kind: "project",
        label: p.name,
        sublabel: p.path,
        badge: p.git_branch || undefined,
        icon: <Folder className="h-3.5 w-3.5 text-accent" />,
        run: () => navigate(`/project/${p.id}`),
      }));

    const groupItems: PaletteItem[] = skillGroups
      .filter(
        (g) =>
          !q ||
          g.name.toLowerCase().includes(q) ||
          (g.description ?? "").toLowerCase().includes(q)
      )
      .slice(0, 6)
      .map((g) => ({
        id: `group:${g.id}`,
        kind: "preset",
        label: g.name,
        sublabel: g.description || t("skillGroups.memberCount", { count: g.members.length }),
        icon: <Layers className="h-3.5 w-3.5 text-brand-purple" />,
        run: () => navigate(`/presets?group=${encodeURIComponent(g.id)}`),
      }));

    const actionDefs: PaletteItem[] = [
      {
        id: "action:overview",
        kind: "action",
        label: t("nav.overview"),
        icon: <LayoutGrid className="h-3.5 w-3.5" />,
        run: () => navigate("/"),
      },
      {
        id: "action:skills",
        kind: "action",
        label: t("nav.skills"),
        icon: <Sparkles className="h-3.5 w-3.5" />,
        run: () => navigate("/skills"),
      },
      {
        id: "action:presets",
        kind: "action",
        label: t("nav.presets"),
        icon: <Layers className="h-3.5 w-3.5" />,
        run: () => navigate("/presets"),
      },
      {
        id: "action:install",
        kind: "action",
        label: t("nav.install"),
        icon: <Download className="h-3.5 w-3.5" />,
        run: () => navigate("/install"),
      },
      {
        id: "action:settings",
        kind: "action",
        label: t("sidebar.settings"),
        icon: <SettingsIcon className="h-3.5 w-3.5" />,
        shortcut: "⌘,",
        run: () => navigate("/settings"),
      },
    ];
    const actions = actionDefs.filter((a) => !q || a.label.toLowerCase().includes(q));

    return [...knowledgeItems, ...projectItems, ...groupItems, ...actions];
  }, [query, docHits, projects, skillGroups, navigate, t]);

  useEffect(() => {
    if (activeIndex >= items.length) setActiveIndex(0);
  }, [items.length, activeIndex]);

  useEffect(() => {
    if (!open) return;
    const el = listRef.current?.querySelector<HTMLDivElement>(
      `[data-palette-index="${activeIndex}"]`
    );
    el?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, open]);

  if (!open) return null;

  const groups: { kind: ItemKind; label: string }[] = [
    { kind: "knowledge", label: t("commandPalette.knowledge") },
    { kind: "project", label: t("commandPalette.projects") },
    { kind: "preset", label: t("commandPalette.presets") },
    { kind: "action", label: t("commandPalette.actions") },
  ];

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((i) => Math.min(i + 1, Math.max(items.length - 1, 0)));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const item = items[activeIndex];
      if (item) {
        item.run();
        close();
      }
    }
  };

  let flatIndex = 0;
  const rendered = groups
    .map((g) => {
      const groupItems = items.filter((it) => it.kind === g.kind);
      if (groupItems.length === 0) return null;
      return (
        <div key={g.kind}>
          <div className="px-4 pb-1 pt-3 font-mono text-[11px] uppercase tracking-[0.12em] text-faint">
            {g.label} · {groupItems.length}
          </div>
          {groupItems.map((item) => {
            const idx = flatIndex++;
            const active = idx === activeIndex;
            return (
              <div
                key={item.id}
                data-palette-index={idx}
                role="option"
                aria-selected={active}
                onMouseEnter={() => setActiveIndex(idx)}
                onClick={() => {
                  item.run();
                  close();
                }}
                className={cn(
                  "flex cursor-pointer items-center gap-3 px-4 py-2 text-[13px] transition-colors",
                  active ? "bg-accent-bg" : "hover:bg-surface-hover/60"
                )}
              >
                <span
                  className={cn(
                    "flex h-7 w-7 shrink-0 items-center justify-center rounded-md border",
                    active
                      ? "border-accent-border bg-surface text-accent"
                      : "border-border-subtle bg-surface text-muted"
                  )}
                >
                  {item.icon}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className={cn("truncate", active ? "font-medium text-accent" : "text-secondary")}>
                      {item.label}
                    </span>
                    {item.badge && (
                      <span className="shrink-0 rounded-full border border-border-subtle bg-surface px-2 py-0.5 font-mono text-[11px] text-muted">
                        {item.badge}
                      </span>
                    )}
                  </div>
                  {item.sublabel && (
                    <div className="truncate text-[12px] text-muted">{item.sublabel}</div>
                  )}
                </div>
                {item.shortcut && (
                  <span className="rounded-md border border-border-subtle bg-surface px-1.5 py-0.5 font-mono text-[11px] text-faint">
                    {item.shortcut}
                  </span>
                )}
                {active && <ArrowRight className="h-3.5 w-3.5 shrink-0 text-accent" />}
              </div>
            );
          })}
        </div>
      );
    })
    .filter(Boolean);

  return (
    <div
      className="fixed inset-0 z-[60] flex items-start justify-center bg-black/30 pt-[12vh] backdrop-blur-[2px]"
      onClick={close}
    >
      <div
        role="dialog"
        aria-label="Command palette"
        className="w-[min(680px,92vw)] overflow-hidden rounded-xl border border-border-subtle bg-surface shadow-2xl"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <div className="flex items-center gap-3 border-b border-border-subtle px-4 py-3">
          {searchingDocs ? (
            <Loader2 className="h-4 w-4 animate-spin text-accent" />
          ) : (
            <Search className="h-4 w-4 text-muted" />
          )}
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("commandPalette.placeholder")}
            className="flex-1 bg-transparent text-[14px] text-primary outline-none placeholder:text-faint"
          />
          <span className="rounded-md border border-border-subtle bg-surface-hover px-1.5 py-0.5 font-mono text-[11px] text-faint">
            ESC
          </span>
        </div>

        <div ref={listRef} className="max-h-[60vh] overflow-y-auto pb-2" role="listbox">
          {items.length === 0 ? (
            <div className="px-4 py-10 text-center text-[13px] text-muted">
              {t("commandPalette.empty")}
            </div>
          ) : (
            rendered
          )}
        </div>

        <div className="flex items-center gap-3 border-t border-border-subtle bg-bg-secondary px-4 py-2 text-[11px] text-muted">
          <span className="flex items-center gap-1">
            <kbd className="rounded-md border border-border-subtle bg-surface px-1 font-mono text-[11px]">
              ↑↓
            </kbd>
            {t("commandPalette.hints.navigate")}
          </span>
          <span className="flex items-center gap-1">
            <kbd className="rounded-md border border-border-subtle bg-surface px-1 font-mono text-[11px]">
              ↵
            </kbd>
            {t("commandPalette.hints.open")}
          </span>
          <span className="ml-auto flex items-center gap-1">
            <kbd className="rounded-md border border-border-subtle bg-surface px-1 font-mono text-[11px]">
              ⌘K
            </kbd>
            {t("commandPalette.hints.toggle")}
          </span>
        </div>
      </div>
    </div>
  );
}
