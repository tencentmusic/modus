/* eslint-disable react-refresh/only-export-components */
import { createContext, useContext, useState, useEffect, useCallback, useRef, type ReactNode } from "react";
import { listen } from "@tauri-apps/api/event";
import type { ManagedSkill, Project, Preset, ToolInfo, ProjectSkillGroup } from "../lib/tauri";
import * as api from "../lib/tauri";
import i18n from "../i18n";
import { applyTextSize } from "../lib/textScale";

const SCAN_ROOTS_SETTING_KEY = "modus_scan_roots";
const LAST_READ_LS_KEY = "modus-manager.lastReadByProject";

export interface LastReadDoc {
  relativePath: string;
  title: string;
  readAt: number;
}

interface AppState {
  presets: Preset[];
  activePreset: Preset | null;
  viewedPreset: Preset | null;
  skillGroups: ProjectSkillGroup[];
  tools: ToolInfo[];
  managedSkills: ManagedSkill[];
  projects: Project[];
  scanRoots: string[];
  fileWatcherEnabled: boolean;
  lastReadByProject: Record<string, LastReadDoc>;
  loading: boolean;
  appError: string | null;
  helpOpen: boolean;
  detailSkillId: string | null;
  refreshAppData: () => Promise<void>;
  refreshPresets: () => Promise<void>;
  refreshSkillGroups: () => Promise<void>;
  refreshTools: () => Promise<void>;
  refreshManagedSkills: () => Promise<void>;
  refreshProjects: () => Promise<void>;
  addScanRoot: (root: string) => Promise<void>;
  removeScanRoot: (root: string) => Promise<void>;
  setFileWatcherEnabled: (enabled: boolean) => Promise<void>;
  recordLastRead: (projectId: string, relativePath: string, title: string) => void;
  setViewedPresetId: (id: string) => void;
  applyPresetToDefault: (id: string) => Promise<void>;
  clearAppError: () => void;
  openHelp: () => void;
  closeHelp: () => void;
  openSkillDetailById: (skillId: string) => void;
  closeSkillDetail: () => void;
}

const VIEWED_PRESET_LS_KEY = "skills-manager.viewedPresetId";

const AppContext = createContext<AppState | null>(null);

