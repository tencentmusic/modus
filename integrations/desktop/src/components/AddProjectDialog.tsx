import { useEffect, useState } from "react";
import { X, FolderOpen, Search, Check } from "lucide-react";
import { useTranslation } from "react-i18next";
import { open as dialogOpen } from "@tauri-apps/plugin-dialog";
import { cn } from "../utils";
import { getErrorMessage } from "../lib/error";
import { useApp } from "../context/AppContext";
import * as api from "../lib/tauri";

interface Props {
  open: boolean;
  onClose: () => void;
  onAdded: () => Promise<void>;
  initialTab?: "manual" | "scan";
  initialScanRoot?: string;
}

export function AddProjectDialog({
  open,
  onClose,
  onAdded,
  initialTab = "manual",
  initialScanRoot = "",
}: Props) {
  const { t } = useTranslation();
  const { addScanRoot } = useApp();
  const [tab, setTab] = useState<"manual" | "scan">(initialTab);
  const [scanRoot, setScanRoot] = useState(initialScanRoot);
  const [scanning, setScanning] = useState(false);
  const [scanResults, setScanResults] = useState<string[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [scanned, setScanned] = useState(false);

  useEffect(() => {
    if (!open) return;
    setTab(initialTab);
    setScanRoot(initialScanRoot);
    setScanning(false);
    setScanResults([]);
    setSelected(new Set());
    setAdding(false);
    setScanned(false);
    setError(null);
  }, [open, initialTab, initialScanRoot]);

  if (!open) return null;

  const handleSelectFolder = async () => {
    const dir = await dialogOpen({ directory: true, multiple: false });
    if (!dir) return;
    setAdding(true);
    setError(null);
    try {
      await api.addProject(dir as string);
      await onAdded();
      onClose();
    } catch (err) {
      setError(getErrorMessage(err, t("common.error")));
    } finally {
      setAdding(false);
    }
  };

  const handleScan = async () => {
    const trimmed = scanRoot.trim();
    if (!trimmed) return;
    setScanning(true);
    setScanned(false);
    setError(null);
    setScanResults([]);
    setSelected(new Set());
    try {
      const results = await api.scanProjects(trimmed);
      setScanResults(results);
      setSelected(new Set(results));
      setScanned(true);
      await addScanRoot(trimmed);
    } catch (err) {
      setError(getErrorMessage(err, t("common.error")));
    } finally {
      setScanning(false);
    }
  };

  const toggleSelect = (path: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const handleAddSelected = async () => {
    if (selected.size === 0) return;
    setAdding(true);
    try {
      for (const path of selected) {
        try {
          await api.addProject(path);
        } catch {
          // skip duplicates
        }
      }
      await onAdded();
      onClose();
    } finally {
      setAdding(false);
    }
  };

  const handleSelectBrowse = async () => {
    const dir = await dialogOpen({ directory: true, multiple: false });
    if (dir) setScanRoot(dir as string);
  };

  const inputClass =
    "w-full bg-background border border-border-subtle rounded-lg px-3 py-2 text-[13px] text-secondary focus:outline-none focus:border-accent-border transition-all placeholder-faint";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={onClose} />
      <div className="relative w-full max-w-[500px] rounded-xl border border-border bg-surface p-5 shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-[14px] font-semibold text-primary">
            {t("project.addProjectTitle")}
          </h2>
          <button
            onClick={onClose}
            className="rounded-md p-1 text-muted transition-colors hover:text-secondary outline-none"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mb-4 flex gap-1 rounded-lg border border-border-subtle bg-bg-secondary p-0.5">
          {(["manual", "scan"] as const).map((key) => (
            <button
              key={key}
              onClick={() => setTab(key)}
              className={cn(
                "flex-1 rounded-md py-1.5 text-[13px] font-medium transition-all outline-none",
                tab === key
                  ? "bg-surface text-accent shadow-sm"
                  : "text-muted hover:text-secondary"
              )}
            >
              {t(key === "manual" ? "project.tabManual" : "project.tabScan")}
            </button>
          ))}
        </div>

        {tab === "manual" ? (
          <div className="space-y-3">
            <p className="text-[13px] text-tertiary">
              {t("project.modusRequired")}
            </p>
            {error && <p role="alert" className="text-[13px] text-danger">{error}</p>}
            <button
              onClick={handleSelectFolder}
              disabled={adding}
              className="flex w-full items-center gap-2 rounded-lg border border-dashed border-border bg-background px-3 py-2.5 text-[13px] text-tertiary transition-all hover:border-accent-border hover:bg-accent-bg hover:text-accent outline-none"
            >
              <FolderOpen className="h-4 w-4 text-accent" />
              {adding ? t("common.loading") : t("project.addManual")}
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            <p className="text-[12px] text-muted">{t("project.scanHint")}</p>
            {error && <p role="alert" className="text-[13px] text-danger">{error}</p>}
            <div className="flex gap-2">
              <input
                type="text"
                value={scanRoot}
                onChange={(e) => setScanRoot(e.target.value)}
                placeholder={t("project.scanDirPlaceholder")}
                className={cn(inputClass, "flex-1")}
                onKeyDown={(e) => e.key === "Enter" && handleScan()}
              />
              <button
                onClick={handleSelectBrowse}
                className="rounded-lg border border-border-subtle bg-background px-2.5 text-muted transition-all hover:border-accent-border hover:text-accent outline-none"
                title={t("project.scanDir")}
              >
                <FolderOpen className="h-4 w-4" />
              </button>
              <button
                onClick={handleScan}
                disabled={!scanRoot.trim() || scanning}
                className="rounded-lg border border-accent-cta bg-accent-cta px-3 py-1.5 text-[13px] font-medium text-white shadow-sm transition-colors hover:border-accent-cta-hover hover:bg-accent-cta-hover disabled:cursor-not-allowed disabled:opacity-50 outline-none"
              >
                {scanning ? t("project.scanning") : <Search className="h-4 w-4" />}
              </button>
            </div>

            {scanned && scanResults.length === 0 && (
              <p className="py-4 text-center text-[13px] text-muted">
                {t("project.scanNoResult")}
              </p>
            )}

            {scanResults.length > 0 && (
              <>
                <div className="flex items-center justify-between">
                  <span className="text-[13px] text-tertiary">
                    {t("project.scanResult", { count: scanResults.length })}
                  </span>
                  <button
                    onClick={() =>
                      setSelected((prev) =>
                        prev.size === scanResults.length ? new Set() : new Set(scanResults)
                      )
                    }
                    className="text-[12px] font-medium text-accent hover:underline outline-none"
                  >
                    {selected.size === scanResults.length
                      ? t("project.deselectAll")
                      : t("project.selectAll")}
                  </button>
                </div>
                <div className="max-h-[240px] space-y-1 overflow-y-auto">
                  {scanResults.map((path) => (
                    <button
                      key={path}
                      onClick={() => toggleSelect(path)}
                      className={cn(
                        "flex w-full items-center gap-2 rounded-lg border px-3 py-2 text-left text-[13px] transition-all outline-none",
                        selected.has(path)
                          ? "border-accent-border bg-accent-bg text-primary"
                          : "border-border-subtle bg-background text-tertiary hover:border-border"
                      )}
                    >
                      <div
                        className={cn(
                          "flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border",
                          selected.has(path)
                            ? "border-accent-cta bg-accent-cta text-white"
                            : "border-border-subtle bg-surface"
                        )}
                      >
                        {selected.has(path) && <Check className="h-3 w-3" />}
                      </div>
                      <span className="truncate font-mono text-[12px]">{path}</span>
                    </button>
                  ))}
                </div>
                <div className="flex justify-end pt-1">
                  <button
                    onClick={handleAddSelected}
                    disabled={selected.size === 0 || adding}
                    className="rounded-lg border border-accent-cta bg-accent-cta px-3 py-1.5 text-[13px] font-medium text-white shadow-sm transition-colors hover:border-accent-cta-hover hover:bg-accent-cta-hover disabled:cursor-not-allowed disabled:opacity-50 outline-none"
                  >
                    {adding
                      ? t("common.loading")
                      : t("project.addSelected", { count: selected.size })}
                  </button>
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
