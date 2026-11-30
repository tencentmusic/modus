import { useEffect, useMemo, useRef, useState } from "react";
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
  type KnowledgeHierarchy,
  type KnowledgeKind,
} from "./knowledgeHierarchy";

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

interface LayoutResult {
  positions: Map<string, Point>;
  ringRadii: Map<number, number>;
  center: Point;
}

function kindRadius(kind: KnowledgeKind): number {
  switch (kind) {
    case "overview":
      return 10;
    case "domain":
      return 8;
    case "cross_domain":
    case "constraint":
      return 6.5;
    case "guide":
      return 6;
    case "reference":
    case "module":
    case "business":
      return 5.5;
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
    surface: token("--color-surface", isDark ? "#18181B" : "#FFFFFF"),
    accent: token("--color-accent", isDark ? "#10B981" : "#059669"),
    textPrimary: token("--color-text-primary", isDark ? "#F4F4F5" : "#18181B"),
    textMuted: token("--color-text-muted", isDark ? "#A1A1AA" : "#71717A"),
    ringGuide: isDark ? "rgba(161, 161, 170, 0.14)" : "rgba(113, 113, 122, 0.16)",
    edgeBase: isDark ? "rgba(161, 161, 170, 0.28)" : "rgba(113, 113, 122, 0.28)",
    edgeDim: isDark ? "rgba(161, 161, 170, 0.08)" : "rgba(113, 113, 122, 0.08)",
    domainColor: isDark ? "#38BDF8" : "#0284C7",
    referenceColor: isDark ? "#60A5FA" : "#2563EB",
    moduleColor: isDark ? "#A78BFA" : "#7C3AED",
    businessColor: isDark ? "#FBBF24" : "#D97706",
    constraintColor: isDark ? "#FB7185" : "#E11D48",
    crossDomainColor: isDark ? "#C084FC" : "#9333EA",
    guideColor: isDark ? "#F59E0B" : "#B45309",
    otherColor: isDark ? "#A1A1AA" : "#71717A",
    nodeStroke: isDark ? "#18181B" : "#FFFFFF",
    badgeBg: isDark ? "#27272A" : "#F4F4F5",
    badgeBorder: isDark ? "rgba(161, 161, 170, 0.35)" : "rgba(113, 113, 122, 0.32)",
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

/**
 * 按真实父子层级计算同心径向树布局：
 * - 第 0 层（总览）居中，第 1 层（业务域 / 约束 / 跨领域）分布在内环，第 2/3/... 层沿父节点扇区逐层向外展开；
 * - 根据每层可见节点数动态扩展环半径，避免节点重叠成实心圆环。
 */
function computeRadialTreeLayout(
  hierarchy: KnowledgeHierarchy,
  visibleSet: Set<string>,
  width: number,
  height: number,
  mode: StarMapMode
): LayoutResult {
  const cx = width / 2;
  const cy = height / 2;
  const positions = new Map<string, Point>();
  const ringRadii = new Map<number, number>();
  const minDim = Math.min(width, height);

  if (visibleSet.size === 0) {
    return { positions, ringRadii, center: { x: cx, y: cy } };
  }

  // 域间协作模式：将参与协作的领域节点均匀排布在单环上，便于看清方向箭头
  if (mode === "handoffs") {
    const list = Array.from(visibleSet).sort();
    const r = Math.max(115, Math.min(190, minDim * 0.34));
    ringRadii.set(1, r);
    list.forEach((path, idx) => {
      if (list.length === 1) {
        positions.set(path, { x: cx, y: cy });
      } else {
        const angle = (idx / list.length) * Math.PI * 2 - Math.PI / 2;
        positions.set(path, {
          x: cx + Math.cos(angle) * r,
          y: cy + Math.sin(angle) * r,
        });
      }
    });
    return { positions, ringRadii, center: { x: cx, y: cy } };
  }

  const visibleRoots = hierarchy.roots.filter((r) => visibleSet.has(r));
  // 若筛选后根节点不可见（例如 refs 仅聚焦模式），则取所有无可见父节点的项作为临时根
  const effectiveRoots =
    visibleRoots.length > 0
      ? visibleRoots
      : Array.from(visibleSet).filter((p) => {
          const parent = hierarchy.parentByPath.get(p);
          return !parent || !visibleSet.has(parent);
        });

  const visibleChildren = (path: string): string[] =>
    (hierarchy.childrenByPath.get(path) ?? []).filter((c) => visibleSet.has(c));

  // 统计每个可见深度的节点数量，以便按弧长动态计算每环半径
  const countByDepth = new Map<number, number>();
  const localDepth = new Map<string, number>();
  const queue: Array<{ path: string; depth: number }> = effectiveRoots.map((path) => ({
    path,
    depth: 0,
  }));
  const visited = new Set<string>();
  while (queue.length > 0) {
    const current = queue.shift()!;
    if (visited.has(current.path)) continue;
    visited.add(current.path);
    localDepth.set(current.path, current.depth);
    countByDepth.set(current.depth, (countByDepth.get(current.depth) ?? 0) + 1);
    for (const child of visibleChildren(current.path)) {
      queue.push({ path: child, depth: current.depth + 1 });
    }
  }

  // 计算每层的理想环半径
  const maxLocalDepth = Math.max(0, ...Array.from(countByDepth.keys()));
  const baseStep = Math.max(92, Math.min(126, minDim * 0.25));
  let prevRadius = effectiveRoots.length > 1 ? 38 : 0;
  if (effectiveRoots.length > 1) {
    ringRadii.set(0, prevRadius);
  }
  for (let d = 1; d <= maxLocalDepth; d += 1) {
    const count = countByDepth.get(d) ?? 1;
    const minSpacing = d === 1 ? 66 : d === 2 ? 46 : 38;
    const minByArc = (count * minSpacing) / (Math.PI * 2);
    const radius = Math.max(prevRadius + baseStep, minByArc);
    ringRadii.set(d, radius);
    prevRadius = radius;
  }

  // 计算可见子树权重，避免单个超大分支把折叠的兄弟节点挤成一团
  const weightCache = new Map<string, number>();
  const getWeight = (path: string): number => {
    const cached = weightCache.get(path);
    if (cached !== undefined) return cached;
    const children = visibleChildren(path);
    if (children.length === 0) {
      weightCache.set(path, 1);
      return 1;
    }
    const rawSum = children.reduce((sum, c) => sum + getWeight(c), 0);
    // 温和压缩大子树权重，让 L1 环分布仍保持均衡
    const weight = Math.max(1.2, Math.min(rawSum, 1 + Math.pow(rawSum, 0.78)));
    weightCache.set(path, weight);
    return weight;
  };

  const placeSubtree = (path: string, startAngle: number, endAngle: number, depth: number) => {
    const midAngle = (startAngle + endAngle) / 2;
    if (depth === 0 && effectiveRoots.length === 1) {
      positions.set(path, { x: cx, y: cy });
    } else {
      const r = ringRadii.get(depth) ?? depth * baseStep;
      positions.set(path, {
        x: cx + Math.cos(midAngle) * r,
        y: cy + Math.sin(midAngle) * r,
      });
    }

    const children = visibleChildren(path);
    if (children.length === 0) return;

    const totalWeight = children.reduce((sum, c) => sum + getWeight(c), 0);
    // 当 L1 只有一个分支被展开而其他分支折叠时，给展开分支适当放宽外环扇区，避免 L2 子节点太挤
    let span = endAngle - startAngle;
    if (depth === 1 && children.length >= 4) {
      const desiredArc = children.length * 42;
      const nextR = ringRadii.get(depth + 1) ?? (depth + 1) * baseStep;
      const desiredSpan = Math.min(Math.PI * 1.15, desiredArc / Math.max(nextR, 1));
      if (desiredSpan > span) {
        span = desiredSpan;
      }
    }
    let cursor = midAngle - span / 2;
    for (const child of children) {
      const share = (getWeight(child) / Math.max(totalWeight, 1)) * span;
      placeSubtree(child, cursor, cursor + share, depth + 1);
      cursor += share;
    }
  };

  if (effectiveRoots.length === 1) {
    placeSubtree(effectiveRoots[0], -Math.PI / 2, Math.PI * 1.5, 0);
  } else {
    const totalWeight = effectiveRoots.reduce((sum, r) => sum + getWeight(r), 0);
    let cursor = -Math.PI / 2;
    for (const root of effectiveRoots) {
      const share = (getWeight(root) / Math.max(totalWeight, 1)) * Math.PI * 2;
      placeSubtree(root, cursor, cursor + share, 0);
      cursor += share;
    }
  }

  return { positions, ringRadii, center: { x: cx, y: cy } };
}

function computeFitTransform(
  positions: Map<string, Point>,
  width: number,
  height: number
): { x: number; y: number; scale: number } {
  if (positions.size === 0 || width <= 0 || height <= 0) {
    return { x: 0, y: 0, scale: 1 };
  }
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of positions.values()) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  const pad = 64;
  const spanX = Math.max(maxX - minX + pad * 2, 120);
  const spanY = Math.max(maxY - minY + pad * 2, 120);
  const scale = Math.max(0.28, Math.min(1.15, Math.min(width / spanX, height / spanY)));
  const midX = (minX + maxX) / 2;
  const midY = (minY + maxY) / 2;
  return {
    x: width / 2 - midX * scale,
    y: height / 2 - midY * scale,
    scale,
  };
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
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
  const [expandAllOverride, setExpandAllOverride] = useState<{
    nodesKey: string;
    value: boolean;
  } | null>(null);
  const [manualCollapsed, setManualCollapsed] = useState<Set<string>>(new Set());
  const [canvasSize, setCanvasSize] = useState({ width: 560, height: 420 });
  const [hoveredPath, setHoveredPath] = useState<string | null>(null);
  const [selectedHandoffIdx, setSelectedHandoffIdx] = useState<number | null>(null);

  const transformRef = useRef({ x: 0, y: 0, scale: 1 });
  const positionsRef = useRef<Map<string, Point>>(new Map());
  const ringRadiiRef = useRef<Map<number, number>>(new Map());
  const centerRef = useRef<Point>({ x: 280, y: 210 });
  const dragRef = useRef<
    | { kind: "pan"; startX: number; startY: number; origX: number; origY: number; moved: boolean }
    | { kind: "node"; path: string; moved: boolean }
    | null
  >(null);
  const [renderTick, setRenderTick] = useState(0);

  const hierarchy = useMemo(() => buildKnowledgeHierarchy(nodes), [nodes]);

  // 小型知识库默认展开全部层级；大型知识库默认按层级渐进展开，避免 200+ 节点重叠
  const nodesKey = useMemo(() => nodes.map((n) => n.relative_path).join("|"), [nodes]);
  const expandAll =
    expandAllOverride?.nodesKey === nodesKey ? expandAllOverride.value : nodes.length <= 24;
  const collapseScope = `${nodesKey}::${selectedPath ?? ""}`;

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
    // 根节点始终展开，确保 L1 业务域与规范直接可见
    for (const r of hierarchy.roots) {
      set.add(r);
    }
    // 自动展开选中节点所在祖先链及自身，点击任意文档即可在图中展开对应层级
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
          out.push({
            id: `ref:${node.relative_path}->${target}`,
            from: node.relative_path,
            to: target,
          });
        }
      }
      return out;
    }

    // hierarchy 模式：严格按真实文档父子层级连线，不再将所有子文档直接连到总览
    for (const node of nodes) {
      const parent = hierarchy.parentByPath.get(node.relative_path);
      if (parent) {
        out.push({
          id: `tree:${parent}->${node.relative_path}`,
          from: parent,
          to: node.relative_path,
        });
      }
    }
    return out;
  }, [mode, nodes, handoffs, hierarchy]);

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

    // hierarchy 模式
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

  const visibleKey = useMemo(
    () => Array.from(visibleNodeSet).sort().join("|"),
    [visibleNodeSet]
  );

  // 可见层级集合或画布尺寸变化时重算同心径向树布局并自动居中适配缩放
  useEffect(() => {
    const layout = computeRadialTreeLayout(
      hierarchy,
      visibleNodeSet,
      canvasSize.width,
      canvasSize.height,
      mode
    );
    positionsRef.current = layout.positions;
    ringRadiiRef.current = layout.ringRadii;
    centerRef.current = layout.center;
    transformRef.current = computeFitTransform(
      layout.positions,
      canvasSize.width,
      canvasSize.height
    );
  }, [hierarchy, visibleKey, visibleNodeSet, canvasSize.width, canvasSize.height, mode]);

  // Draw crisp 2D hierarchical dot-and-line star-map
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

    // 1. 同心层级引导环（让层级深度在视觉上一目了然）
    if (mode === "hierarchy" && ringRadiiRef.current.size > 0) {
      const center = centerRef.current;
      ctx.save();
      ctx.setLineDash([4, 5]);
      ctx.lineWidth = 1 / Math.max(scale, 0.5);
      ctx.strokeStyle = palette.ringGuide;
      ctx.fillStyle = palette.textMuted;
      ctx.font = `500 ${Math.max(9, Math.round(10 / Math.max(scale, 0.65)))}px -apple-system, BlinkMacSystemFont, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "bottom";

      for (const [depth, r] of ringRadiiRef.current.entries()) {
        if (depth === 0 || r <= 0) continue;
        ctx.beginPath();
        ctx.arc(center.x, center.y, r, 0, Math.PI * 2);
        ctx.stroke();
        ctx.globalAlpha = 0.55;
        ctx.fillText(`L${depth}`, center.x, center.y - r - 4);
        ctx.globalAlpha = 1;
      }
      ctx.restore();
    }

    const activeFocus = hoveredPath || selectedPath;
    const connectedSet = new Set<string>();
    if (activeFocus) {
      connectedSet.add(activeFocus);
      for (const p of hierarchy.getAncestorChain(activeFocus)) {
        connectedSet.add(p);
      }
      for (const edge of edges) {
        if (edge.from === activeFocus) connectedSet.add(edge.to);
        if (edge.to === activeFocus) connectedSet.add(edge.from);
      }
    }

    // 2. 绘制连线
    edges.forEach((edge, idx) => {
      if (!visibleNodeSet.has(edge.from) || !visibleNodeSet.has(edge.to)) return;
      const p1 = positionsRef.current.get(edge.from);
      const p2 = positionsRef.current.get(edge.to);
      if (!p1 || !p2) return;

      const isHandoffSelected = mode === "handoffs" && selectedHandoffIdx === idx;
      const isOnActivePath =
        mode === "hierarchy" &&
        activeAncestorSet.has(edge.from) &&
        activeAncestorSet.has(edge.to);
      const isHighlighted =
        isHandoffSelected ||
        isOnActivePath ||
        (activeFocus ? edge.from === activeFocus || edge.to === activeFocus : false);

      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.lineWidth = isHandoffSelected || isOnActivePath ? 2 : isHighlighted ? 1.5 : 1;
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
        ctx.lineTo(
          ax - head * Math.cos(angle - Math.PI / 6),
          ay - head * Math.sin(angle - Math.PI / 6)
        );
        ctx.lineTo(
          ax - head * Math.cos(angle + Math.PI / 6),
          ay - head * Math.sin(angle + Math.PI / 6)
        );
        ctx.closePath();
        ctx.fillStyle = isHighlighted ? palette.accent : palette.textMuted;
        ctx.fill();
      }
    });

    const denseGraph = visibleNodeSet.size > 48 && scale < 0.8;

    // 3. 绘制节点 + 折叠子节点数量角标 + 智能标签
    for (const node of nodes) {
      if (!visibleNodeSet.has(node.relative_path)) continue;
      const pos = positionsRef.current.get(node.relative_path);
      if (!pos) continue;

      const kind = hierarchy.kindByPath.get(node.relative_path) ?? "other";
      const depth = hierarchy.depthByPath.get(node.relative_path) ?? 0;
      const isSelected = node.relative_path === selectedPath;
      const isHovered = node.relative_path === hoveredPath;
      const isAncestor = activeAncestorSet.has(node.relative_path);
      const isDimmed = Boolean(activeFocus && !connectedSet.has(node.relative_path));
      const r = kindRadius(kind) + (isSelected || isHovered ? 2 : 0);
      const fill = colorForKind(kind, palette);

      const totalChildren = hierarchy.childrenByPath.get(node.relative_path)?.length ?? 0;
      const descendantCount = hierarchy.descendantCountByPath.get(node.relative_path) ?? 0;
      const isCollapsedBranch =
        mode === "hierarchy" &&
        totalChildren > 0 &&
        !expandedBranchSet.has(node.relative_path);

      ctx.save();
      ctx.globalAlpha = isDimmed ? 0.25 : 1;

      // 选中外环或折叠分支虚线外环
      if (isSelected) {
        ctx.beginPath();
        ctx.arc(pos.x, pos.y, r + 4, 0, Math.PI * 2);
        ctx.strokeStyle = palette.accent;
        ctx.lineWidth = 1.6;
        ctx.stroke();
      } else if (isCollapsedBranch) {
        ctx.beginPath();
        ctx.arc(pos.x, pos.y, r + 3, 0, Math.PI * 2);
        ctx.strokeStyle = fill;
        ctx.globalAlpha = isDimmed ? 0.18 : 0.45;
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.globalAlpha = isDimmed ? 0.25 : 1;
      }

      ctx.beginPath();
      ctx.arc(pos.x, pos.y, r, 0, Math.PI * 2);
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = palette.nodeStroke;
      ctx.stroke();

      // 折叠分支的子文档数角标（如 +16），提示可点击展开下级
      if (isCollapsedBranch && descendantCount > 0) {
        const badgeText = `+${descendantCount}`;
        ctx.font = "600 9px -apple-system, BlinkMacSystemFont, sans-serif";
        const tw = ctx.measureText(badgeText).width;
        const bw = tw + 8;
        const bh = 14;
        const bx = pos.x + r + 2;
        const by = pos.y - r - 6;

        drawRoundedRect(ctx, bx, by, bw, bh, 7);
        ctx.fillStyle = palette.badgeBg;
        ctx.fill();
        ctx.lineWidth = 1;
        ctx.strokeStyle = palette.badgeBorder;
        ctx.stroke();

        ctx.fillStyle = palette.textPrimary;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(badgeText, bx + bw / 2, by + bh / 2 + 0.5);
      }

      // 智能标签显示：始终展示 L0/L1、选中/悬停节点、祖先链及邻接节点；大密度全图缩小时隐藏外层叶子标签防重叠
      const shouldShowLabel =
        !denseGraph ||
        depth <= 1 ||
        isSelected ||
        isHovered ||
        isAncestor ||
        connectedSet.has(node.relative_path);

      if (shouldShowLabel) {
        const maxLen = depth <= 1 ? 16 : 14;
        const label =
          node.title.length > maxLen ? `${node.title.slice(0, maxLen - 1)}…` : node.title;
        ctx.font = `${isSelected || isHovered || depth === 0 ? "600" : "400"} 11px -apple-system, BlinkMacSystemFont, sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "top";
        ctx.fillStyle =
          isSelected || isHovered || isAncestor ? palette.textPrimary : palette.textMuted;
        ctx.fillText(label, pos.x, pos.y + r + 5);
      }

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
    hierarchy,
    activeAncestorSet,
    expandedBranchSet,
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
      const kind = hierarchy.kindByPath.get(node.relative_path) ?? "other";
      const r = kindRadius(kind) + 7;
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
      if (mode === "hierarchy") {
        const hasChildren = (hierarchy.childrenByPath.get(hit.relative_path)?.length ?? 0) > 0;
        const isRoot = hierarchy.roots.includes(hit.relative_path);
        if (hasChildren && !isRoot && hit.relative_path === selectedPath) {
          // 再次点击已选中的父节点时，支持快速收起/展开它的下级分支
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
    const factor = e.deltaY < 0 ? 1.1 : 0.9;
    const prev = transformRef.current;
    const nextScale = Math.max(0.22, Math.min(2.8, prev.scale * factor));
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
    const nextScale = Math.max(0.22, Math.min(2.8, prev.scale * factor));
    prev.x = cx - ((cx - prev.x) / prev.scale) * nextScale;
    prev.y = cy - ((cy - prev.y) / prev.scale) * nextScale;
    prev.scale = nextScale;
    setRenderTick((v) => v + 1);
  };

  const resetView = () => {
    const layout = computeRadialTreeLayout(
      hierarchy,
      visibleNodeSet,
      canvasSize.width,
      canvasSize.height,
      mode
    );
    positionsRef.current = layout.positions;
    ringRadiiRef.current = layout.ringRadii;
    centerRef.current = layout.center;
    transformRef.current = computeFitTransform(
      layout.positions,
      canvasSize.width,
      canvasSize.height
    );
    setSelectedHandoffIdx(null);
    setRenderTick((v) => v + 1);
  };

  const activeHandoff =
    mode === "handoffs" && selectedHandoffIdx !== null
      ? edges[selectedHandoffIdx]?.handoff ?? null
      : null;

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

        {/* Active Hierarchy Breadcrumb */}
        {mode === "hierarchy" && activeAncestors.length > 0 && (
          <div className="absolute top-2.5 left-3 right-3 flex items-center gap-1 overflow-x-auto scrollbar-hide">
            <div className="inline-flex max-w-full items-center gap-1 rounded-lg border border-border-subtle bg-surface/90 px-2 py-1 text-[11px] backdrop-blur-sm">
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

        {/* Legend pill */}
        <div className="pointer-events-none absolute bottom-2.5 left-3 flex flex-wrap items-center gap-2.5 rounded-lg border border-border-subtle bg-surface/90 px-2.5 py-1 text-[11px] text-muted backdrop-blur-sm">
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-emerald-500" />
            {t("knowledge.kindOverview")}
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-sky-500" />
            {t("knowledge.kindDomain")}
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-blue-500" />
            {t("knowledge.kindReference")}
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-violet-500" />
            {t("knowledge.kindModule")}
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-amber-500" />
            {t("knowledge.kindBusiness")}
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-rose-500" />
            {t("knowledge.kindConstraint")}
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
