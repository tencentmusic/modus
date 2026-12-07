/**
 * Obsidian 风格力导向物理引擎（纯计算模块，与 React / Canvas 解耦）。
 *
 * 职责：
 * - 为知识星图节点维护位置、速度、质量、层级深度与目标弹簧边；
 * - 初次打开或切换模式时，节点从中心轻柔散开并按斥力 + 弹簧力 + 防重叠碰撞自然落位；
 * - 展开分支时，新出现的子节点从父节点位置向外舒展，推动周边节点平滑让位；
 * - 拖拽单个节点时保持模拟微温，带动邻接节点产生弹性跟随效果；
 * - 能量衰减到阈值后自动进入静止态，避免空转消耗 CPU。
 */

export interface SimNodeInput {
  id: string;
  radius: number;
  depth: number;
  parentId: string | null;
  weight: number;
  /** 节点展开/折叠所携带的角标宽度余量，用于横向防重叠 */
  labelRadiusX: number;
}

export interface SimEdgeInput {
  from: string;
  to: string;
  restLength: number;
  strength: number;
}

export interface SimNodeState {
  id: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  depth: number;
  weight: number;
  labelRadiusX: number;
  /** 伪空间深度因子（0.88 ~ 1.12），用于微弱景深与层级层次感 */
  zDepth: number;
  /** 入场淡入进度（0 -> 1） */
  appear: number;
}

export interface SimBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

export interface ForceSimulationConfig {
  repulsion: number;
  centerGravity: number;
  damping: number;
  collisionPadding: number;
  maxSpeed: number;
}

const DEFAULT_CONFIG: ForceSimulationConfig = {
  repulsion: 5800,
  centerGravity: 0.016,
  /** 临界阻尼（类似 Obsidian d3-force velocityDecay≈0.34），顺滑展开落位不来回弹跳 */
  damping: 0.66,
  collisionPadding: 18,
  maxSpeed: 13,
};

/** 确定性字符串哈希，确保同一批节点每次展开都有自然但稳定的有机分布 */
function hashString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function seededUnit(seed: string, salt: number): number {
  const h = hashString(`${seed}#${salt}`);
  return (h % 10000) / 10000;
}

export class ForceGraphSimulation {
  readonly nodes = new Map<string, SimNodeState>();
  edges: SimEdgeInput[] = [];
  config: ForceSimulationConfig;

  alpha = 0;
  private alphaDecay = 0.032;
  private alphaMin = 0.008;
  private pinnedId: string | null = null;

  constructor(config?: Partial<ForceSimulationConfig>) {
    this.config = { ...DEFAULT_CONFIG, ...config };
  }

