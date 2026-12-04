import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  BookOpen,
  Pencil,
  Code,
  Maximize2,
  Minimize2,
  Save,
  Copy,
  Check,
  RefreshCw,
  AlertTriangle,
  Link2,
} from "lucide-react";
import { toast } from "sonner";
import { SkillMarkdown } from "../SkillMarkdown";
import type { KnowledgeGraphNode, ProjectKnowledgeDocument } from "../../lib/tauri";
import * as api from "../../lib/tauri";
import { getErrorMessage } from "../../lib/error";
import { cn } from "../../utils";

export type DocPaneMode = "read" | "edit" | "raw";

interface Props {
  projectId: string;
  doc: ProjectKnowledgeDocument | null;
  node: KnowledgeGraphNode | null;
  loading: boolean;
  wide: boolean;
  onToggleWide: () => void;
  onNavigateDoc: (relativePath: string) => void;
  onDocumentSaved: (updated: ProjectKnowledgeDocument) => void;
  onReloadDoc: () => void;
  onDirtyChange?: (dirty: boolean) => void;
}

function resolveRelativeLink(baseRelPath: string, rawHref: string): string | null {
  const cleaned = rawHref.split("#")[0].split("?")[0].trim();
  if (!cleaned || !cleaned.toLowerCase().endsWith(".md")) return null;
  const baseParts = baseRelPath.split("/").slice(0, -1);
  const targetParts = cleaned.startsWith("/") ? [] : [...baseParts];
  for (const seg of cleaned.replace(/^\/+/, "").split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") {
      if (targetParts.length === 0) return null;
      targetParts.pop();
    } else {
      targetParts.push(seg);
    }
  }
  return targetParts.length > 0 ? targetParts.join("/") : null;
}

