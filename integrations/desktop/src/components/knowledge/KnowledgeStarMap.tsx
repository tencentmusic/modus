import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ZoomIn,
  ZoomOut,
  RotateCcw,
  Focus,
  ArrowRight,
  FileText,
  GitFork,
  ChevronRight,
} from "lucide-react";
import type { DomainHandoff, KnowledgeGraphNode } from "../../lib/tauri";
import { useThemeContext } from "../../context/ThemeContext";
import { cn } from "../../utils";
import {
  buildKnowledgeHierarchy,
  type KnowledgeKind,
} from "./knowledgeHierarchy";
import {
  ForceGraphSimulation,
  type SimBounds,
  type SimEdgeInput,
  type SimNodeInput,
} from "./starMapPhysics";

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

interface CameraTransform {
  x: number;
  y: number;
  scale: number;
}

interface EdgeDraw {
  id: string;
  from: string;
  to: string;
  handoff?: DomainHandoff;
  /** 是否为域间弱关联丝线（用于在层级模式下构建自然星团而非机械车轮） */
  isCrossHint?: boolean;
  /** 仅双向边或域间协作边使用轻柔弧度，主结构线保持极简纤细直线 */
  curveSign: number;
}

interface ScreenRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Obsidian 风格克制节点比例：小巧、哑光、留白充足，靠尺寸层级区分枢纽与叶子。
 */
function kindBaseRadius(kind: KnowledgeKind): number {
  switch (kind) {
    case "overview":
      return 7.5;
    case "domain":
      return 5.4;
    case "cross_domain":
    case "constraint":
      return 4.5;
    case "guide":
      return 4.2;
    case "reference":
    case "module":
    case "business":
      return 3.6;
    default:
      return 3.4;
  }
}

function readThemePalette(isDark: boolean) {
  const styles = getComputedStyle(document.documentElement);
  const token = (name: string, fallback: string) =>
    styles.getPropertyValue(name).trim() || fallback;

  return {
    isDark,
    bg: token("--color-bg", isDark ? "#0B0F17" : "#F5F7FA"),
    surface: token("--color-surface", isDark ? "#151B28" : "#FFFFFF"),
    accent: token("--color-accent", isDark ? "#4B8EFF" : "#0052D9"),
    textPrimary: token("--color-text-primary", isDark ? "#F1F5FA" : "#111827"),
    textSecondary: token("--color-text-tertiary", isDark ? "#9DA8BA" : "#4B5565"),
    textMuted: token("--color-text-muted", isDark ? "#8592A6" : "#667085"),
    gridDot: isDark ? "rgba(173, 176, 177, 0.09)" : "rgba(173, 176, 177, 0.24)",
    edgeBase: isDark ? "rgba(173, 176, 177, 0.20)" : "rgba(140, 149, 163, 0.26)",
    edgeCross: isDark ? "rgba(173, 176, 177, 0.09)" : "rgba(173, 176, 177, 0.16)",
    edgeDim: isDark ? "rgba(173, 176, 177, 0.05)" : "rgba(173, 176, 177, 0.08)",
    edgeActive: isDark ? "rgba(75, 142, 255, 0.78)" : "rgba(0, 82, 217, 0.70)",
    // Tencent auxiliary palette mapped to knowledge taxonomy
    domainColor: token("--color-brand-teal", isDark ? "#00A9CE" : "#00A9CE"),
    referenceColor: token("--color-brand-spring", isDark ? "#79C000" : "#79C000"),
    moduleColor: token("--color-brand-purple", isDark ? "#C65AE0" : "#9B26B6"),
    businessColor: token("--color-brand-orange", isDark ? "#FF671F" : "#FF671F"),
    constraintColor: token("--color-danger", isDark ? "#F87171" : "#D92D20"),
    crossDomainColor: isDark ? "#DF92F2" : "#B544CF",
    guideColor: isDark ? "#FF945E" : "#EA6A15",
    otherColor: token("--color-brand-silver", "#ADB0B1"),
    labelHalo: isDark ? "rgba(11, 15, 23, 0.92)" : "rgba(245, 247, 250, 0.95)",
  };
}

function colorForKind(
  kind: KnowledgeKind,
  palette: ReturnType<typeof readThemePalette>
): string {
  switch (kind) {
    case "overview":
      return palette.accent;
    case "domain":
      return palette.domainColor;
    case "reference":
      return palette.referenceColor;
    case "module":
      return palette.moduleColor;
    case "business":
      return palette.businessColor;
    case "constraint":
      return palette.constraintColor;
    case "cross_domain":
      return palette.crossDomainColor;
    case "guide":
      return palette.guideColor;
    default:
      return palette.otherColor;
  }
}

function computeFitFromBounds(
  bounds: SimBounds | null,
  width: number,
  height: number
): CameraTransform {
  if (!bounds || width <= 0 || height <= 0) {
    return { x: width / 2, y: height / 2, scale: 1 };
  }
  const pad = 62;
  const spanX = Math.max(bounds.maxX - bounds.minX + pad * 2, 200);
  const spanY = Math.max(bounds.maxY - bounds.minY + pad * 2, 200);
  const scale = Math.max(0.28, Math.min(1.08, Math.min(width / spanX, height / spanY)));
  const midX = (bounds.minX + bounds.maxX) / 2;
  const midY = (bounds.minY + bounds.maxY) / 2;
  return {
    x: width / 2 - midX * scale,
    y: height / 2 - midY * scale,
    scale,
  };
}

function rectsOverlap(a: ScreenRect, b: ScreenRect): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

function hashUnit(key: string): number {
  let h = 2166136261;
  for (let i = 0; i < key.length; i += 1) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 1000) / 1000;
}

function quadraticControlPoint(p1: Point, p2: Point, curveSign: number): Point {
  const mx = (p1.x + p2.x) / 2;
  const my = (p1.y + p2.y) / 2;
  if (curveSign === 0) return { x: mx, y: my };
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const len = Math.hypot(dx, dy) || 1;
  const bend = Math.min(28, len * 0.13) * curveSign;
  return {
    x: mx - (dy / len) * bend,
    y: my + (dx / len) * bend,
  };
}