  /**
   * 同步最新可见节点与边：
   * - `resetPositions = true`（初次挂载 / 切换模式 / 重置布局）：从中心附近聚拢并赋予轻柔向外初速度，
   *   产生 Obsidian 打开图谱时“节点舒展落位”的动态感；
   * - `resetPositions = false`（展开/折叠分支、聚焦切换）：已有节点保留当前位置，
   *   新节点从其父节点当前位置向外绽放。
   */
  syncGraph(
    nodeInputs: SimNodeInput[],
    edgeInputs: SimEdgeInput[],
    options: { resetPositions?: boolean } = {}
  ): void {
    const { resetPositions = false } = options;
    const prevNodes = resetPositions ? new Map<string, SimNodeState>() : new Map(this.nodes);
    this.nodes.clear();
    this.edges = edgeInputs;

    const goldenAngle = Math.PI * (3 - Math.sqrt(5));
    let addedCount = 0;

    // 按深度排序，保证新出现的子节点能读取到父节点坐标
    const sorted = [...nodeInputs].sort((a, b) => a.depth - b.depth);

    sorted.forEach((input, idx) => {
      const existing = prevNodes.get(input.id);
      const zDepth = Math.max(
        0.86,
        Math.min(1.14, 1.08 - input.depth * 0.065 + (seededUnit(input.id, 17) - 0.5) * 0.06)
      );

      if (existing) {
        this.nodes.set(input.id, {
          ...existing,
          radius: input.radius,
          depth: input.depth,
          weight: input.weight,
          labelRadiusX: input.labelRadiusX,
          zDepth,
        });
        return;
      }

      addedCount += 1;
      const angleBase = idx * goldenAngle + (seededUnit(input.id, 3) - 0.5) * 0.6;
      const parentState = input.parentId
        ? this.nodes.get(input.parentId) ?? prevNodes.get(input.parentId)
        : undefined;

      if (parentState && !resetPositions) {
        // 新展开的子节点从父节点向外侧轻柔舒展（无过冲弹跳）
        const outwardAngle =
          Math.hypot(parentState.x, parentState.y) > 8
            ? Math.atan2(parentState.y, parentState.x) + (seededUnit(input.id, 7) - 0.5) * 1.65
            : angleBase;
        const spawnDist = 20 + seededUnit(input.id, 11) * 16;
        const impulse = 1.0 + seededUnit(input.id, 13) * 0.7;
        this.nodes.set(input.id, {
          id: input.id,
          x: parentState.x + Math.cos(outwardAngle) * spawnDist,
          y: parentState.y + Math.sin(outwardAngle) * spawnDist,
          vx: Math.cos(outwardAngle) * impulse,
          vy: Math.sin(outwardAngle) * impulse,
          radius: input.radius,
          depth: input.depth,
          weight: input.weight,
          labelRadiusX: input.labelRadiusX,
          zDepth,
          appear: 0.12,
        });
      } else {
        // 初次打开或切换模式：在中心紧凑云团内生成，完全由力场平滑推开落位，避免向外冲过头再反弹
        const isRoot = input.depth === 0 && !input.parentId;
        const spread = isRoot
          ? 2
          : (24 + Math.sqrt(idx + 1) * 16) * (0.86 + seededUnit(input.id, 5) * 0.28);
        this.nodes.set(input.id, {
          id: input.id,
          x: Math.cos(angleBase) * spread,
          y: Math.sin(angleBase) * spread,
          vx: 0,
          vy: 0,
          radius: input.radius,
          depth: input.depth,
          weight: input.weight,
          labelRadiusX: input.labelRadiusX,
          zDepth,
          appear: resetPositions ? 0.2 : 0.12,
        });
      }
    });

    if (resetPositions) {
      this.alpha = 0.92;
    } else if (addedCount > 0 || prevNodes.size !== this.nodes.size) {
      this.alpha = Math.max(this.alpha, 0.58);
    }
  }

  /** 重新激发模拟（用于重置视图或手动整理） */
  reheat(targetAlpha = 0.85): void {
    this.alpha = Math.max(this.alpha, targetAlpha);
  }

  /** 拖拽节点时固定其位置，并保持模拟处于活跃微温态以带动相连节点 */
  pinNode(id: string, x: number, y: number): void {
    this.pinnedId = id;
    const node = this.nodes.get(id);
    if (node) {
      node.x = x;
      node.y = y;
      node.vx = 0;
      node.vy = 0;
    }
    this.alpha = Math.max(this.alpha, 0.38);
  }

  releasePin(): void {
    if (this.pinnedId !== null) {
      this.pinnedId = null;
      this.alpha = Math.max(this.alpha, 0.28);
    }
  }

  /** 是否仍需继续动画帧 */
  isActive(): boolean {
    if (this.pinnedId !== null) return true;
    if (this.alpha > this.alphaMin) return true;
    for (const node of this.nodes.values()) {
      if (node.appear < 0.995) return true;
      if (Math.hypot(node.vx, node.vy) > 0.08) return true;
    }
    return false;
  }

