import { describe, expect, it } from "vitest";
import type { KnowledgeGraphNode } from "../../lib/tauri";
import {
  buildKnowledgeHierarchy,
  buildKnowledgeTree,
  collectAncestorTreeIds,
  resolveNodeKind,
} from "./knowledgeHierarchy";

function makeNode(
  relative_path: string,
  title: string,
  kind: KnowledgeGraphNode["kind"] = "domain"
): KnowledgeGraphNode {
  return {
    relative_path,
    path: `/repo/modus/knowledge/${relative_path}`,
    title,
    description: null,
    kind,
    group_key: relative_path.split("/").slice(0, 2).join("/"),
    out_links: [],
    in_links: [],
    modified_at: null,
    content_hash: "hash",
  };
}

const sampleNodes: KnowledgeGraphNode[] = [
  makeNode("architecture-overview.md", "艺人代理管理系统概览", "overview"),
  makeNode("constraint/global-standard.md", "Global Standard", "other"),
  makeNode("constraint/team-standard.md", "团队标准", "other"),
  makeNode("constraint/team-standard/error-handling.md", "异常处理规范", "other"),
  makeNode("domain/expense/SKILL.md", "支出成本", "domain"),
  makeNode("domain/expense/references/api.md", "支出成本接口", "domain"),
  makeNode("domain/expense/references/api/settlement.md", "结算单接口分片", "domain"),
  makeNode("domain/expense/references/object.md", "支出成本对象", "domain"),
  makeNode("domain/expense/references/modules/budget.md", "预算控制", "domain"),
  makeNode("domain/expense/references/business/index.md", "业务知识", "domain"),
  makeNode("domain/expense/references/business/meta/index.md", "业务概念", "domain"),
  makeNode("domain/external-sync/SKILL.md", "外部数据同步", "domain"),
  makeNode("domain/external-sync/references/modules/pull.md", "主数据拉取", "domain"),
];

describe("knowledgeHierarchy", () => {
  it("resolves canonical Modus node kinds from paths even with coarse backend kinds", () => {
    expect(resolveNodeKind(sampleNodes[0])).toBe("overview");
    expect(resolveNodeKind(sampleNodes[1])).toBe("constraint");
    expect(resolveNodeKind(sampleNodes[4])).toBe("domain");
    expect(resolveNodeKind(sampleNodes[5])).toBe("reference");
    expect(resolveNodeKind(sampleNodes[8])).toBe("module");
    expect(resolveNodeKind(sampleNodes[10])).toBe("business");
  });

  it("builds multi-level parent-child hierarchy instead of flattening all docs under overview", () => {
    const h = buildKnowledgeHierarchy(sampleNodes);
    expect(h.rootPath).toBe("architecture-overview.md");
    expect(h.depthByPath.get("architecture-overview.md")).toBe(0);

    // Level 1: domain entries & top-level constraints
    expect(h.parentByPath.get("domain/expense/SKILL.md")).toBe("architecture-overview.md");
    expect(h.parentByPath.get("domain/external-sync/SKILL.md")).toBe("architecture-overview.md");
    expect(h.parentByPath.get("constraint/team-standard.md")).toBe("architecture-overview.md");
    expect(h.depthByPath.get("domain/expense/SKILL.md")).toBe(1);

    // Level 2: domain topics, modules, business index, constraint sub-topics
    expect(h.parentByPath.get("domain/expense/references/api.md")).toBe("domain/expense/SKILL.md");
    expect(h.parentByPath.get("domain/expense/references/modules/budget.md")).toBe(
      "domain/expense/SKILL.md"
    );
    expect(h.parentByPath.get("domain/expense/references/business/index.md")).toBe(
      "domain/expense/SKILL.md"
    );
    expect(h.parentByPath.get("constraint/team-standard/error-handling.md")).toBe(
      "constraint/team-standard.md"
    );

    // Level 3: sharded topic & business sub-index
    expect(h.parentByPath.get("domain/expense/references/api/settlement.md")).toBe(
      "domain/expense/references/api.md"
    );
    expect(h.parentByPath.get("domain/expense/references/business/meta/index.md")).toBe(
      "domain/expense/references/business/index.md"
    );
    expect(h.depthByPath.get("domain/expense/references/business/meta/index.md")).toBe(3);

    // Descendant counts & ancestor chain
    expect(h.descendantCountByPath.get("domain/expense/SKILL.md")).toBe(6);
    expect(h.getAncestorChain("domain/expense/references/business/meta/index.md")).toEqual([
      "architecture-overview.md",
      "domain/expense/SKILL.md",
      "domain/expense/references/business/index.md",
      "domain/expense/references/business/meta/index.md",
    ]);
  });

  it("builds nested collapsible document tree sections with domain branches and sub-folders", () => {
    const sections = buildKnowledgeTree(sampleNodes);
    expect(sections.map((s) => s.kind)).toEqual(["overview", "domain", "constraint"]);

    const domainSection = sections.find((s) => s.kind === "domain")!;
    expect(domainSection.items).toHaveLength(2);
    const expense = domainSection.items.find(
      (i) => i.relativePath === "domain/expense/SKILL.md"
    )!;
    expect(expense.label).toBe("支出成本");
    expect(expense.docCount).toBe(7);

    // Sharded api doc is nested under api.md
    const apiNode = expense.children.find(
      (c) => c.relativePath === "domain/expense/references/api.md"
    )!;
    expect(apiNode.children).toHaveLength(1);
    expect(apiNode.children[0].relativePath).toBe("domain/expense/references/api/settlement.md");

    // Modules folder groups module docs
    const modulesFolder = expense.children.find((c) => c.rawLabel === "modules")!;
    expect(modulesFolder.folderLabelKey).toBe("knowledge.folderModules");
    expect(modulesFolder.children).toHaveLength(1);

    // Business index wraps business/meta/index.md
    const businessNode = expense.children.find(
      (c) => c.relativePath === "domain/expense/references/business/index.md"
    )!;
    expect(businessNode.children).toHaveLength(1);
    expect(businessNode.children[0].relativePath).toBe(
      "domain/expense/references/business/meta/index.md"
    );

    // Ancestor expansion IDs for deeply nested selection
    const ancestors = collectAncestorTreeIds(
      sections,
      "domain/expense/references/business/meta/index.md"
    );
    expect(ancestors.has("section:domain")).toBe(true);
    expect(ancestors.has("domain/expense/SKILL.md")).toBe(true);
    expect(ancestors.has("domain/expense/references/business/index.md")).toBe(true);
  });

  it("preserves parent domain context when filtering by nested doc title", () => {
    const sections = buildKnowledgeTree(sampleNodes, "业务概念");
    const domainSection = sections.find((s) => s.kind === "domain")!;
    expect(domainSection.items).toHaveLength(1);
    expect(domainSection.items[0].label).toBe("支出成本");
    expect(domainSection.items[0].docCount).toBe(1);
  });
});