function pointToQuadraticDist(px: number, py: number, p1: Point, ctrl: Point, p2: Point): number {
  let best = Infinity;
  const steps = 12;
  let prevX = p1.x;
  let prevY = p1.y;
  for (let i = 1; i <= steps; i += 1) {
    const t = i / steps;
    const inv = 1 - t;
    const cx = inv * inv * p1.x + 2 * inv * t * ctrl.x + t * t * p2.x;
    const cy = inv * inv * p1.y + 2 * inv * t * ctrl.y + t * t * p2.y;
    const dx = cx - prevX;
    const dy = cy - prevY;
    const lenSq = dx * dx + dy * dy;
    const u = lenSq === 0 ? 0 : Math.max(0, Math.min(1, ((px - prevX) * dx + (py - prevY) * dy) / lenSq));
    const d = Math.hypot(px - (prevX + u * dx), py - (prevY + u * dy));
    if (d < best) best = d;
    prevX = cx;
    prevY = cy;
  }
  return best;
}

/** 估算中英文标题横向半宽，为力导向防重叠预留优雅呼吸空间 */
function estimateLabelHalfWidth(title: string): number {
  const capped = title.slice(0, 14);
  let width = 0;
  for (let i = 0; i < capped.length; i += 1) {
    width += capped.charCodeAt(i) > 255 ? 11 : 6;
  }
  return Math.max(26, width / 2 + 8);
}

