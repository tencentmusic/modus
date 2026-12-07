import { describe, expect, it } from "vitest";
import { ForceGraphSimulation, type SimEdgeInput, type SimNodeInput } from "./starMapPhysics";

function makeStarGraph(childCount: number): { nodes: SimNodeInput[]; edges: SimEdgeInput[] } {
  const nodes: SimNodeInput[] = [
    {
      id: "root",
      radius: 12,
      depth: 0,
      parentId: null,
      weight: 3,
      labelRadiusX: 40,
    },
  ];
  const edges: SimEdgeInput[] = [];
  for (let i = 0; i < childCount; i += 1) {
    const id = `domain-${i}`;
    nodes.push({
      id,
      radius: 9,
      depth: 1,
      parentId: "root",
      weight: 1.6,
      labelRadiusX: 42,
    });
    edges.push({ from: "root", to: id, restLength: 130, strength: 0.06 });
  }
  return { nodes, edges };
}

describe("ForceGraphSimulation", () => {
  it("opens compactly, spreads nodes organically, and settles to idle", () => {
    const sim = new ForceGraphSimulation();
    const { nodes, edges } = makeStarGraph(10);
    sim.syncGraph(nodes, edges, { resetPositions: true });

    expect(sim.isActive()).toBe(true);
    const initialAvgDist =
      nodes
        .slice(1)
        .reduce((acc, n) => acc + Math.hypot(sim.nodes.get(n.id)!.x, sim.nodes.get(n.id)!.y), 0) /
      10;

    for (let i = 0; i < 320; i += 1) {
      sim.tick(1);
    }

    const settledAvgDist =
      nodes
        .slice(1)
        .reduce((acc, n) => acc + Math.hypot(sim.nodes.get(n.id)!.x, sim.nodes.get(n.id)!.y), 0) /
      10;

    expect(settledAvgDist).toBeGreaterThan(initialAvgDist + 45);
    expect(sim.isActive()).toBe(false);

    // 确认无节点重叠在同一点且坐标均为有限数
    const list = Array.from(sim.nodes.values());
    for (let i = 0; i < list.length; i += 1) {
      expect(Number.isFinite(list[i].x)).toBe(true);
      expect(Number.isFinite(list[i].y)).toBe(true);
      for (let j = i + 1; j < list.length; j += 1) {
        expect(Math.hypot(list[i].x - list[j].x, list[i].y - list[j].y)).toBeGreaterThan(24);
      }
    }
  });

  it("spawns newly expanded children near their parent and keeps existing nodes anchored", () => {
    const sim = new ForceGraphSimulation();
    const { nodes, edges } = makeStarGraph(4);
    sim.syncGraph(nodes, edges, { resetPositions: true });
    for (let i = 0; i < 200; i += 1) {
      sim.tick(1);
    }

    const parentBefore = { ...sim.nodes.get("domain-0")! };

    const expandedNodes: SimNodeInput[] = [
      ...nodes,
      { id: "child-a", radius: 6, depth: 2, parentId: "domain-0", weight: 1, labelRadiusX: 34 },
      { id: "child-b", radius: 6, depth: 2, parentId: "domain-0", weight: 1, labelRadiusX: 34 },
    ];
    const expandedEdges: SimEdgeInput[] = [
      ...edges,
      { from: "domain-0", to: "child-a", restLength: 82, strength: 0.068 },
      { from: "domain-0", to: "child-b", restLength: 82, strength: 0.068 },
    ];

    sim.syncGraph(expandedNodes, expandedEdges, { resetPositions: false });

    expect(sim.nodes.get("domain-0")!.x).toBe(parentBefore.x);
    expect(sim.nodes.get("domain-0")!.y).toBe(parentBefore.y);

    const childA = sim.nodes.get("child-a")!;
    expect(Math.hypot(childA.x - parentBefore.x, childA.y - parentBefore.y)).toBeLessThan(45);
    expect(sim.isActive()).toBe(true);
  });

  it("pulls connected neighbors when dragging a pinned node and settles after release", () => {
    const sim = new ForceGraphSimulation();
    const { nodes, edges } = makeStarGraph(3);
    sim.syncGraph(nodes, edges, { resetPositions: true });
    for (let i = 0; i < 220; i += 1) {
      sim.tick(1);
    }

    const neighborBefore = { ...sim.nodes.get("domain-0")! };
    sim.pinNode("root", 260, 0);
    for (let i = 0; i < 60; i += 1) {
      sim.tick(1);
    }
    const neighborAfter = sim.nodes.get("domain-0")!;
    expect(neighborAfter.x).toBeGreaterThan(neighborBefore.x + 40);

    sim.releasePin();
    for (let i = 0; i < 360; i += 1) {
      sim.tick(1);
    }
    expect(sim.isActive()).toBe(false);
  });
});
