import { useEffect } from "react";
import { Outlet, useLocation, useNavigate } from "react-router-dom";
import { Search, Radio, RefreshCw } from "lucide-react";
import { Sidebar } from "./Sidebar";
import { StatusBanner } from "./StatusBanner";
import { CommandPalette } from "./CommandPalette";
import { useApp } from "../context/AppContext";
import { useTranslation } from "react-i18next";
import { useDragWindow } from "../hooks/useDragWindow";
import { IS_MACOS } from "../lib/platform";
import { cn } from "../utils";

export function Layout() {
  const { t } = useTranslation();
  const { appError, refreshAppData, fileWatcherEnabled, loading } = useApp();
  const onDrag = useDragWindow();
  const navigate = useNavigate();
  const location = useLocation();
  const isFullWidthRoute = location.pathname.startsWith("/project/");

  // Cmd+, to open Settings; Cmd+R to refresh
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === ",") {
        const target = e.target as HTMLElement;
        if (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable) return;
        e.preventDefault();
        navigate("/settings");
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "r") {
        const target = e.target as HTMLElement;
        if (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable) return;
        e.preventDefault();
        refreshAppData();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [navigate, refreshAppData]);

  const openCommandPalette = () => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", metaKey: true, bubbles: true }));
  };

  return (
    <div className="relative flex h-full w-full overflow-hidden bg-background text-primary">
      {IS_MACOS && (
        <div
          onMouseDown={onDrag}
          className="absolute inset-x-0 top-0 z-50 h-[28px] border-b border-border-subtle bg-bg-secondary"
        />
      )}
      <Sidebar />
      <div className="relative flex min-w-[640px] flex-1 flex-col overflow-hidden">
        {/* Compact global utility bar */}
        <div
          className={cn(
            "flex shrink-0 items-center justify-between gap-3 border-b border-border-subtle bg-surface/90 px-5 py-2 backdrop-blur-md",
            IS_MACOS ? "mt-[28px]" : ""
          )}
        >
          <button
            type="button"
            onClick={openCommandPalette}
            className="flex w-[320px] max-w-full items-center gap-2 rounded-lg border border-border-subtle bg-background px-3 py-1.5 text-[12px] text-muted transition-colors hover:border-accent-border hover:text-secondary outline-none"
          >
            <Search className="h-3.5 w-3.5 shrink-0 text-accent" />
            <span className="flex-1 truncate text-left">{t("commandPalette.triggerPlaceholder")}</span>
            <kbd className="rounded-md border border-border-subtle bg-surface px-1.5 py-0.5 font-mono text-[11px] text-faint">
              ⌘K
            </kbd>
          </button>

          <div className="flex items-center gap-2">
            <span
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium",
                fileWatcherEnabled
                  ? "border-brand-spring-border bg-brand-spring-bg text-brand-spring-text"
                  : "border-brand-silver-border bg-brand-silver-bg text-brand-silver-text"
              )}
              title={t("nav.watcherHint")}
            >
              {fileWatcherEnabled ? (
                <span className="h-1.5 w-1.5 rounded-full bg-brand-spring" />
              ) : (
                <Radio className="h-3 w-3" />
              )}
              {fileWatcherEnabled ? t("nav.watcherActive") : t("nav.watcherPaused")}
            </span>
            <button
              type="button"
              onClick={() => refreshAppData()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border-subtle bg-surface px-2.5 py-1 text-[12px] font-medium text-secondary transition-colors hover:border-accent-border hover:bg-surface-hover hover:text-primary disabled:opacity-50 outline-none"
              title={t("common.refresh")}
            >
              <RefreshCw className={cn("h-3.5 w-3.5 text-muted", loading && "animate-spin text-accent")} />
              {t("common.refresh")}
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 scrollbar-hide">
          <div
            className={cn(
              "mx-auto flex min-h-full flex-col gap-4",
              isFullWidthRoute ? "max-w-[1600px]" : "max-w-[1240px]"
            )}
          >
            {appError ? (
              <StatusBanner
                compact
                title={t("common.dataOutOfDate")}
                description={appError}
                actionLabel={t("common.retry")}
                onAction={refreshAppData}
                tone="danger"
              />
            ) : null}
            <Outlet />
          </div>
        </div>
      </div>
      <CommandPalette />
    </div>
  );
}