export function KnowledgeStarMap({ nodes, handoffs, selectedPath, onSelectNode }: Props) {
  const { t } = useTranslation();
  const { resolvedTheme } = useThemeContext();
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const [mode, setMode] = useState<StarMapMode>("hierarchy");
  const [focusOnly, setFocusOnly] = useState(false);
  const [expandAllOverride, setExpandAllOverride] = useState<{
    nodesKey: string;
    value: boolean;
  } | null>(null);
  const [manualCollapsed, setManualCollapsed] = useState<Set<string>>(new Set());
  const [canvasSize, setCanvasSize] = useState({ width: 560, height: 420 });
  const [hoveredPath, setHoveredPath] = useState<string | null>(null);
  const [selectedHandoffIdx, setSelectedHandoffIdx] = useState<number | null>(null);

  const simRef = useRef<ForceGraphSimulation>(new ForceGraphSimulation());
  const transformRef = useRef<CameraTransform>({ x: 280, y: 210, scale: 1 });
  const targetTransformRef = useRef<CameraTransform>({ x: 280, y: 210, scale: 1 });
  const autoFitRef = useRef(true);
  const prevModeRef = useRef<StarMapMode>(mode);
  const prevNodesKeyRef = useRef<string>("");
  const rafIdRef = useRef<number | null>(null);
  const lastFrameTimeRef = useRef<number>(0);

  const dragRef = useRef<
    | { kind: "pan"; startX: number; startY: number; origX: number; origY: number; moved: boolean }
    | { kind: "node"; path: string; startX: number; startY: number; moved: boolean }
    | null
  >(null);

  const hierarchy = useMemo(() => buildKnowledgeHierarchy(nodes), [nodes]);

  // 小型知识库默认展开全部层级；大型知识库默认按层级渐进展开，避免 200+ 节点拥挤
  const nodesKey = useMemo(() => nodes.map((n) => n.relative_path).join("|"), [nodes]);
  const expandAll =
    expandAllOverride?.nodesKey === nodesKey ? expandAllOverride.value : nodes.length <= 24;
  const collapseScope = `${nodesKey}::${selectedPath ?? ""}`;

  // 动态测量容器尺寸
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

  const activeAncestors = useMemo(
    () => (selectedPath ? hierarchy.getAncestorChain(selectedPath) : []),
    [hierarchy, selectedPath]
  );
  const activeAncestorSet = useMemo(() => new Set(activeAncestors), [activeAncestors]);

  // 当前在阅读层级中处于展开状态的分支集合
  const expandedBranchSet = useMemo(() => {
    const set = new Set<string>();
    const isManuallyCollapsed = (path: string) =>
      manualCollapsed.has(`${collapseScope}::${path}`);
    for (const r of hierarchy.roots) {
      set.add(r);
    }
    for (const p of activeAncestors) {
      if (!isManuallyCollapsed(p)) {
        set.add(p);
      }
    }
    if (expandAll) {
      for (const node of nodes) {
        if (
          (hierarchy.childrenByPath.get(node.relative_path)?.length ?? 0) > 0 &&
          !isManuallyCollapsed(node.relative_path)
        ) {
          set.add(node.relative_path);
        }
      }
    }
    return set;
  }, [manualCollapsed, collapseScope, hierarchy, activeAncestors, expandAll, nodes]);

  // 域间协作关系：优先使用 architecture-overview.md 解析出的显式协作表；
  // 若总览文档未提供标准表格或未解析出有效节点边，则自动从各业务域子文档之间的跨领域真实引用聚合生成。
  const effectiveHandoffs = useMemo<DomainHandoff[]>(() => {
    const explicit = handoffs.filter(
      (h) => h.from_node && h.to_node && h.from_node !== h.to_node
    );
    if (explicit.length > 0) return explicit;

    const domainRootFor = (path: string): string | null => {
      const chain = hierarchy.getAncestorChain(path);
      for (const p of chain) {
        if (hierarchy.kindByPath.get(p) === "domain") return p;
      }
      return null;
    };

    const grouped = new Map<
      string,
      { fromNode: string; toNode: string; count: number; samples: string[]; evidencePath: string }
    >();

    for (const node of nodes) {
      const fromDom = domainRootFor(node.relative_path);
      if (!fromDom) continue;
      for (const target of node.out_links) {
        const toDom = domainRootFor(target);
        if (!toDom || toDom === fromDom) continue;
        const key = `${fromDom}=>${toDom}`;
        const existing = grouped.get(key);
        const targetTitle = hierarchy.nodeByPath.get(target)?.title ?? target;
        if (existing) {
          existing.count += 1;
          if (existing.samples.length < 3 && !existing.samples.includes(targetTitle)) {
            existing.samples.push(targetTitle);
          }
        } else {
          grouped.set(key, {
            fromNode: fromDom,
            toNode: toDom,
            count: 1,
            samples: [targetTitle],
            evidencePath: node.relative_path,
          });
        }
      }
    }

    return Array.from(grouped.values())
      .sort((a, b) => b.count - a.count)
      .map((item) => {
        const fromTitle = hierarchy.nodeByPath.get(item.fromNode)?.title ?? item.fromNode;
        const toTitle = hierarchy.nodeByPath.get(item.toNode)?.title ?? item.toNode;
        return {
          from_domain: fromTitle,
          to_domain: toTitle,
          from_node: item.fromNode,
          to_node: item.toNode,
          summary: `${item.count} 处跨领域引用（涉及：${item.samples.join("、")}）`,
          evidence_path: item.evidencePath,
        };
      });
  }, [handoffs, nodes, hierarchy]);

  const edges = useMemo<EdgeDraw[]>(() => {
    const raw: Array<Omit<EdgeDraw, "curveSign">> = [];
    if (mode === "handoffs") {
      effectiveHandoffs.forEach((h, idx) => {
        if (h.from_node && h.to_node && h.from_node !== h.to_node) {
          raw.push({
            id: `handoff-${idx}`,
            from: h.from_node,
            to: h.to_node,
            handoff: h,
          });
        }
      });
    } else if (mode === "refs") {
      for (const node of nodes) {
        for (const target of node.out_links) {
          if (target !== node.relative_path) {
            raw.push({
              id: `ref:${node.relative_path}->${target}`,
              from: node.relative_path,
              to: target,
            });
          }
        }
      }
    } else {
      // 层级父子主干连线
      for (const node of nodes) {
        const parent = hierarchy.parentByPath.get(node.relative_path);
        if (parent) {
          raw.push({
            id: `tree:${parent}->${node.relative_path}`,
            from: parent,
            to: node.relative_path,
          });
        }
      }
      // 叠加真实域间协作弱丝线，让相关业务域在力导向中自然成簇，打破机械星形车轮感
      const seenCross = new Set<string>();
      for (const h of effectiveHandoffs) {
        if (!h.from_node || !h.to_node || h.from_node === h.to_node) continue;
        const pair =
          h.from_node < h.to_node ? `${h.from_node}::${h.to_node}` : `${h.to_node}::${h.from_node}`;
        if (seenCross.has(pair)) continue;
        seenCross.add(pair);
        raw.push({
          id: `cross:${pair}`,
          from: h.from_node,
          to: h.to_node,
          isCrossHint: true,
        });
      }
    }

    const pairKey = (a: string, b: string) => `${a}=>${b}`;
    const directedSet = new Set(raw.filter((e) => !e.isCrossHint).map((e) => pairKey(e.from, e.to)));

    return raw.map((e) => {
      if (e.isCrossHint) {
        return { ...e, curveSign: 0 };
      }
      const hasReverse = directedSet.has(pairKey(e.to, e.from));
      let curveSign = 0;
      if (hasReverse) {
        curveSign = 1.05;
      } else if (mode === "handoffs") {
        curveSign = 0.45;
      }
      return { ...e, curveSign };
    });
  }, [mode, nodes, effectiveHandoffs, hierarchy]);

  const visibleNodeSet = useMemo(() => {
    if (mode === "handoffs") {
      const inHandoff = new Set<string>();
      for (const e of edges) {
        inHandoff.add(e.from);
        inHandoff.add(e.to);
      }
      if (inHandoff.size > 0) return inHandoff;
      const domainOnly = new Set(
        nodes
          .filter((n) => {
            const k = hierarchy.kindByPath.get(n.relative_path);
            return k === "domain" || k === "overview";
          })
          .map((n) => n.relative_path)
      );
      return domainOnly.size > 0 ? domainOnly : new Set(nodes.map((n) => n.relative_path));
    }

    if (mode === "refs") {
      if (focusOnly && selectedPath) {
        const neighborhood = new Set<string>([selectedPath]);
        for (const e of edges) {
          if (e.from === selectedPath) neighborhood.add(e.to);
          if (e.to === selectedPath) neighborhood.add(e.from);
        }
        return neighborhood;
      }
      return new Set(nodes.map((n) => n.relative_path));
    }

    if (focusOnly && selectedPath) {
      const focused = new Set<string>(activeAncestors);
      for (const child of hierarchy.childrenByPath.get(selectedPath) ?? []) {
        focused.add(child);
      }
      const parent = hierarchy.parentByPath.get(selectedPath);
      if (parent) {
        for (const sibling of hierarchy.childrenByPath.get(parent) ?? []) {
          focused.add(sibling);
        }
      }
      return focused;
    }

    const visible = new Set<string>();
    const walk = (path: string) => {
      visible.add(path);
      if (!expandedBranchSet.has(path)) return;
      for (const child of hierarchy.childrenByPath.get(path) ?? []) {
        walk(child);
      }
    };
    for (const r of hierarchy.roots) {
      walk(r);
    }
    return visible;
  }, [mode, edges, focusOnly, selectedPath, nodes, hierarchy, expandedBranchSet, activeAncestors]);

  const degreeMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const edge of edges) {
      if (!visibleNodeSet.has(edge.from) || !visibleNodeSet.has(edge.to)) continue;
      map.set(edge.from, (map.get(edge.from) ?? 0) + 1);
      map.set(edge.to, (map.get(edge.to) ?? 0) + 1);
    }
    return map;
  }, [edges, visibleNodeSet]);

  const renderStateRef = useRef({
    nodes,
    edges,
    visibleNodeSet,
    selectedPath,
    hoveredPath,
    selectedHandoffIdx,
    mode,
    canvasSize,
    resolvedTheme,
    hierarchy,
    activeAncestorSet,
    expandedBranchSet,
    degreeMap,
  });

  useEffect(() => {
    renderStateRef.current = {
      nodes,
      edges,
      visibleNodeSet,
      selectedPath,
      hoveredPath,
      selectedHandoffIdx,
      mode,
      canvasSize,
      resolvedTheme,
      hierarchy,
      activeAncestorSet,
      expandedBranchSet,
      degreeMap,
    };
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
    hierarchy,
    activeAncestorSet,
    expandedBranchSet,
    degreeMap,
  ]);

  // 单帧 Canvas 绘制：极简 Obsidian 哑光美学 + 细腻空间点阵 + 聚光灯交互
  const drawFrame = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const {
      nodes: curNodes,
      edges: curEdges,
      visibleNodeSet: curVisible,
      selectedPath: curSelected,
      hoveredPath: curHovered,
      selectedHandoffIdx: curHandoffIdx,
      mode: curMode,
      canvasSize: curSize,
      resolvedTheme: curTheme,
      hierarchy: curHierarchy,
      activeAncestorSet: curAncestors,
      expandedBranchSet: curExpanded,
    } = renderStateRef.current;

    const sim = simRef.current;
    const dpr = window.devicePixelRatio || 1;
    const targetW = Math.max(1, Math.floor(curSize.width * dpr));
    const targetH = Math.max(1, Math.floor(curSize.height * dpr));
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const palette = readThemePalette(curTheme === "dark");
    const { x: tx, y: ty, scale } = transformRef.current;

    // 1. 纯净画布底色 + 极细世界坐标空间点阵（随平移/缩放微动，营造轻盈空间深度）
    ctx.clearRect(0, 0, curSize.width, curSize.height);
    ctx.fillStyle = palette.bg;
    ctx.fillRect(0, 0, curSize.width, curSize.height);

    const baseSpacing = scale < 0.5 ? 64 : 32;
    const screenStep = baseSpacing * scale;
    if (screenStep >= 14) {
      const startX = ((tx % screenStep) + screenStep) % screenStep;
      const startY = ((ty % screenStep) + screenStep) % screenStep;
      ctx.fillStyle = palette.gridDot;
      for (let gx = startX; gx < curSize.width; gx += screenStep) {
        for (let gy = startY; gy < curSize.height; gy += screenStep) {
          ctx.fillRect(gx - 0.5, gy - 0.5, 1.1, 1.1);
        }
      }
    }

    // 关键细节：默认选中根总览节点时，不触发全图“聚光灯爆绿”，保持通透轻盈的星图全貌；
    // 仅在鼠标悬停、或选中具体下级节点时，才激活 Obsidian 风格聚光灯聚焦邻域。
    const isRootSelectedOnly =
      !curHovered && Boolean(curSelected) && curHierarchy.roots.includes(curSelected!);
    const spotlightNode = curHovered ?? (isRootSelectedOnly ? null : curSelected);

    const connectedSet = new Set<string>();
    if (spotlightNode) {
      connectedSet.add(spotlightNode);
      for (const p of curHierarchy.getAncestorChain(spotlightNode)) {
        connectedSet.add(p);
      }
      for (const edge of curEdges) {
        if (!curVisible.has(edge.from) || !curVisible.has(edge.to)) continue;
        if (edge.from === spotlightNode) connectedSet.add(edge.to);
        if (edge.to === spotlightNode) connectedSet.add(edge.from);
      }
    }

    ctx.save();
    ctx.translate(tx, ty);
    ctx.scale(scale, scale);

    // 2. 绘制纤细丝线连边（默认极淡中性细线，悬停或选中路径时温柔点亮）
    const invScale = 1 / Math.max(0.65, Math.min(scale, 1.35));
    curEdges.forEach((edge, idx) => {
      if (!curVisible.has(edge.from) || !curVisible.has(edge.to)) return;
      const s1 = sim.nodes.get(edge.from);
      const s2 = sim.nodes.get(edge.to);
      if (!s1 || !s2) return;

      const isHandoffSelected = curMode === "handoffs" && curHandoffIdx === idx;
      const isOnActivePath =
        curMode === "hierarchy" &&
        !edge.isCrossHint &&
        !isRootSelectedOnly &&
        curAncestors.has(edge.from) &&
        curAncestors.has(edge.to);
      const isDirectHover = spotlightNode
        ? edge.from === spotlightNode || edge.to === spotlightNode
        : false;
      const isHighlighted = isHandoffSelected || isOnActivePath || isDirectHover;

      const ctrl = quadraticControlPoint(s1, s2, edge.curveSign);
      const edgeAppear = Math.min(s1.appear, s2.appear);

      ctx.save();
      ctx.globalAlpha = edgeAppear;
      ctx.beginPath();
      ctx.moveTo(s1.x, s1.y);
      if (edge.curveSign === 0) {
        ctx.lineTo(s2.x, s2.y);
      } else {
        ctx.quadraticCurveTo(ctrl.x, ctrl.y, s2.x, s2.y);
      }

      if (isHighlighted) {
        ctx.lineWidth = (isHandoffSelected || isOnActivePath ? 1.5 : 1.25) * invScale;
        ctx.strokeStyle = palette.edgeActive;
      } else if (edge.isCrossHint) {
        ctx.lineWidth = 0.8 * invScale;
        ctx.strokeStyle = spotlightNode ? palette.edgeDim : palette.edgeCross;
      } else {
        ctx.lineWidth = 0.9 * invScale;
        ctx.strokeStyle = spotlightNode ? palette.edgeDim : palette.edgeBase;
      }
      ctx.stroke();

      // 有向模式绘制精巧小箭头
      if (curMode === "handoffs" || (curMode === "refs" && isHighlighted)) {
        const endAngle = Math.atan2(s2.y - ctrl.y, s2.x - ctrl.x);
        const stopDist = s2.radius + 4.5;
        const ax = s2.x - Math.cos(endAngle) * stopDist;
        const ay = s2.y - Math.sin(endAngle) * stopDist;
        const head = isHighlighted ? 5.5 : 4.5;
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        ctx.lineTo(
          ax - head * Math.cos(endAngle - Math.PI / 6),
          ay - head * Math.sin(endAngle - Math.PI / 6)
        );
        ctx.lineTo(
          ax - head * Math.cos(endAngle + Math.PI / 6),
          ay - head * Math.sin(endAngle + Math.PI / 6)
        );
        ctx.closePath();
        ctx.fillStyle = isHighlighted ? palette.accent : palette.textMuted;
        ctx.fill();
      }
      ctx.restore();
    });

    // 3. 按景深顺序绘制极简哑光节点（去掉浮夸 3D 高光与冗余白框角标）
    const visibleNodes = curNodes
      .filter((n) => curVisible.has(n.relative_path) && sim.nodes.has(n.relative_path))
      .sort((a, b) => {
        const sa = sim.nodes.get(a.relative_path)!;
        const sb = sim.nodes.get(b.relative_path)!;
        const prioA = a.relative_path === curHovered ? 3 : a.relative_path === curSelected ? 2 : 0;
        const prioB = b.relative_path === curHovered ? 3 : b.relative_path === curSelected ? 2 : 0;
        if (prioA !== prioB) return prioA - prioB;
        return sa.zDepth - sb.zDepth;
      });

    for (const node of visibleNodes) {
      const state = sim.nodes.get(node.relative_path)!;
      const kind = curHierarchy.kindByPath.get(node.relative_path) ?? "other";
      const isSelected = node.relative_path === curSelected;
      const isHovered = node.relative_path === curHovered;
      const isDimmed = Boolean(spotlightNode && !connectedSet.has(node.relative_path));

      const baseR = state.radius * (0.65 + 0.35 * state.appear);
      const r = baseR + (isHovered ? 1.8 : isSelected ? 1.2 : 0);
      const fill = colorForKind(kind, palette);

      const totalChildren = curHierarchy.childrenByPath.get(node.relative_path)?.length ?? 0;
      const isCollapsedBranch =
        curMode === "hierarchy" && totalChildren > 0 && !curExpanded.has(node.relative_path);

      // 伪空间景深：外层叶子略微柔化，核心与聚焦节点保持锐利
      const depthAlpha = isHovered || isSelected || kind === "overview" || kind === "domain" ? 1 : 0.86;

      ctx.save();
      ctx.globalAlpha = (isDimmed ? 0.16 : depthAlpha) * state.appear;

      // 仅在悬停或选中时浮现一圈克制的半透明光晕环
      if (isHovered || isSelected) {
        ctx.beginPath();
        ctx.arc(state.x, state.y, r + 5.5, 0, Math.PI * 2);
        ctx.fillStyle = fill;
        ctx.save();
        ctx.globalAlpha *= isHovered ? 0.16 : 0.12;
        ctx.fill();
        ctx.restore();
      }

      // 折叠分支：用 3 颗极细微卫星星点暗示内含子文档，取代喧宾夺主的 +13 白底角标
      if (isCollapsedBranch) {
        const orbitR = r + 3.6;
        const seedAngle = hashUnit(node.relative_path) * Math.PI * 2;
        ctx.save();
        ctx.fillStyle = fill;
        ctx.globalAlpha *= isHovered ? 0.72 : 0.36;
        for (let k = 0; k < 3; k += 1) {
          const a = seedAngle + (k * Math.PI * 2) / 3;
          ctx.beginPath();
          ctx.arc(state.x + Math.cos(a) * orbitR, state.y + Math.sin(a) * orbitR, 1.15, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }

      // 主节点圆点：纯净哑光质感
      ctx.beginPath();
      ctx.arc(state.x, state.y, r, 0, Math.PI * 2);
      ctx.fillStyle = fill;
      ctx.fill();

      // 选中节点增加一根极细外环，清晰标识当前阅读位置
      if (isSelected && !isHovered) {
        ctx.beginPath();
        ctx.arc(state.x, state.y, r + 2.6, 0, Math.PI * 2);
        ctx.strokeStyle = fill;
        ctx.lineWidth = 1.1 * invScale;
        ctx.save();
        ctx.globalAlpha *= 0.6;
        ctx.stroke();
        ctx.restore();
      }

      ctx.restore();
    }

    ctx.restore();

    // 4. 屏幕空间锐利文字标签（优先级防重叠 + 缩放渐隐 + 柔和底色描边）
    const placedLabels: ScreenRect[] = [];
    const labelCandidates = visibleNodes
      .map((node) => {
        const state = sim.nodes.get(node.relative_path)!;
        const kind = curHierarchy.kindByPath.get(node.relative_path) ?? "other";
        const depth = curHierarchy.depthByPath.get(node.relative_path) ?? 0;
        const isSelected = node.relative_path === curSelected;
        const isHovered = node.relative_path === curHovered;
        const isAncestor = !isRootSelectedOnly && curAncestors.has(node.relative_path);
        const isConnected = connectedSet.has(node.relative_path);

        let priority = 10 - depth;
        if (kind === "overview") priority += 40;
        else if (kind === "domain") priority += 20;
        if (isConnected) priority += 30;
        if (isAncestor) priority += 50;
        if (isSelected) priority += 80;
        if (isHovered) priority += 100;

        return {
          node,
          state,
          depth,
          isSelected,
          isHovered,
          isAncestor,
          isConnected,
          priority,
        };
      })
      .sort((a, b) => b.priority - a.priority);

    const leafZoomAlpha = Math.max(0, Math.min(1, (scale - 0.5) / 0.35));

    for (const item of labelCandidates) {
      const { node, state, depth, isSelected, isHovered, isAncestor, isConnected } = item;
      const isDimmed = Boolean(spotlightNode && !isConnected);
      const isImportant = isHovered || isSelected || isAncestor || depth <= 1;

      if (!isImportant && leafZoomAlpha <= 0.04) continue;

      const sx = state.x * scale + tx;
      const sy = state.y * scale + ty;
      if (sx < -90 || sx > curSize.width + 90 || sy < -40 || sy > curSize.height + 40) {
        continue;
      }

      const maxLen = isHovered || isSelected ? 22 : depth <= 1 ? 14 : 12;
      const label = node.title.length > maxLen ? `${node.title.slice(0, maxLen - 1)}…` : node.title;
      const fontSize = isHovered || isSelected || depth === 0 ? 11.5 : 10.5;
      const fontWeight = isHovered || isSelected || depth === 0 ? "500" : "400";
      ctx.font = `${fontWeight} ${fontSize}px -apple-system, BlinkMacSystemFont, sans-serif`;

      const textW = ctx.measureText(label).width;
      const labelTop = sy + state.radius * scale + (isHovered || isSelected ? 8 : 6);
      const rect: ScreenRect = {
        x: sx - textW / 2 - 5,
        y: labelTop - 1,
        w: textW + 10,
        h: fontSize + 5,
      };

      if (!isHovered && !isSelected) {
        let collides = false;
        for (const placed of placedLabels) {
          if (rectsOverlap(rect, placed)) {
            collides = true;
            break;
          }
        }
        if (collides) continue;
      }

      placedLabels.push(rect);

      const baseAlpha = isDimmed
        ? 0.16
        : isImportant
          ? 0.94
          : 0.4 + 0.54 * leafZoomAlpha;

      ctx.save();
      ctx.globalAlpha = baseAlpha * state.appear;
      ctx.textAlign = "center";
      ctx.textBaseline = "top";

      ctx.lineJoin = "round";
      ctx.lineWidth = 3.2;
      ctx.strokeStyle = palette.labelHalo;
      ctx.strokeText(label, sx, labelTop);

      ctx.fillStyle =
        isSelected || isHovered || isAncestor ? palette.textPrimary : palette.textSecondary;
      ctx.fillText(label, sx, labelTop);
      ctx.restore();
    }
  }, []);

  // 启动或维持 requestAnimationFrame 循环（收敛静止后自动停帧）
  const scheduleLoop = useCallback(() => {
    if (rafIdRef.current !== null) return;
    lastFrameTimeRef.current = performance.now();

    const step = (now: number) => {
      const dtMs = Math.min(34, Math.max(8, now - lastFrameTimeRef.current));
      lastFrameTimeRef.current = now;
      const dtScale = dtMs / 16.67;

      const sim = simRef.current;
      const simMoved = sim.tick(dtScale);

      if (autoFitRef.current && dragRef.current === null) {
        const { width, height } = renderStateRef.current.canvasSize;
        targetTransformRef.current = computeFitFromBounds(sim.getBounds(), width, height);
      }

      const cur = transformRef.current;
      const tgt = targetTransformRef.current;
      const lerp = 1 - Math.pow(0.86, dtScale);
      cur.x += (tgt.x - cur.x) * lerp;
      cur.y += (tgt.y - cur.y) * lerp;
      cur.scale += (tgt.scale - cur.scale) * lerp;

      const cameraMoving =
        Math.abs(tgt.x - cur.x) > 0.25 ||
        Math.abs(tgt.y - cur.y) > 0.25 ||
        Math.abs(tgt.scale - cur.scale) > 0.0008;

      if (!cameraMoving) {
        cur.x = tgt.x;
        cur.y = tgt.y;
        cur.scale = tgt.scale;
      }

      drawFrame();

      if (simMoved || sim.isActive() || cameraMoving) {
        rafIdRef.current = requestAnimationFrame(step);
      } else {
        rafIdRef.current = null;
      }
    };

    rafIdRef.current = requestAnimationFrame(step);
  }, [drawFrame]);

  useEffect(() => {
    return () => {
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
    };
  }, []);

  const visibleKey = useMemo(
    () => Array.from(visibleNodeSet).sort().join("|"),
    [visibleNodeSet]
  );

  // 图拓扑或模式变化时同步物理引擎
  useEffect(() => {
    const modeChanged = prevModeRef.current !== mode;
    const projectChanged = prevNodesKeyRef.current !== nodesKey;
    prevModeRef.current = mode;
    prevNodesKeyRef.current = nodesKey;

    const resetPositions = modeChanged || projectChanged || simRef.current.nodes.size === 0;
    const l1Count = nodes.filter(
      (n) => visibleNodeSet.has(n.relative_path) && (hierarchy.depthByPath.get(n.relative_path) ?? 0) === 1
    ).length;

    const simNodes: SimNodeInput[] = [];
    for (const node of nodes) {
      if (!visibleNodeSet.has(node.relative_path)) continue;
      const kind = hierarchy.kindByPath.get(node.relative_path) ?? "other";
      const depth = hierarchy.depthByPath.get(node.relative_path) ?? 0;
      const deg = degreeMap.get(node.relative_path) ?? 0;
      const descendants = hierarchy.descendantCountByPath.get(node.relative_path) ?? 0;

      // Obsidian 风格按连接度与下级规模自然微调圆点大小
      const sizeBoost = Math.min(2.6, Math.sqrt(deg + descendants * 0.15) * 0.65);
      const radius = kindBaseRadius(kind) + sizeBoost;
      const weight = kind === "overview" ? 3.2 : kind === "domain" ? 1.7 : 1 + Math.min(1.1, deg * 0.12);

      simNodes.push({
        id: node.relative_path,
        radius,
        depth: mode === "hierarchy" ? depth : kind === "overview" ? 0 : 1,
        parentId: mode === "hierarchy" ? hierarchy.parentByPath.get(node.relative_path) ?? null : null,
        weight,
        labelRadiusX: estimateLabelHalfWidth(node.title),
      });
    }

    const simEdges: SimEdgeInput[] = [];
    for (const edge of edges) {
      if (!visibleNodeSet.has(edge.from) || !visibleNodeSet.has(edge.to)) continue;
      const dTo = hierarchy.depthByPath.get(edge.to) ?? 1;
      // 确定性微幅弹性长度变化（±16%），让纯树形也能呈现出自然星团纵深而非机械正圆
      const organicJitter = 0.84 + hashUnit(edge.id) * 0.32;
      let restLength = 112;
      let strength = 0.05;

      if (edge.isCrossHint) {
        restLength = 135;
        strength = 0.012;
      } else if (mode === "handoffs") {
        restLength = 158 * organicJitter;
        strength = 0.04;
      } else if (mode === "refs") {
        restLength = 122 * organicJitter;
        strength = 0.044;
      } else {
        const baseL1 = Math.max(120, Math.min(185, 96 + l1Count * 4.8));
        restLength = (dTo <= 1 ? baseL1 : dTo === 2 ? 82 : 64) * organicJitter;
        strength = dTo <= 1 ? 0.052 : 0.064;
      }

      simEdges.push({
        from: edge.from,
        to: edge.to,
        restLength,
        strength,
      });
    }

    if (resetPositions) {
      autoFitRef.current = true;
      transformRef.current = { x: canvasSize.width / 2, y: canvasSize.height / 2, scale: 1.06 };
      targetTransformRef.current = { x: canvasSize.width / 2, y: canvasSize.height / 2, scale: 1 };
    }

    simRef.current.syncGraph(simNodes, simEdges, { resetPositions });
    scheduleLoop();
  }, [
    nodes,
    nodesKey,
    edges,
    visibleKey,
    visibleNodeSet,
    hierarchy,
    mode,
    degreeMap,
    expandedBranchSet,
    canvasSize.width,
    canvasSize.height,
    scheduleLoop,
  ]);

  useEffect(() => {
    if (autoFitRef.current) {
      targetTransformRef.current = computeFitFromBounds(
        simRef.current.getBounds(),
        canvasSize.width,
        canvasSize.height
      );
      scheduleLoop();
    } else {
      drawFrame();
    }
  }, [
    selectedPath,
    hoveredPath,
    selectedHandoffIdx,
    resolvedTheme,
    canvasSize.width,
    canvasSize.height,
    drawFrame,
    scheduleLoop,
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
    const sim = simRef.current;
    for (let i = nodes.length - 1; i >= 0; i -= 1) {
      const node = nodes[i];
      if (!visibleNodeSet.has(node.relative_path)) continue;
      const state = sim.nodes.get(node.relative_path);
      if (!state) continue;
      const hitR = state.radius + 9 / Math.max(0.65, transformRef.current.scale);
      if (Math.hypot(wx - state.x, wy - state.y) <= hitR) return node;
    }
    return null;
  };

  const hitTestHandoffEdge = (wx: number, wy: number): number | null => {
    if (mode !== "handoffs") return null;
    const sim = simRef.current;
    for (let i = 0; i < edges.length; i += 1) {
      const e = edges[i];
      const s1 = sim.nodes.get(e.from);
      const s2 = sim.nodes.get(e.to);
      if (!s1 || !s2) continue;
      const ctrl = quadraticControlPoint(s1, s2, e.curveSign);
      if (pointToQuadraticDist(wx, wy, s1, ctrl, s2) <= 9) {
        return i;
      }
    }
    return null;
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const world = toWorld(e.clientX, e.clientY);
    const hit = hitTestNode(world.x, world.y);
    if (hit) {
      dragRef.current = {
        kind: "node",
        path: hit.relative_path,
        startX: e.clientX,
        startY: e.clientY,
        moved: false,
      };
    } else {
      autoFitRef.current = false;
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
        if (Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) > 3) {
          drag.moved = true;
        }
        if (drag.moved) {
          autoFitRef.current = false;
          const world = toWorld(e.clientX, e.clientY);
          simRef.current.pinNode(drag.path, world.x, world.y);
          scheduleLoop();
        }
        return;
      }
      const dx = e.clientX - drag.startX;
      const dy = e.clientY - drag.startY;
      if (Math.hypot(dx, dy) > 3) drag.moved = true;
      transformRef.current.x = drag.origX + dx;
      transformRef.current.y = drag.origY + dy;
      targetTransformRef.current = { ...transformRef.current };
      drawFrame();
      return;
    }

    const world = toWorld(e.clientX, e.clientY);
    const hit = hitTestNode(world.x, world.y);
    const nextHover = hit?.relative_path ?? null;
    if (nextHover !== hoveredPath) {
      setHoveredPath(nextHover);
    }
  };

  const handleMouseUp = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (drag?.kind === "node") {
      simRef.current.releasePin();
      scheduleLoop();
    }
    if (!drag || drag.moved) return;

    const world = toWorld(e.clientX, e.clientY);
    const hit = hitTestNode(world.x, world.y);
    if (hit) {
      setSelectedHandoffIdx(null);
      if (mode === "hierarchy") {
        const hasChildren = (hierarchy.childrenByPath.get(hit.relative_path)?.length ?? 0) > 0;
        const isRoot = hierarchy.roots.includes(hit.relative_path);
        if (hasChildren && !isRoot && hit.relative_path === selectedPath) {
          const scopedKey = `${collapseScope}::${hit.relative_path}`;
          setManualCollapsed((prev) => {
            const next = new Set(prev);
            if (next.has(scopedKey)) next.delete(scopedKey);
            else next.add(scopedKey);
            return next;
          });
        }
      }
      onSelectNode(hit.relative_path);
      return;
    }
    const edgeIdx = hitTestHandoffEdge(world.x, world.y);
    setSelectedHandoffIdx(edgeIdx);
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    autoFitRef.current = false;
    const factor = e.deltaY < 0 ? 1.1 : 0.9;
    const prev = targetTransformRef.current;
    const nextScale = Math.max(0.22, Math.min(2.8, prev.scale * factor));
    const rect = canvasRef.current?.getBoundingClientRect();
    if (rect) {
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      prev.x = mx - ((mx - prev.x) / prev.scale) * nextScale;
      prev.y = my - ((my - prev.y) / prev.scale) * nextScale;
    }
    prev.scale = nextScale;
    scheduleLoop();
  };

  const zoomBy = (factor: number) => {
    autoFitRef.current = false;
    const prev = targetTransformRef.current;
    const cx = canvasSize.width / 2;
    const cy = canvasSize.height / 2;
    const nextScale = Math.max(0.22, Math.min(2.8, prev.scale * factor));
    prev.x = cx - ((cx - prev.x) / prev.scale) * nextScale;
    prev.y = cy - ((cy - prev.y) / prev.scale) * nextScale;
    prev.scale = nextScale;
    scheduleLoop();
  };

  const resetView = () => {
    autoFitRef.current = true;
    simRef.current.reheat(0.45);
    targetTransformRef.current = computeFitFromBounds(
      simRef.current.getBounds(),
      canvasSize.width,
      canvasSize.height
    );
    setSelectedHandoffIdx(null);
    scheduleLoop();
  };

  const activeHandoff =
    mode === "handoffs" && selectedHandoffIdx !== null
      ? edges[selectedHandoffIdx]?.handoff ?? null
      : null;

  const hoveredNode = hoveredPath ? hierarchy.nodeByPath.get(hoveredPath) ?? null : null;
  const hoveredDescendants = hoveredPath
    ? hierarchy.descendantCountByPath.get(hoveredPath) ?? 0
    : 0;
  const hoveredIsCollapsed =
    Boolean(hoveredPath) &&
    mode === "hierarchy" &&
    (hierarchy.childrenByPath.get(hoveredPath!)?.length ?? 0) > 0 &&
    !expandedBranchSet.has(hoveredPath!);

  const hasSubLevels = hierarchy.maxDepth >= 2;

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
                if (item.id === "refs" && nodes.length > 40) {
                  setFocusOnly(true);
                }
              }}
              className={cn(
                "rounded-md px-2.5 py-1 text-[12px] font-medium transition-all outline-none",
                mode === item.id
                  ? "bg-surface text-accent shadow-sm"
                  : "text-muted hover:text-secondary"
              )}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1">
          {mode === "hierarchy" && hasSubLevels && !focusOnly && (
            <button
              type="button"
              onClick={() => setExpandAllOverride({ nodesKey, value: !expandAll })}
              title={t("knowledge.mapExpandToggle")}
              className={cn(
                "inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors outline-none",
                expandAll
                  ? "border-accent-border bg-accent-bg text-accent-light"
                  : "border-border-subtle bg-background text-muted hover:text-primary"
              )}
            >
              <GitFork className="h-3 w-3" />
              {expandAll ? t("knowledge.mapAllLevels") : t("knowledge.mapActiveBranch")}
            </button>
          )}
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
            onDoubleClick={(e) => {
              const world = toWorld(e.clientX, e.clientY);
              if (!hitTestNode(world.x, world.y)) {
                resetView();
              }
            }}
            onMouseLeave={() => {
              if (dragRef.current?.kind === "node") {
                simRef.current.releasePin();
                scheduleLoop();
              }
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

        {/* Active Hierarchy Breadcrumb */}
        {mode === "hierarchy" && activeAncestors.length > 0 && (
          <div className="pointer-events-none absolute top-2.5 left-3 right-3 flex items-center gap-1 overflow-x-auto scrollbar-hide">
            <div className="pointer-events-auto inline-flex max-w-full items-center gap-1 rounded-lg border border-border-subtle bg-surface/90 px-2 py-1 text-[11px] backdrop-blur-sm">
              {activeAncestors.map((path, idx) => {
                const node = hierarchy.nodeByPath.get(path);
                if (!node) return null;
                const isLast = idx === activeAncestors.length - 1;
                return (
                  <span key={path} className="inline-flex items-center gap-1 whitespace-nowrap">
                    {idx > 0 && <ChevronRight className="h-3 w-3 shrink-0 text-faint" />}
                    <button
                      type="button"
                      onClick={() => onSelectNode(path)}
                      className={cn(
                        "max-w-[140px] truncate rounded-md px-1 py-0.5 transition-colors outline-none",
                        isLast
                          ? "font-medium text-primary"
                          : "text-muted hover:bg-surface-hover hover:text-primary"
                      )}
                      title={path}
                    >
                      {node.title}
                    </button>
                  </span>
                );
              })}
            </div>
          </div>
        )}

        {/* Hover Status Pill (only visible on hover, keeps canvas uncluttered) */}
        {hoveredNode && (
          <div className="pointer-events-none absolute bottom-2.5 right-3 flex items-center gap-1.5 rounded-lg border border-border-subtle bg-surface/90 px-2.5 py-1 text-[11px] text-secondary backdrop-blur-sm">
            <span className="max-w-[160px] truncate font-medium text-primary">
              {hoveredNode.title}
            </span>
            {hoveredDescendants > 0 && (
              <span className="text-muted">
                · {hoveredIsCollapsed ? `+${hoveredDescendants}` : `${hoveredDescendants}`}
              </span>
            )}
          </div>
        )}

        {/* Legend pill */}
        <div className="pointer-events-none absolute bottom-2.5 left-3 flex flex-wrap items-center gap-2.5 rounded-lg border border-border-subtle bg-surface/90 px-2.5 py-1 text-[11px] text-muted backdrop-blur-sm">
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-accent" />
            {t("knowledge.kindOverview")}
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-brand-teal" />
            {t("knowledge.kindDomain")}
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-brand-spring" />
            {t("knowledge.kindReference")}
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-brand-purple" />
            {t("knowledge.kindModule")}
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-brand-orange" />
            {t("knowledge.kindBusiness")}
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-danger" />
            {t("knowledge.kindConstraint")}
          </span>
        </div>
      </div>

      {/* Handoff Edge Evidence Drawer */}
      {mode === "handoffs" && (
        <div className="border-t border-border-subtle bg-bg-secondary px-3 py-2.5">
          {effectiveHandoffs.length === 0 ? (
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
                  className="inline-flex items-center gap-1 rounded-lg border border-accent-border bg-accent-bg px-2.5 py-1 text-[12px] font-medium text-accent transition-colors hover:border-accent-cta hover:bg-accent-cta hover:text-white"
                >
                  <FileText className="h-3.5 w-3.5" />
                  {t("knowledge.openEvidence")}
                </button>
              )}
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-muted">{t("knowledge.handoffPickHint")}</span>
              {effectiveHandoffs.slice(0, 4).map((h, i) => (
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
