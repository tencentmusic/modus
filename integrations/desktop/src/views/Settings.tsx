import { useEffect, useState, useCallback } from "react";
import { useTranslation } from "react-i18next";
import {
  Sun,
  Moon,
  Monitor,
  Globe,
  Plus,
  Trash2,
  RotateCcw,
  FileArchive,
  Check,
  Radio,
  FolderCog,
  Shield,
} from "lucide-react";
import { confirm as dialogConfirm } from "@tauri-apps/plugin-dialog";
import { getVersion } from "@tauri-apps/api/app";
import { toast } from "sonner";
import { useApp } from "../context/AppContext";
import { useThemeContext } from "../context/ThemeContext";
import type { Theme } from "../hooks/useTheme";
import { ToggleSwitch } from "../components/ToggleSwitch";
import { applyTextSize } from "../lib/textScale";
import { getErrorMessage } from "../lib/error";
import * as api from "../lib/tauri";
import { cn } from "../utils";

const TEXT_SIZES = ["small", "medium", "large"] as const;
const LANGUAGES = [
  { code: "zh", label: "简体中文" },
  { code: "en", label: "English" },
  { code: "zh-TW", label: "繁體中文" },
  { code: "ko", label: "한국어" },
  { code: "es", label: "Español" },
];

export function Settings() {
  const { t, i18n } = useTranslation();
  const { tools, refreshTools, fileWatcherEnabled, setFileWatcherEnabled } = useApp();
  const { theme, setTheme } = useThemeContext();

  const [textSize, setTextSize] = useState("medium");
  const [proxyInput, setProxyInput] = useState("");
  const [savingProxy, setSavingProxy] = useState(false);
  const [appVersion, setAppVersion] = useState("");
  const [exportingLogs, setExportingLogs] = useState(false);

  // Per-agent project relative path editing
  const [editingAgentKey, setEditingAgentKey] = useState<string | null>(null);
  const [editingAgentProjectPath, setEditingAgentProjectPath] = useState("");
  const [savingAgentPath, setSavingAgentPath] = useState(false);

  // Custom agent platform creation
  const [showAddCustom, setShowAddCustom] = useState(false);
  const [customName, setCustomName] = useState("");
  const [customProjectDir, setCustomProjectDir] = useState("");
  const [addingCustom, setAddingCustom] = useState(false);

  useEffect(() => {
    getVersion().then(setAppVersion).catch(() => {});
    api.getSettings("text_size").then((v) => {
      if (v) {
        setTextSize(v);
        applyTextSize(v);
      }
    }).catch(() => {});
    api.getSettings("proxy_url").then((v) => setProxyInput(v ?? "")).catch(() => {});
  }, []);

  const codingTools = tools.filter((tool) => tool.category === "coding");

  const handleLanguageChange = (lng: string) => {
    localStorage.setItem("language", lng);
    i18n.changeLanguage(lng);
    api.setSettings("language", lng).catch(() => {});
  };

  const handleTextSizeChange = (size: string) => {
    setTextSize(size);
    applyTextSize(size);
    api.setSettings("text_size", size).catch(() => {});
  };

  const handleSaveProxy = async () => {
    setSavingProxy(true);
    try {
      await api.setSettings("proxy_url", proxyInput.trim());
      toast.success(t("common.saved"));
    } catch (err) {
      toast.error(getErrorMessage(err, t("common.error")));
    } finally {
      setSavingProxy(false);
    }
  };

  const handleSaveProjectDir = async (key: string) => {
    setSavingAgentPath(true);
    try {
      const value = editingAgentProjectPath.trim();
      await api.setCustomToolProjectPath(key, value || null);
      await refreshTools();
      setEditingAgentKey(null);
      toast.success(t("common.saved"));
    } catch (err) {
      toast.error(getErrorMessage(err, t("common.error")));
    } finally {
      setSavingAgentPath(false);
    }
  };

  const handleResetProjectDir = async (key: string) => {
    try {
      await api.resetCustomToolProjectPath(key);
      await refreshTools();
      toast.success(t("common.success"));
    } catch (err) {
      toast.error(getErrorMessage(err, t("common.error")));
    }
  };

  const generateCustomKey = useCallback(
    (name: string) => {
      const base = name
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "");
      const seed = base || "agent";
      const existing = new Set(tools.map((item) => item.key));
      if (!existing.has(seed)) return seed;
      let n = 2;
      while (existing.has(`${seed}_${n}`)) n += 1;
      return `${seed}_${n}`;
    },
    [tools]
  );

  const handleAddCustomAgent = async () => {
    const name = customName.trim();
    const projectDir = customProjectDir.trim();
    if (!name || !projectDir) return;
    setAddingCustom(true);
    try {
      const key = generateCustomKey(name);
      // Backend requires a non-empty global skillsDir even when used primarily for project mapping.
      await api.addCustomTool(key, name, `~/.${key}/skills`, projectDir);
      await refreshTools();
      setShowAddCustom(false);
      setCustomName("");
      setCustomProjectDir("");
      toast.success(t("settings.customAgentAdded"));
    } catch (err) {
      toast.error(getErrorMessage(err, t("common.error")));
    } finally {
      setAddingCustom(false);
    }
  };

  const handleRemoveCustomAgent = async (key: string, name: string) => {
    const ok = await dialogConfirm(t("settings.removeCustomAgentConfirm", { name }));
    if (!ok) return;
    try {
      await api.removeCustomTool(key);
      await refreshTools();
      toast.success(t("settings.customAgentRemoved"));
    } catch (err) {
      toast.error(getErrorMessage(err, t("common.error")));
    }
  };

  const handleExportLogs = async () => {
    setExportingLogs(true);
    try {
      const result = await api.exportLogsZip();
      toast.success(t("settings.exportLogsDone", { count: result.file_count }), {
        description: result.zip_path,
      });
    } catch {
      toast.error(t("settings.exportLogsFailed"));
    } finally {
      setExportingLogs(false);
    }
  };

  return (
    <div className="space-y-5 pb-8">
      <div>
        <h1 className="text-[17px] font-semibold tracking-tight text-primary">
          {t("settings.title")}
        </h1>
        <p className="mt-1 text-[13px] text-muted">{t("settings.modusSubtitle")}</p>
      </div>

      {/* Appearance & Language */}
      <section className="rounded-xl border border-border-subtle bg-surface p-4 shadow-card">
        <h2 className="text-[14px] font-semibold text-primary">{t("settings.appearance")}</h2>
        <div className="mt-4 space-y-4">
          {/* Theme */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-[13px] font-medium text-secondary">{t("settings.theme")}</div>
              <div className="text-[12px] text-muted">{t("settings.themeDesc")}</div>
            </div>
            <div className="inline-flex rounded-lg border border-border-subtle bg-bg-secondary p-0.5">
              {(
                [
                  { id: "light", label: t("settings.themeLight"), icon: Sun },
                  { id: "dark", label: t("settings.themeDark"), icon: Moon },
                  { id: "system", label: t("settings.themeSystem"), icon: Monitor },
                ] as { id: Theme; label: string; icon: typeof Sun }[]
              ).map((item) => {
                const Icon = item.icon;
                const active = theme === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setTheme(item.id)}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[12px] font-medium transition-all outline-none",
                      active ? "bg-surface text-accent shadow-sm" : "text-muted hover:text-secondary"
                    )}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {item.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Text Scale */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border-subtle pt-4">
            <div>
              <div className="text-[13px] font-medium text-secondary">{t("settings.textSize")}</div>
              <div className="text-[12px] text-muted">{t("settings.textSizeDesc")}</div>
            </div>
            <div className="inline-flex rounded-lg border border-border-subtle bg-bg-secondary p-0.5">
              {TEXT_SIZES.map((size) => (
                <button
                  key={size}
                  type="button"
                  onClick={() => handleTextSizeChange(size)}
                  className={cn(
                    "rounded-md px-3 py-1 text-[12px] font-medium transition-all outline-none",
                    textSize === size
                      ? "bg-surface text-accent shadow-sm"
                      : "text-muted hover:text-secondary"
                  )}
                >
                  {t(`settings.textSize_${size}`)}
                </button>
              ))}
            </div>
          </div>

          {/* Language */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border-subtle pt-4">
            <div className="flex items-center gap-2">
              <Globe className="h-4 w-4 text-muted" />
              <div>
                <div className="text-[13px] font-medium text-secondary">{t("settings.language")}</div>
                <div className="text-[12px] text-muted">{t("settings.languageDesc")}</div>
              </div>
            </div>
            <select
              value={i18n.language}
              onChange={(e) => handleLanguageChange(e.target.value)}
              className="rounded-lg border border-border-subtle bg-background px-3 py-1.5 text-[13px] text-primary outline-none focus:border-border"
            >
              {LANGUAGES.map((lng) => (
                <option key={lng.code} value={lng.code}>
                  {lng.label}
                </option>
              ))}
            </select>
          </div>
        </div>
      </section>

      {/* Agent Project Relative Directory Mapping */}
      <section className="rounded-xl border border-border-subtle bg-surface p-4 shadow-card">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <FolderCog className="h-4 w-4 text-accent" />
              <h2 className="text-[14px] font-semibold text-primary">
                {t("settings.agentProjectDirsTitle")}
              </h2>
            </div>
            <p className="mt-1 text-[12px] text-muted">{t("settings.agentProjectDirsDesc")}</p>
          </div>
          <button
            type="button"
            onClick={() => setShowAddCustom((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-border-subtle bg-background px-3 py-1.5 text-[12px] font-medium text-secondary transition-colors hover:border-border hover:bg-surface-hover outline-none"
          >
            <Plus className="h-3.5 w-3.5" />
            {t("settings.addCustomAgent")}
          </button>
        </div>

        {showAddCustom && (
          <div className="mt-3 rounded-lg border border-border-subtle bg-background p-3">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <input
                type="text"
                value={customName}
                onChange={(e) => setCustomName(e.target.value)}
                placeholder={t("settings.customAgentNamePlaceholder")}
                className="rounded-lg border border-border-subtle bg-surface px-3 py-1.5 text-[13px] text-primary outline-none focus:border-border"
              />
              <input
                type="text"
                value={customProjectDir}
                onChange={(e) => setCustomProjectDir(e.target.value)}
                placeholder=".my-agent/skills"
                className="rounded-lg border border-border-subtle bg-surface px-3 py-1.5 font-mono text-[12px] text-primary outline-none focus:border-border"
              />
            </div>
            <div className="mt-2.5 flex items-center justify-between gap-2">
              <span className="text-[11px] text-muted">
                {t("settings.disabledDirRuleHint")}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddCustom(false)}
                  className="rounded-lg px-2.5 py-1 text-[12px] text-muted hover:text-primary"
                >
                  {t("common.cancel")}
                </button>
                <button
                  type="button"
                  onClick={handleAddCustomAgent}
                  disabled={addingCustom || !customName.trim() || !customProjectDir.trim()}
                  className="rounded-lg border border-accent-cta bg-accent-cta px-3 py-1 text-[12px] font-medium text-white shadow-sm hover:border-accent-cta-hover hover:bg-accent-cta-hover disabled:opacity-50"
                >
                  {t("common.save")}
                </button>
              </div>
            </div>
          </div>
        )}

        <div className="mt-3 divide-y divide-border-subtle rounded-lg border border-border-subtle bg-background">
          {codingTools.map((tool) => {
            const relDir = tool.project_relative_skills_dir || "";
            const isEditing = editingAgentKey === tool.key;
            return (
              <div
                key={tool.key}
                className="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="text-[13px] font-medium text-primary">
                      {tool.display_name}
                    </span>
                    {tool.is_custom && (
                      <span className="rounded-full bg-surface-hover px-2 py-0.5 text-[11px] text-muted">
                        {t("settings.customBadge")}
                      </span>
                    )}
                    {tool.has_project_path_override && (
                      <span className="rounded-full border border-brand-purple-border bg-brand-purple-bg px-2 py-0.5 text-[11px] font-medium text-brand-purple-text">
                        {t("settings.overriddenBadge")}
                      </span>
                    )}
                  </div>
                  {isEditing ? (
                    <div className="mt-1.5 flex items-center gap-2">
                      <input
                        type="text"
                        value={editingAgentProjectPath}
                        onChange={(e) => setEditingAgentProjectPath(e.target.value)}
                        placeholder=".claude/skills"
                        className="w-[260px] rounded-lg border border-border bg-surface px-2.5 py-1 font-mono text-[12px] text-primary outline-none focus:border-accent-border"
                      />
                      <button
                        type="button"
                        onClick={() => handleSaveProjectDir(tool.key)}
                        disabled={savingAgentPath}
                        className="inline-flex items-center gap-1 rounded-lg bg-accent-cta px-2.5 py-1 text-[12px] font-medium text-white shadow-sm hover:bg-accent-cta-hover"
                      >
                        <Check className="h-3.5 w-3.5" />
                        {t("common.save")}
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingAgentKey(null)}
                        className="rounded-lg px-2 py-1 text-[12px] text-muted hover:text-primary"
                      >
                        {t("common.cancel")}
                      </button>
                    </div>
                  ) : (
                    <div className="mt-0.5 flex flex-wrap items-center gap-2 font-mono text-[11px] text-muted">
                      <span>{relDir || t("settings.notConfigured")}</span>
                      {relDir && <span className="text-faint">· {relDir}-disabled</span>}
                    </div>
                  )}
                </div>

                {!isEditing && (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingAgentKey(tool.key);
                        setEditingAgentProjectPath(relDir);
                      }}
                      className="rounded-md border border-border-subtle bg-surface px-2.5 py-1 text-[12px] text-secondary hover:border-accent-border hover:bg-surface-hover"
                    >
                      {t("common.edit")}
                    </button>
                    {tool.has_project_path_override && (
                      <button
                        type="button"
                        onClick={() => handleResetProjectDir(tool.key)}
                        title={t("settings.resetDefault")}
                        className="rounded-md p-1.5 text-muted hover:bg-surface-hover hover:text-primary"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                      </button>
                    )}
                    {tool.is_custom && (
                      <button
                        type="button"
                        onClick={() => handleRemoveCustomAgent(tool.key, tool.display_name)}
                        title={t("common.delete")}
                        className="rounded-md p-1.5 text-muted hover:bg-surface-hover hover:text-danger"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* File Watcher & Network Proxy & Diagnostics */}
      <section className="rounded-xl border border-border-subtle bg-surface p-4 shadow-card">
        <h2 className="text-[14px] font-semibold text-primary">{t("settings.systemSection")}</h2>
        <div className="mt-4 space-y-4">
          {/* File watcher toggle */}
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-start gap-2.5">
              <Radio className="mt-0.5 h-4 w-4 text-brand-spring" />
              <div>
                <div className="text-[13px] font-medium text-secondary">
                  {t("settings.fileWatcher")}
                </div>
                <div className="text-[12px] text-muted">{t("settings.fileWatcherDesc")}</div>
              </div>
            </div>
            <ToggleSwitch
              checked={fileWatcherEnabled}
              onChange={() => {
                setFileWatcherEnabled(!fileWatcherEnabled).then(() => {
                  toast.success(t("common.saved"));
                });
              }}
              title={t("settings.fileWatcher")}
            />
          </div>

          {/* Proxy */}
          <div className="border-t border-border-subtle pt-4">
            <div className="flex items-center gap-2 text-[13px] font-medium text-secondary">
              <Shield className="h-4 w-4 text-brand-teal" />
              {t("settings.proxy")}
            </div>
            <p className="mt-0.5 text-[12px] text-muted">{t("settings.proxyDesc")}</p>
            <div className="mt-2 flex items-center gap-2">
              <input
                type="text"
                value={proxyInput}
                onChange={(e) => setProxyInput(e.target.value)}
                placeholder="http://127.0.0.1:7890"
                className="flex-1 rounded-lg border border-border-subtle bg-background px-3 py-1.5 font-mono text-[12px] text-primary outline-none focus:border-accent-border"
              />
              <button
                type="button"
                onClick={handleSaveProxy}
                disabled={savingProxy}
                className="rounded-lg border border-accent-cta bg-accent-cta px-3 py-1.5 text-[12px] font-medium text-white shadow-sm hover:border-accent-cta-hover hover:bg-accent-cta-hover disabled:opacity-50"
              >
                {t("common.save")}
              </button>
            </div>
          </div>

          {/* Diagnostics */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border-subtle pt-4">
            <div>
              <div className="text-[13px] font-medium text-secondary">
                {t("settings.diagnostics")}
              </div>
              <div className="text-[12px] text-muted">
                {appVersion ? `Modus Manager v${appVersion}` : "Modus Manager"}
              </div>
            </div>
            <button
              type="button"
              onClick={handleExportLogs}
              disabled={exportingLogs}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border-subtle bg-background px-3 py-1.5 text-[12px] font-medium text-secondary transition-colors hover:border-border hover:bg-surface-hover disabled:opacity-50"
            >
              <FileArchive className="h-3.5 w-3.5" />
              {exportingLogs ? t("common.loading") : t("settings.exportLogs")}
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
