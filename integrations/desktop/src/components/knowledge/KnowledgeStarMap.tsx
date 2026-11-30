import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ZoomIn, ZoomOut, RotateCcw, Focus, ArrowRight, FileText } from "lucide-react";
import type { DomainHandoff, KnowledgeGraphNode } from "../../lib/tauri";
import { useThemeContext } from "../../context/ThemeContext";
import { cn } from "../../utils";

export type StarMapMode = "hierarchy" | "handoffs" | "refs";

interface Props {
  nodes: KnowledgeGraphNode[];
  handoffs: DomainHandoff[];
  selectedPath: string | null;
  onSelectNode: (relativePath: string) => void;
}

interface Point {
  x: number;
  y: number;
}

interface EdgeDraw {
  id: string;
  from: string;
  to: string;
  handoff?: DomainHandoff;
}

function kindRadius(kind: string): number {
  switch (kind) {
    case "overview":
      return 9;
    case "domain":
      return 7;
    case "cross_domain":
      return 6;
    default:
      return 5;
  }
}

function readThemePalette(isDark: boolean) {
  const styles = getComputedStyle(document.documentElement);
  const token = (name: string, fallback: string) =>
    styles.getPropertyValue(name).trim() || fallback;

  return {
    bg: token("--color-bg", isDark ? "#0C0C0F" : "#FAFAFA"),
    accent: token("--color-accent", isDark ? "#10B981" : "#059669"),
    textPrimary: token("--color-text-primary", isDark ? "#F4F4F5" : "#18181B"),
    textMuted: token("--color-text-muted", isDark ? "#71717A" : "#71717A"),
    edgeBase: isDark ? "rgba(161, 161, 170, 0.24)" : "rgba(113, 113, 122, 0.26)",
    edgeDim: isDark ? "rgba(161, 161, 170, 0.08)" : "rgba(113, 113, 122, 0.08)",
    domainColor: isDark ? "#38BDF8" : "#0284C7",
    crossDomainColor: isDark ? "#A78BFA" : "#7C3AED",
    guideColor: isDark ? "#FBBF24" : "#D97706",
    otherColor: isDark ? "#A1A1AA" : "#71717A",
    nodeStroke: isDark ? "#18181B" : "#FFFFFF",
  };
}

function computeInitialPositions(
  nodes: KnowledgeGraphNode[],
  width: number,
  height: number
): Map<string, Point> {
  const cx = width / 2;
  const cy = height / 2;
  const positions = new Map<string, Point>();
  const minDim = Math.min(width, height);

  const overviews = nodes.filter((n) => n.kind === "overview");
  const domains = nodes.filter((n) => n.kind === "domain");
  const crossDomains = nodes.filter((n) => n.kind === "cross_domain");
  const others = nodes.filter(
    (n) => n.kind !== "overview" && n.kind !== "domain" && n.kind !== "cross_domain"
  );

  // Center ring: overview docs
  overviews.forEach((node, idx) => {
    if (overviews.length === 1) {
      positions.set(node.relative_path, { x: cx, y: cy });
    } else {
      const angle = (idx / overviews.length) * Math.PI * 2 - Math.PI / 2;
      const r = Math.min(48, minDim * 0.1);
      positions.set(node.relative_path, {
        x: cx + Math.cos(angle) * r,
        y: cy + Math.sin(angle) * r,
      });
    }
  });

  // Middle ring: business domains
  const rDomain = Math.max(105, minDim * 0.27);
  domains.forEach((node, idx) => {
    const angle = (idx / Math.max(domains.length, 1)) * Math.PI * 2 - Math.PI / 2;
    positions.set(node.relative_path, {
      x: cx + Math.cos(angle) * rDomain,
      y: cy + Math.sin(angle) * rDomain,
    });
  });

  // Outer ring: cross-domain & guides & references
  const outer = [...crossDomains, ...others];
  const rOuter = Math.max(175, minDim * 0.42);
  outer.forEach((node, idx) => {
    const angle = (idx / Math.max(outer.length, 1)) * Math.PI * 2 - Math.PI / 3;
    positions.set(node.relative_path, {
      x: cx + Math.cos(angle) * rOuter,
      y: cy + Math.sin(angle) * rOuter,
    });
  });

  return positions;
}

