// @vitest-environment jsdom
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, mount } from "../../test-utils/mount";
import { KnowledgeDocPane } from "./KnowledgeDocPane";
import * as api from "../../lib/tauri";

vi.mock("../../lib/tauri", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/tauri")>();
  return {
    ...actual,
    saveProjectKnowledgeDocument: vi.fn(),
  };
});

vi.mock("react-i18next", () => {
  const t = (key: string) => key;
  return { useTranslation: () => ({ t }) };
});

const flush = () =>
  act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });

afterEach(cleanup);

describe("KnowledgeDocPane", () => {
  const sampleDoc: api.ProjectKnowledgeDocument = {
    project_id: "p1",
    path: "/repo/modus/knowledge/domain/orders/SKILL.md",
    relative_path: "domain/orders/SKILL.md",
    title: "订单域",
    description: "订单核心规则",
    content: "# 订单域\n\n参考 [结算流转](../../cross-domain/checkout.md)\n",
    content_hash: "hash-v1",
    modified_at: 1700000000,
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("resolves internal relative markdown links and calls onNavigateDoc", () => {
    const onNavigateDoc = vi.fn();
    const node = mount(
      <KnowledgeDocPane
        projectId="p1"
        doc={sampleDoc}
        node={null}
        loading={false}
        wide={false}
        onToggleWide={vi.fn()}
        onNavigateDoc={onNavigateDoc}
        onDocumentSaved={vi.fn()}
        onReloadDoc={vi.fn()}
      />
    );

    const link = Array.from(node.querySelectorAll("a")).find((a) =>
      a.textContent?.includes("结算流转")
    );
    expect(link).toBeTruthy();
    act(() => {
      link!.click();
    });
    expect(onNavigateDoc).toHaveBeenCalledWith("cross-domain/checkout.md");
  });

  it("saves edited markdown with expected_hash and displays conflict banner on mismatch", async () => {
    const onDocumentSaved = vi.fn();
    vi.mocked(api.saveProjectKnowledgeDocument).mockRejectedValueOnce(
      new Error("CONFLICT: 文件已在磁盘上被外部修改")
    );

    const node = mount(
      <KnowledgeDocPane
        projectId="p1"
        doc={sampleDoc}
        node={null}
        loading={false}
        wide={false}
        onToggleWide={vi.fn()}
        onNavigateDoc={vi.fn()}
        onDocumentSaved={onDocumentSaved}
        onReloadDoc={vi.fn()}
      />
    );

    const editBtn = Array.from(node.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("knowledge.modeEdit")
    )!;
    act(() => {
      editBtn.click();
    });

    const textarea = node.querySelector("textarea") as HTMLTextAreaElement;
    expect(textarea).toBeTruthy();
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(
        textarea,
        "# 订单域 v2\n"
      );
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });

    const saveBtn = Array.from(node.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("common.save")
    )!;
    await act(async () => {
      saveBtn.click();
    });
    await flush();

    expect(api.saveProjectKnowledgeDocument).toHaveBeenCalledWith(
      "p1",
      "domain/orders/SKILL.md",
      "# 订单域 v2\n",
      "hash-v1"
    );
    expect(node.textContent).toContain("CONFLICT");
    expect(onDocumentSaved).not.toHaveBeenCalled();
  });
});