function loadLastReadFromStorage(): Record<string, LastReadDoc> {
  try {
    const raw = localStorage.getItem(LAST_READ_LS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [presets, setPresets] = useState<Preset[]>([]);
  const [activePreset, setActivePreset] = useState<Preset | null>(null);
  const [viewedPresetId, setViewedPresetIdState] = useState<string | null>(() => {
    try {
      return localStorage.getItem(VIEWED_PRESET_LS_KEY);
    } catch {
      return null;
    }
  });
  const [skillGroups, setSkillGroups] = useState<ProjectSkillGroup[]>([]);
  const [tools, setTools] = useState<ToolInfo[]>([]);
  const [managedSkills, setManagedSkills] = useState<ManagedSkill[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [scanRoots, setScanRoots] = useState<string[]>([]);
  const [fileWatcherEnabled, setFileWatcherEnabledState] = useState(true);
  const [lastReadByProject, setLastReadByProject] = useState<Record<string, LastReadDoc>>(
    loadLastReadFromStorage
  );
  const [loading, setLoading] = useState(true);
  const [appError, setAppError] = useState<string | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [detailSkillId, setDetailSkillId] = useState<string | null>(null);
  const lastActivePresetIdRef = useRef<string | null>(null);

  const setTranslatedError = useCallback((key: string) => {
    setAppError(i18n.t("common.loadFailed", { item: i18n.t(key) }));
  }, []);

  const refreshPresets = useCallback(async () => {
    try {
      const [s, active] = await Promise.all([api.getPresets(), api.getActivePreset()]);
      setPresets(s);
      setActivePreset(active);
      lastActivePresetIdRef.current = active?.id ?? null;
    } catch (e) {
      console.error("Failed to load legacy presets:", e);
    }
  }, []);

  const refreshSkillGroups = useCallback(async () => {
    try {
      const groups = await api.getProjectSkillGroups();
      setSkillGroups(groups);
    } catch (e) {
      console.error("Failed to load project skill groups:", e);
    }
  }, []);

  const refreshTools = useCallback(async () => {
    try {
      const t = await api.getToolStatus();
      setTools(t);
      setAppError(null);
    } catch (e) {
      console.error("Failed to load tools:", e);
      setTranslatedError("common.agents");
    }
  }, [setTranslatedError]);

  const refreshProjects = useCallback(async () => {
    try {
      const p = await api.getProjects();
      setProjects(p.filter((item) => item.workspace_type === "project"));
    } catch (e) {
      console.error("Failed to load projects:", e);
    }
  }, []);

  const refreshManagedSkills = useCallback(async () => {
    try {
      const skills = await api.getManagedSkills();
      setManagedSkills(skills);
      setAppError(null);
    } catch (e) {
      console.error("Failed to load staged skills:", e);
      setTranslatedError("common.skills");
    }
    refreshProjects();
  }, [setTranslatedError, refreshProjects]);

  const refreshSettingsMeta = useCallback(async () => {
    try {
      const [rootsRaw, watcherRaw] = await Promise.all([
        api.getSettings(SCAN_ROOTS_SETTING_KEY).catch(() => null),
        api.getSettings("file_watcher_enabled").catch(() => null),
      ]);
      if (rootsRaw) {
        try {
          const parsed = JSON.parse(rootsRaw);
          if (Array.isArray(parsed)) {
            setScanRoots(parsed.filter((v): v is string => typeof v === "string" && v.trim().length > 0));
          }
        } catch {
          // ignore malformed stored scan roots
        }
      }
      if (watcherRaw !== null) {
        const norm = watcherRaw.trim().toLowerCase();
        setFileWatcherEnabledState(!(norm === "false" || norm === "0" || norm === "no" || norm === "off"));
      }
    } catch {
      // non-fatal
    }
  }, []);

  const refreshAppData = useCallback(async () => {
    setLoading(true);
    await Promise.all([
      refreshPresets(),
      refreshSkillGroups(),
      refreshTools(),
      refreshManagedSkills(),
      refreshProjects(),
      refreshSettingsMeta(),
    ]);
    setLoading(false);
  }, [
    refreshManagedSkills,
    refreshProjects,
    refreshPresets,
    refreshSkillGroups,
    refreshTools,
    refreshSettingsMeta,
  ]);

  const addScanRoot = useCallback(async (root: string) => {
    const trimmed = root.trim();
    if (!trimmed) return;
    setScanRoots((prev) => {
      const next = prev.includes(trimmed) ? prev : [...prev, trimmed];
      api.setSettings(SCAN_ROOTS_SETTING_KEY, JSON.stringify(next)).catch(() => {});
      return next;
    });
  }, []);

  const removeScanRoot = useCallback(async (root: string) => {
    setScanRoots((prev) => {
      const next = prev.filter((item) => item !== root);
      api.setSettings(SCAN_ROOTS_SETTING_KEY, JSON.stringify(next)).catch(() => {});
      return next;
    });
  }, []);

  const setFileWatcherEnabled = useCallback(async (enabled: boolean) => {
    setFileWatcherEnabledState(enabled);
    await api.setSettings("file_watcher_enabled", enabled ? "true" : "false");
  }, []);

  const recordLastRead = useCallback((projectId: string, relativePath: string, title: string) => {
    setLastReadByProject((prev) => {
      const next = {
        ...prev,
        [projectId]: { relativePath, title, readAt: Date.now() },
      };
      try {
        localStorage.setItem(LAST_READ_LS_KEY, JSON.stringify(next));
      } catch {
        // ignore storage quota errors
      }
      return next;
    });
  }, []);

  const setViewedPresetId = useCallback((id: string) => {
    setViewedPresetIdState(id);
    try {
      localStorage.setItem(VIEWED_PRESET_LS_KEY, id);
    } catch {
      // ignore
    }
  }, []);

  const handleApplyPresetToDefault = useCallback(
    async (id: string) => {
      await api.applyPresetToDefault(id);
      await Promise.all([refreshPresets(), refreshManagedSkills()]);
    },
    [refreshManagedSkills, refreshPresets]
  );

  const viewedPreset = (() => {
    if (viewedPresetId) {
      const found = presets.find((s) => s.id === viewedPresetId);
      if (found) return found;
    }
    return activePreset ?? presets[0] ?? null;
  })();

  useEffect(() => {
    async function init() {
      api.logStartupEvent("refresh_app_data_start", performance.now()).catch(() => {});
      await refreshAppData();
      api.logStartupEvent("refresh_app_data_done", performance.now()).catch(() => {});
      const savedSize = await api.getSettings("text_size").catch(() => null);
      if (savedSize) {
        applyTextSize(savedSize);
      }
    }
    init();
  }, [refreshAppData]);

  useEffect(() => {
    const unlistenPromise = listen("tray-open-updates", () => {
      setDetailSkillId(null);
      if (!window.location.pathname.endsWith("/skills")) {
        window.history.pushState(null, "", "/skills");
        window.dispatchEvent(new PopStateEvent("popstate"));
      }
    });

    return () => {
      unlistenPromise.then((unlisten) => unlisten()).catch(() => {});
    };
  }, []);

  useEffect(() => {
    let refreshTimer: ReturnType<typeof setTimeout> | null = null;

    const unlistenPromise = listen("app-files-changed", () => {
      if (refreshTimer) {
        clearTimeout(refreshTimer);
      }
      refreshTimer = setTimeout(() => {
        refreshAppData().catch((error) => {
          console.error("Failed to refresh after filesystem change:", error);
        });
      }, 500);
    });

    return () => {
      if (refreshTimer) {
        clearTimeout(refreshTimer);
      }
      unlistenPromise.then((unlisten) => unlisten()).catch(() => {});
    };
  }, [refreshAppData]);

  return (
    <AppContext.Provider
      value={{
        presets,
        activePreset,
        viewedPreset,
        skillGroups,
        tools,
        managedSkills,
        projects,
        scanRoots,
        fileWatcherEnabled,
        lastReadByProject,
        loading,
        appError,
        helpOpen,
        detailSkillId,
        refreshAppData,
        refreshPresets,
        refreshSkillGroups,
        refreshTools,
        refreshManagedSkills,
        refreshProjects,
        addScanRoot,
        removeScanRoot,
        setFileWatcherEnabled,
        recordLastRead,
        setViewedPresetId,
        applyPresetToDefault: handleApplyPresetToDefault,
        clearAppError: () => setAppError(null),
        openHelp: () => setHelpOpen(true),
        closeHelp: () => setHelpOpen(false),
        openSkillDetailById: (skillId: string) => setDetailSkillId(skillId),
        closeSkillDetail: () => setDetailSkillId(null),
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error("useApp must be used within AppProvider");
  return ctx;
}