  /** 执行单步物理积分（约 16ms 帧步长），返回本步是否产生可见变化 */
  tick(dtScale = 1): boolean {
    const list = Array.from(this.nodes.values());
    const n = list.length;
    if (n === 0) return false;

    const dt = Math.max(0.4, Math.min(1.8, dtScale));
    const activeAlpha = this.pinnedId !== null ? Math.max(this.alpha, 0.24) : this.alpha;
    const { repulsion, centerGravity, damping, collisionPadding, maxSpeed } = this.config;

    // 大图时适度增大斥力，小图保持紧凑优雅
    const densityBoost = 1 + Math.min(0.65, n / 120);
    const effRepulsion = repulsion * densityBoost;

    // 1. 多体斥力 + 各向异性防重叠（横向预留文字标签宽度，避免文字互相踩踏）
    for (let i = 0; i < n; i += 1) {
      const a = list[i];
      for (let j = i + 1; j < n; j += 1) {
        const b = list[j];
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        let distSq = dx * dx + dy * dy;

        if (distSq < 0.25) {
          const jitterAngle = (i * 1.618 + j * 2.399) % (Math.PI * 2);
          dx = Math.cos(jitterAngle) * 0.6;
          dy = Math.sin(jitterAngle) * 0.6;
          distSq = dx * dx + dy * dy;
        }

        const dist = Math.sqrt(distSq);
        const ux = dx / dist;
        const uy = dy / dist;

        // 库仑斥力（截断在 560px 以外节省远处噪声）
        if (dist < 560) {
          const weightFactor = Math.sqrt(a.weight * b.weight);
          const force = (effRepulsion * weightFactor * activeAlpha) / (distSq + 260);
          const fx = ux * force * dt;
          const fy = uy * force * dt;
          a.vx -= fx / a.weight;
          a.vy -= fy / a.weight;
          b.vx += fx / b.weight;
          b.vy += fy / b.weight;
        }

        // 柔和椭圆碰撞分离：水平方向考虑标签宽度，避免节点互相弹开抖动
        const minRx = Math.max(a.radius + b.radius + collisionPadding, (a.labelRadiusX + b.labelRadiusX) * 0.62);
        const minRy = a.radius + b.radius + collisionPadding + 14;
        const nx = dx / minRx;
        const ny = dy / minRy;
        const ellipseDist = Math.hypot(nx, ny);
        if (ellipseDist < 1 && ellipseDist > 1e-4) {
          const overlap = (1 - ellipseDist) * 0.28 * (0.35 + activeAlpha * 0.65);
          const pushX = (nx / ellipseDist) * overlap * minRx * 0.11 * dt;
          const pushY = (ny / ellipseDist) * overlap * minRy * 0.11 * dt;
          a.vx -= pushX;
          a.vy -= pushY;
          b.vx += pushX;
          b.vy += pushY;
        }
      }
    }

    // 2. 弹簧连边引力（Hooke's law）
    for (const edge of this.edges) {
      const a = this.nodes.get(edge.from);
      const b = this.nodes.get(edge.to);
      if (!a || !b) continue;

      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.hypot(dx, dy) || 0.01;
      const displacement = dist - edge.restLength;
      const pull = displacement * edge.strength * activeAlpha * dt;
      const fx = (dx / dist) * pull;
      const fy = (dy / dist) * pull;

      const totalW = a.weight + b.weight;
      const ratioA = b.weight / totalW;
      const ratioB = a.weight / totalW;

      a.vx += fx * ratioA;
      a.vy += fy * ratioA;
      b.vx -= fx * ratioB;
      b.vy -= fy * ratioB;
    }

    // 3. 温和向心引力 + 根节点轻微居中锚定（避免整张图漂移）
    for (const node of list) {
      const gravity = node.depth === 0 ? centerGravity * 2.2 : centerGravity;
      node.vx -= node.x * gravity * activeAlpha * dt;
      node.vy -= node.y * gravity * activeAlpha * dt;
    }

    // 4. 速度阻尼、限速与位置更新
    const damp = Math.pow(damping, dt);
    let moved = false;

    for (const node of list) {
      if (node.appear < 1) {
        node.appear = Math.min(1, node.appear + 0.08 * dt);
        moved = true;
      }

      if (node.id === this.pinnedId) {
        node.vx = 0;
        node.vy = 0;
        continue;
      }

      node.vx *= damp;
      node.vy *= damp;

      const speed = Math.hypot(node.vx, node.vy);
      if (speed > maxSpeed) {
        const scale = maxSpeed / speed;
        node.vx *= scale;
        node.vy *= scale;
      }

      if (speed > 0.03) {
        node.x += node.vx * dt;
        node.y += node.vy * dt;
        moved = true;
      } else {
        node.vx = 0;
        node.vy = 0;
      }
    }

    if (this.pinnedId === null) {
      this.alpha = Math.max(0, this.alpha * (1 - this.alphaDecay * dt));
    } else {
      this.alpha = Math.max(0.24, this.alpha * 0.99);
    }

    return moved || this.alpha > this.alphaMin;
  }

  /** 计算当前所有节点的包围盒（世界坐标） */
  getBounds(): SimBounds | null {
    if (this.nodes.size === 0) return null;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const node of this.nodes.values()) {
      const padX = Math.max(node.radius + 12, node.labelRadiusX * 0.7);
      const padY = node.radius + 22;
      if (node.x - padX < minX) minX = node.x - padX;
      if (node.x + padX > maxX) maxX = node.x + padX;
      if (node.y - padY < minY) minY = node.y - padY;
      if (node.y + padY > maxY) maxY = node.y + padY;
    }
    return { minX, maxX, minY, maxY };
  }
}