export function KnowledgeDocPane({
  projectId,
  doc,
  node,
  loading,
  wide,
  onToggleWide,
  onNavigateDoc,
  onDocumentSaved,
  onReloadDoc,
  onDirtyChange,
}: Props) {
  const { t } = useTranslation();
  const [mode, setMode] = useState<DocPaneMode>("read");
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [conflictMsg, setConflictMsg] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const isDirty = Boolean(doc && draft !== doc.content);

  useEffect(() => {
    setDraft(doc?.content ?? "");
    setConflictMsg(null);
  }, [doc?.relative_path, doc?.content_hash, doc?.content]);

  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);

  const handleSave = async () => {
    if (!doc || saving || !isDirty) return;
    setSaving(true);
    setConflictMsg(null);
    try {
      const updated = await api.saveProjectKnowledgeDocument(
        projectId,
        doc.relative_path,
        draft,
        doc.content_hash
      );
      onDocumentSaved(updated);
      toast.success(t("knowledge.savedToast"));
    } catch (err) {
      const message = getErrorMessage(err, t("common.error"));
      if (message.includes("CONFLICT")) {
        setConflictMsg(message);
      } else {
        toast.error(message);
      }
    } finally {
      setSaving(false);
    }
  };

  useEffect(() => {
    if (mode !== "edit") return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        handleSave();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  const handleCopyRaw = async () => {
    if (!doc) return;
    try {
      await navigator.clipboard.writeText(mode === "edit" ? draft : doc.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      toast.error(t("common.error"));
    }
  };

  const handleRelativeLink = (href: string) => {
    if (!doc) return;
    const resolved = resolveRelativeLink(doc.relative_path, href);
    if (resolved) {
      onNavigateDoc(resolved);
    }
  };

  if (loading && !doc) {
    return (
      <div className="flex h-full items-center justify-center rounded-xl border border-border-subtle bg-surface text-[13px] text-muted">
        {t("common.loading")}
      </div>
    );
  }

  if (!doc) {
    return (
      <div className="flex h-full flex-col items-center justify-center rounded-xl border border-border-subtle bg-surface p-6 text-center">
        <BookOpen className="h-8 w-8 text-faint" />
        <div className="mt-2 text-[14px] font-medium text-primary">
          {t("knowledge.selectDocTitle")}
        </div>
        <p className="mt-1 text-[12px] text-muted">{t("knowledge.selectDocHint")}</p>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col overflow-hidden rounded-xl border border-border-subtle bg-surface">
      {/* Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle bg-bg-secondary px-3.5 py-2">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h2 className="truncate text-[14px] font-semibold text-primary">{doc.title}</h2>
            {isDirty && (
              <span className="shrink-0 rounded-full border border-brand-orange-border bg-brand-orange-bg px-2 py-0.5 text-[11px] font-medium text-brand-orange-text">
                {t("knowledge.unsavedBadge")}
              </span>
            )}
          </div>
          <div className="truncate font-mono text-[11px] text-faint">{doc.relative_path}</div>
        </div>

        <div className="flex items-center gap-1.5">
          {/* Segmented 3-Mode Switch */}
          <div className="inline-flex rounded-lg border border-border-subtle bg-background p-0.5">
            {(
              [
                { id: "read", label: t("knowledge.modeRead"), icon: BookOpen },
                { id: "edit", label: t("knowledge.modeEdit"), icon: Pencil },
                { id: "raw", label: t("knowledge.modeRaw"), icon: Code },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setMode(item.id)}
                  className={cn(
                    "inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[12px] font-medium transition-all outline-none",
                    mode === item.id
                      ? "bg-surface text-accent shadow-sm"
                      : "text-muted hover:text-secondary"
                  )}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {item.label}
                </button>
              );
            })}
          </div>

          {mode === "edit" && (
            <button
              type="button"
              onClick={handleSave}
              disabled={!isDirty || saving}
              className="inline-flex items-center gap-1 rounded-lg border border-accent-cta bg-accent-cta px-2.5 py-1 text-[12px] font-medium text-white shadow-sm transition-colors hover:border-accent-cta-hover hover:bg-accent-cta-hover disabled:cursor-not-allowed disabled:opacity-50 outline-none"
            >
              <Save className="h-3.5 w-3.5" />
              {saving ? t("common.loading") : t("common.save")}
            </button>
          )}

          {mode === "raw" && (
            <button
              type="button"
              onClick={handleCopyRaw}
              className="inline-flex items-center gap-1 rounded-lg border border-border-subtle bg-background px-2.5 py-1 text-[12px] text-secondary hover:bg-surface-hover outline-none"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-accent" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? t("common.copied") : t("knowledge.copyRaw")}
            </button>
          )}

          <button
            type="button"
            onClick={onToggleWide}
            title={wide ? t("knowledge.exitWide") : t("knowledge.enterWide")}
            className="rounded-md border border-border-subtle bg-background p-1.5 text-muted hover:text-primary outline-none"
          >
            {wide ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
          </button>
        </div>
      </div>

      {/* Conflict Alert */}
      {conflictMsg && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-danger-border bg-danger-bg px-3.5 py-2 text-[12px] text-danger">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>{conflictMsg}</span>
          </div>
          <button
            type="button"
            onClick={onReloadDoc}
            className="inline-flex items-center gap-1 rounded-md border border-danger-border bg-surface px-2.5 py-1 text-[11px] font-medium text-primary hover:bg-surface-hover"
          >
            <RefreshCw className="h-3 w-3" />
            {t("knowledge.reloadFromDisk")}
          </button>
        </div>
      )}

      {/* Body Area */}
      <div className="min-h-0 flex-1 overflow-y-auto p-4 scrollbar-hide">
        {mode === "read" && (
          <>
            <SkillMarkdown
              content={doc.content}
              onRelativeLinkClick={handleRelativeLink}
            />
            {node && (node.out_links.length > 0 || node.in_links.length > 0) && (
              <div className="mt-6 rounded-xl border border-border-subtle bg-bg-secondary p-3">
                <div className="flex items-center gap-1.5 text-[12px] font-medium text-secondary">
                  <Link2 className="h-3.5 w-3.5 text-accent" />
                  {t("knowledge.relatedLinks")}
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {node.out_links.map((target) => (
                    <button
                      key={`out:${target}`}
                      type="button"
                      onClick={() => onNavigateDoc(target)}
                      className="rounded-full border border-border-subtle bg-surface px-2.5 py-0.5 font-mono text-[11px] text-secondary hover:border-accent-border hover:text-accent"
                    >
                      → {target}
                    </button>
                  ))}
                  {node.in_links.map((source) => (
                    <button
                      key={`in:${source}`}
                      type="button"
                      onClick={() => onNavigateDoc(source)}
                      className="rounded-full border border-border-subtle bg-surface px-2.5 py-0.5 font-mono text-[11px] text-muted hover:border-accent-border hover:text-accent"
                    >
                      ← {source}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </>
        )}

        {mode === "edit" && (
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            spellCheck={false}
            className="h-full min-h-[420px] w-full resize-none rounded-lg border border-border-subtle bg-background p-3 font-mono text-[13px] leading-6 text-primary outline-none focus:border-accent-border"
          />
        )}

        {mode === "raw" && (
          <pre className="whitespace-pre-wrap break-words rounded-lg border border-border-subtle bg-background p-3 font-mono text-[12px] leading-6 text-secondary">
            {doc.content}
          </pre>
        )}
      </div>
    </div>
  );
}