function pointToSegmentDist(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

export function KnowledgeStarMap({ nodes, handoffs, selectedPath, onSelectNode }: Props) {
  const { t } = useTranslation();
  const { resolvedTheme } = useThemeContext();
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const [mode, setMode] = useState<StarMapMode>("hierarchy");
  const [focusOnly, setFocusOnly] = useState(false);
  const [canvasSize, setCanvasSize] = useState({ width: 560, height: 420 });
  const [hoveredPath, setHoveredPath] = useState<string | null>(null);
  const [selectedHandoffIdx, setSelectedHandoffIdx] = useState<number | null>(null);

  const transformRef = useRef({ x: 0, y: 0, scale: 1 });
  const positionsRef = useRef<Map<string, Point>>(new Map());
  const dragRef = useRef<
    | { kind: "pan"; startX: number; startY: number; origX: number; origY: number; moved: boolean }
    | { kind: "node"; path: string; moved: boolean }
    | null
  >(null);
  const [renderTick, setRenderTick] = useState(0);

  // Measure container dynamically
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setCanvasSize({ width: Math.floor(rect.width), height: Math.floor(rect.height) });
      }
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Recompute initial layout when node set changes
  const nodesKey = useMemo(
    () => nodes.map((n) => n.relative_path).join("|"),
    [nodes]
  );

  useEffect(() => {
    positionsRef.current = computeInitialPositions(nodes, canvasSize.width, canvasSize.height);
    transformRef.current = { x: 0, y: 0, scale: 1 };
  }, [nodesKey, nodes, canvasSize.width, canvasSize.height]);

  const edges = useMemo<EdgeDraw[]>(() => {
    const out: EdgeDraw[] = [];
    if (mode === "handoffs") {
      handoffs.forEach((h, idx) => {
        if (h.from_node && h.to_node && h.from_node !== h.to_node) {
          out.push({
            id: `handoff-${idx}`,
            from: h.from_node,
            to: h.to_node,
            handoff: h,
          });
        }
      });
      return out;
    }

    if (mode === "refs") {
      for (const node of nodes) {
        for (const target of node.out_links) {
          out.push({ id: `ref:${node.relative_path}->${target}`, from: node.relative_path, to: target });
        }
      }
      return out;
    }

    // hierarchy mode: connect overview -> domains, and actual markdown links
    const overviewNode =
      nodes.find((n) => n.relative_path.toLowerCase() === "architecture-overview.md") ||
      nodes.find((n) => n.kind === "overview");
    const seen = new Set<string>();
    for (const node of nodes) {
      for (const target of node.out_links) {
        const key = `${node.relative_path}->${target}`;
        if (seen.add(key)) {
          out.push({ id: key, from: node.relative_path, to: target });
        }
      }
      if (overviewNode && node.relative_path !== overviewNode.relative_path && node.kind === "domain") {
        const key = `${overviewNode.relative_path}->${node.relative_path}`;
        if (!seen.has(key)) {
          seen.add(key);
          out.push({ id: key, from: overviewNode.relative_path, to: node.relative_path });
        }
      }
    }
    return out;
  }, [mode, nodes, handoffs]);

  const visibleNodeSet = useMemo(() => {
    const all = new Set(nodes.map((n) => n.relative_path));
    if (mode === "handoffs") {
      const inHandoff = new Set<string>();
      for (const e of edges) {
        inHandoff.add(e.from);
        inHandoff.add(e.to);
      }
      if (inHandoff.size > 0) return inHandoff;
      const domainOnly = new Set(nodes.filter((n) => n.kind === "domain" || n.kind === "overview").map((n) => n.relative_path));
      return domainOnly.size > 0 ? domainOnly : all;
    }
    if (!focusOnly || !selectedPath) return all;
    const neighborhood = new Set<string>([selectedPath]);
    for (const e of edges) {
      if (e.from === selectedPath) neighborhood.add(e.to);
      if (e.to === selectedPath) neighborhood.add(e.from);
    }
    return neighborhood;
  }, [mode, edges, focusOnly, selectedPath, nodes]);

  // Draw crisp 2D dot-and-line star-map
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    canvas.width = canvasSize.width * dpr;
    canvas.height = canvasSize.height * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const palette = readThemePalette(resolvedTheme === "dark");
    ctx.clearRect(0, 0, canvasSize.width, canvasSize.height);
    ctx.fillStyle = palette.bg;
    ctx.fillRect(0, 0, canvasSize.width, canvasSize.height);

    const { x: tx, y: ty, scale } = transformRef.current;
    ctx.save();
    ctx.translate(tx, ty);
    ctx.scale(scale, scale);

    const activeFocus = hoveredPath || selectedPath;
    const connectedSet = new Set<string>();
    if (activeFocus) {
      connectedSet.add(activeFocus);
      for (const edge of edges) {
        if (edge.from === activeFocus) connectedSet.add(edge.to);
        if (edge.to === activeFocus) connectedSet.add(edge.from);
      }
    }

    // Draw edges
    edges.forEach((edge, idx) => {
      if (!visibleNodeSet.has(edge.from) || !visibleNodeSet.has(edge.to)) return;
      const p1 = positionsRef.current.get(edge.from);
      const p2 = positionsRef.current.get(edge.to);
      if (!p1 || !p2) return;

      const isHandoffSelected = mode === "handoffs" && selectedHandoffIdx === idx;
      const isHighlighted =
        isHandoffSelected ||
        (activeFocus ? edge.from === activeFocus || edge.to === activeFocus : false);

      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.lineWidth = isHandoffSelected ? 2.2 : isHighlighted ? 1.5 : 1;
      ctx.strokeStyle = isHighlighted
        ? palette.accent
        : activeFocus
          ? palette.edgeDim
          : palette.edgeBase;
      ctx.stroke();

      // Small arrow tip for directed modes
      if (mode === "handoffs" || (mode === "refs" && isHighlighted)) {
        const angle = Math.atan2(p2.y - p1.y, p2.x - p1.x);
        const stopDist = 12;
        const ax = p2.x - Math.cos(angle) * stopDist;
        const ay = p2.y - Math.sin(angle) * stopDist;
        const head = 6;
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(ax - head * Math.cos(angle - Math.PI / 6), ay - head * Math.sin(angle - Math.PI / 6));
        ctx.lineTo(ax - head * Math.cos(angle + Math.PI / 6), ay - head * Math.sin(angle + Math.PI / 6));
        ctx.closePath();
        ctx.fillStyle = isHighlighted ? palette.accent : palette.textMuted;
        ctx.fill();
      }
    });

    // Draw nodes (clean dots + crisp labels)
    for (const node of nodes) {
      if (!visibleNodeSet.has(node.relative_path)) continue;
      const pos = positionsRef.current.get(node.relative_path);
      if (!pos) continue;

      const isSelected = node.relative_path === selectedPath;
      const isHovered = node.relative_path === hoveredPath;
      const isDimmed = Boolean(activeFocus && !connectedSet.has(node.relative_path));
      const r = kindRadius(node.kind) + (isSelected || isHovered ? 2 : 0);

      let fill = palette.otherColor;
      if (node.kind === "overview") fill = palette.accent;
      else if (node.kind === "domain") fill = palette.domainColor;
      else if (node.kind === "cross_domain") fill = palette.crossDomainColor;
      else if (node.kind === "guide") fill = palette.guideColor;

      ctx.save();
      ctx.globalAlpha = isDimmed ? 0.28 : 1;

      if (isSelected) {
        ctx.beginPath();
        ctx.arc(pos.x, pos.y, r + 4, 0, Math.PI * 2);
        ctx.strokeStyle = palette.accent;
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }

      ctx.beginPath();
      ctx.arc(pos.x, pos.y, r, 0, Math.PI * 2);
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = palette.nodeStroke;
      ctx.stroke();

      // Label
      const label = node.title.length > 18 ? `${node.title.slice(0, 17)}…` : node.title;
      ctx.font = `${isSelected || isHovered ? "600" : "400"} 11px -apple-system, BlinkMacSystemFont, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      ctx.fillStyle = isSelected || isHovered ? palette.textPrimary : palette.textMuted;
      ctx.fillText(label, pos.x, pos.y + r + 5);
      ctx.restore();
    }

    ctx.restore();
  }, [
    nodes,
    edges,
    visibleNodeSet,
    selectedPath,
    hoveredPath,
    selectedHandoffIdx,
    mode,
    canvasSize,
    resolvedTheme,
    renderTick,
  ]);

  const toWorld = (clientX: number, clientY: number): Point => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    const { x, y, scale } = transformRef.current;
    return {
      x: (clientX - rect.left - x) / scale,
      y: (clientY - rect.top - y) / scale,
    };
  };

  const hitTestNode = (wx: number, wy: number): KnowledgeGraphNode | null => {
    for (let i = nodes.length - 1; i >= 0; i -= 1) {
      const node = nodes[i];
      if (!visibleNodeSet.has(node.relative_path)) continue;
      const p = positionsRef.current.get(node.relative_path);
      if (!p) continue;
      const r = kindRadius(node.kind) + 6;
      if (Math.hypot(wx - p.x, wy - p.y) <= r) return node;
    }
    return null;
  };

  const hitTestHandoffEdge = (wx: number, wy: number): number | null => {
    if (mode !== "handoffs") return null;
    for (let i = 0; i < edges.length; i += 1) {
      const e = edges[i];
      const p1 = positionsRef.current.get(e.from);
      const p2 = positionsRef.current.get(e.to);
      if (!p1 || !p2) continue;
      if (pointToSegmentDist(wx, wy, p1.x, p1.y, p2.x, p2.y) <= 8) {
        return i;
      }
    }
    return null;
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const world = toWorld(e.clientX, e.clientY);
    const hit = hitTestNode(world.x, world.y);
    if (hit) {
      dragRef.current = { kind: "node", path: hit.relative_path, moved: false };
    } else {
      dragRef.current = {
        kind: "pan",
        startX: e.clientX,
        startY: e.clientY,
        origX: transformRef.current.x,
        origY: transformRef.current.y,
        moved: false,
      };
    }
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (drag) {
      if (drag.kind === "node") {
        const world = toWorld(e.clientX, e.clientY);
        positionsRef.current.set(drag.path, world);
        drag.moved = true;
        setRenderTick((v) => v + 1);
        return;
      }
      const dx = e.clientX - drag.startX;
      const dy = e.clientY - drag.startY;
      if (Math.hypot(dx, dy) > 3) drag.moved = true;
      transformRef.current.x = drag.origX + dx;
      transformRef.current.y = drag.origY + dy;
      setRenderTick((v) => v + 1);
      return;
    }

    const world = toWorld(e.clientX, e.clientY);
    const hit = hitTestNode(world.x, world.y);
    setHoveredPath(hit?.relative_path ?? null);
  };

  const handleMouseUp = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag || drag.moved) return;

    const world = toWorld(e.clientX, e.clientY);
    const hit = hitTestNode(world.x, world.y);
    if (hit) {
      setSelectedHandoffIdx(null);
      onSelectNode(hit.relative_path);
      return;
    }
    const edgeIdx = hitTestHandoffEdge(world.x, world.y);
    setSelectedHandoffIdx(edgeIdx);
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.1 : 0.9;
    const prev = transformRef.current;
    const nextScale = Math.max(0.45, Math.min(2.6, prev.scale * factor));
    const rect = canvasRef.current?.getBoundingClientRect();
    if (rect) {
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      prev.x = mx - ((mx - prev.x) / prev.scale) * nextScale;
      prev.y = my - ((my - prev.y) / prev.scale) * nextScale;
    }
    prev.scale = nextScale;
    setRenderTick((v) => v + 1);
  };

  const zoomBy = (factor: number) => {
    const prev = transformRef.current;
    const cx = canvasSize.width / 2;
    const cy = canvasSize.height / 2;
    const nextScale = Math.max(0.45, Math.min(2.6, prev.scale * factor));
    prev.x = cx - ((cx - prev.x) / prev.scale) * nextScale;
    prev.y = cy - ((cy - prev.y) / prev.scale) * nextScale;
    prev.scale = nextScale;
    setRenderTick((v) => v + 1);
  };

  const resetView = () => {
    positionsRef.current = computeInitialPositions(nodes, canvasSize.width, canvasSize.height);
    transformRef.current = { x: 0, y: 0, scale: 1 };
    setSelectedHandoffIdx(null);
    setRenderTick((v) => v + 1);
  };

  const activeHandoff =
    mode === "handoffs" && selectedHandoffIdx !== null
      ? edges[selectedHandoffIdx]?.handoff ?? null
      : null;

  return (
    <div className="flex h-full flex-col overflow-hidden rounded-xl border border-border-subtle bg-surface">
      {/* Mode & Controls Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle bg-bg-secondary px-3 py-2">
        <div className="inline-flex rounded-lg border border-border-subtle bg-background p-0.5">
          {(
            [
              { id: "hierarchy", label: t("knowledge.mapModeHierarchy") },
              { id: "handoffs", label: t("knowledge.mapModeHandoffs") },
              { id: "refs", label: t("knowledge.mapModeRefs") },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setMode(item.id);
                setSelectedHandoffIdx(null);
              }}
              className={cn(
                "rounded-md px-2.5 py-1 text-[12px] font-medium transition-colors outline-none",
                mode === item.id
                  ? "bg-surface-active text-primary"
                  : "text-muted hover:text-secondary"
              )}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1">
          {mode !== "handoffs" && (
            <button
              type="button"
              onClick={() => setFocusOnly((v) => !v)}
              title={t("knowledge.mapFocusToggle")}
              className={cn(
                "inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors outline-none",
                focusOnly
                  ? "border-accent-border bg-accent-bg text-accent-light"
                  : "border-border-subtle bg-background text-muted hover:text-primary"
              )}
            >
              <Focus className="h-3 w-3" />
              {focusOnly ? t("knowledge.mapFocused") : t("knowledge.mapFull")}
            </button>
          )}
          <button
            type="button"
            onClick={() => zoomBy(1.18)}
            className="rounded-md border border-border-subtle bg-background p-1 text-muted hover:text-primary outline-none"
            title="Zoom in"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => zoomBy(0.84)}
            className="rounded-md border border-border-subtle bg-background p-1 text-muted hover:text-primary outline-none"
            title="Zoom out"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={resetView}
            className="rounded-md border border-border-subtle bg-background p-1 text-muted hover:text-primary outline-none"
            title={t("knowledge.mapReset")}
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Canvas Container */}
      <div ref={containerRef} className="relative min-h-[320px] flex-1">
        {nodes.length === 0 ? (
          <div className="flex h-full items-center justify-center p-6 text-center text-[13px] text-muted">
            {t("knowledge.emptyGraph")}
          </div>
        ) : (
          <canvas
            ref={canvasRef}
            onMouseDown={handleMouseDown}
            onMouseMove={handleMouseMove}
            onMouseUp={handleMouseUp}
            onMouseLeave={() => {
              dragRef.current = null;
              setHoveredPath(null);
            }}
            onWheel={handleWheel}
            className={cn(
              "block h-full w-full",
              hoveredPath ? "cursor-pointer" : "cursor-grab active:cursor-grabbing"
            )}
          />
        )}

        {/* Legend pill */}
        <div className="pointer-events-none absolute bottom-2.5 left-3 flex flex-wrap items-center gap-3 rounded-lg border border-border-subtle bg-surface/90 px-2.5 py-1 text-[11px] text-muted backdrop-blur-sm">
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-emerald-500" />
            {t("knowledge.kindOverview")}
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-sky-500" />
            {t("knowledge.kindDomain")}
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-violet-500" />
            {t("knowledge.kindCrossDomain")}
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-amber-500" />
            {t("knowledge.kindGuide")}
          </span>
        </div>
      </div>

      {/* Handoff Edge Evidence Drawer */}
      {mode === "handoffs" && (
        <div className="border-t border-border-subtle bg-bg-secondary px-3 py-2.5">
          {handoffs.length === 0 ? (
            <div className="text-[12px] text-muted">{t("knowledge.noHandoffs")}</div>
          ) : activeHandoff ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 text-[12px] font-medium text-primary">
                  <span>{activeHandoff.from_domain}</span>
                  <ArrowRight className="h-3.5 w-3.5 text-accent" />
                  <span>{activeHandoff.to_domain}</span>
                </div>
                <p className="mt-0.5 text-[12px] text-tertiary">{activeHandoff.summary}</p>
              </div>
              {activeHandoff.evidence_path && (
                <button
                  type="button"
                  onClick={() => onSelectNode(activeHandoff.evidence_path!)}
                  className="inline-flex items-center gap-1 rounded-lg border border-accent-border bg-accent-bg px-2.5 py-1 text-[12px] font-medium text-accent-light hover:bg-accent hover:text-white"
                >
                  <FileText className="h-3.5 w-3.5" />
                  {t("knowledge.openEvidence")}
                </button>
              )}
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-muted">{t("knowledge.handoffPickHint")}</span>
              {handoffs.slice(0, 4).map((h, i) => (
                <button
                  key={`${h.from_domain}-${h.to_domain}-${i}`}
                  type="button"
                  onClick={() => setSelectedHandoffIdx(i)}
                  className="inline-flex items-center gap-1 rounded-full border border-border-subtle bg-surface px-2 py-0.5 text-[11px] text-secondary hover:border-accent-border hover:text-accent"
                >
                  {h.from_domain} → {h.to_domain}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
