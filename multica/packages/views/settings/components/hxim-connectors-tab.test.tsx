import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { HximConnectorsTab } from "./hxim-connectors-tab";

const mocks = vi.hoisted(() => ({
  listImWorkspaceChannels: vi.fn(),
  getProjectImConfig: vi.fn(),
  upsertProjectImConfig: vi.fn(),
  listServiceConnectors: vi.fn(),
  createServiceConnector: vi.fn(),
  updateServiceConnector: vi.fn(),
  deleteServiceConnector: vi.fn(),
  testServiceConnector: vi.fn(),
  listCardTemplates: vi.fn(),
  createCardTemplate: vi.fn(),
  updateCardTemplate: vi.fn(),
  deleteCardTemplate: vi.fn(),
  previewCardTemplate: vi.fn(),
}));

vi.mock("@multica/core/api", () => ({
  api: mocks,
}));

vi.mock("@multica/core/hooks", () => ({
  useWorkspaceId: () => "ws-1",
}));

vi.mock("@multica/core/paths", () => ({
  useCurrentWorkspace: () => ({ id: "ws-1", name: "测试工作区", slug: "ws-1" }),
}));

vi.mock("@multica/core/projects/queries", () => ({
  projectListOptions: () => ({
    queryKey: ["projects", "ws-1"],
    queryFn: async () => [{ id: "p-1", title: "研发协同中心" }],
  }),
}));

vi.mock("@multica/core/workspace/queries", () => ({
  agentListOptions: () => ({
    queryKey: ["agents", "ws-1"],
    queryFn: async () => [{ id: "agent-1", name: "值班助手" }],
  }),
  memberListOptions: () => ({
    queryKey: ["members", "ws-1"],
    queryFn: async () => [],
  }),
}));

vi.mock("@multica/core/appearance", () => ({
  useReducedMotion: () => true,
}));

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

function renderWithQuery() {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <HximConnectorsTab />
    </QueryClientProvider>,
  );
}

describe("HximConnectorsTab", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.listImWorkspaceChannels.mockResolvedValue({
      channels: [{ id: "chat-ops", name: "协同值班群" }],
    });
    mocks.getProjectImConfig.mockResolvedValue({
      config: {
        id: "cfg-1",
        projectId: "p-1",
        enabled: true,
        defaultChannelId: "chat-ops",
        gateTemplateId: "ctpl-1",
        routes: [],
      },
    });
    mocks.upsertProjectImConfig.mockImplementation(async (_pid, data) => ({
      config: { projectId: "p-1", routes: [], ...data },
    }));
    mocks.listCardTemplates.mockResolvedValue({
      templates: [
        {
          id: "ctpl-1",
          workspaceId: "ws-1",
          name: "通用工单通知模板",
          description: "声明式 Card V2 模板",
          schema: {
            version: "2.0",
            size: "standard",
            header: { title: "{{event.title}}", theme: "blue", tag: "{{source}}" },
            elements: [{ type: "markdown", content: "{{event.detail}}" }],
          },
          sampleData: {
            source: "ERP",
            event: { title: "审批待处理", detail: "请确认付款申请单" },
          },
          createdAt: "2026-12-04T00:00:00Z",
          updatedAt: "2026-12-04T00:00:00Z",
        },
      ],
    });
    mocks.previewCardTemplate.mockResolvedValue({
      card: {
        id: "preview-1",
        header: { title: "审批待处理", theme: "blue", tag: "ERP" },
        elements: [{ type: "markdown", content: "请确认付款申请单" }],
      },
    });
    mocks.listServiceConnectors.mockResolvedValue({
      connectors: [
        {
          id: "conn-1",
          workspaceId: "ws-1",
          projectId: "p-1",
          name: "ERP 审批回调",
          provider: "webhook",
          channelId: "chat-ops",
          botAgentId: "agent-1",
          templateId: "ctpl-1",
          webhookToken: "whsec_demo",
          enabled: true,
          template: { templateId: "ctpl-1" },
          webhookUrl: "http://localhost:8080/api/webhooks/services/webhook?connectorId=conn-1",
          createdAt: "2026-12-04T00:00:00Z",
          updatedAt: "2026-12-04T00:00:00Z",
        },
      ],
    });
    mocks.testServiceConnector.mockResolvedValue({ ok: true });
  });

  it("separates templates, connectors, and routing into clean tabs and runs 3-pane Card Studio", async () => {
    renderWithQuery();

    // Tab 1: Templates library + direct connector creation link
    expect(await screen.findByText("通用工单通知模板")).toBeInTheDocument();
    expect(screen.getByText("已绑定 1 个推送通道")).toBeInTheDocument();

    // Clicking "生成推送通道" opens Webhook dialog pre-bound to this template
    fireEvent.click(screen.getByRole("button", { name: "生成推送通道" }));
    expect(await screen.findByText("新建外部推送通道")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "取消" }));

    // Open 3-pane Studio
    fireEvent.click(screen.getByRole("button", { name: "编辑模板" }));
    expect(await screen.findByText("卡片结构大纲 (1 区块)")).toBeInTheDocument();
    expect(await screen.findByText("审批待处理")).toBeInTheDocument();
    expect(screen.getByText("卡片头部属性 (Header)")).toBeInTheDocument();

    // Add visual metric block -> updates outline & selects block in single-target inspector
    fireEvent.click(screen.getByRole("button", { name: "数据指标" }));
    expect(screen.getByText("卡片结构大纲 (2 区块)")).toBeInTheDocument();
    expect(screen.getByText("区块 #2 · 数据指标")).toBeInTheDocument();

    // Add visual action block -> configure CREATE_MULTICA_ISSUE with agent assignment
    fireEvent.click(screen.getByRole("button", { name: "交互按钮" }));
    expect(screen.getByText("区块 #3 · 交互按钮")).toBeInTheDocument();
    const actionSelect = screen.getByDisplayValue("确认完成并锁定卡片");
    fireEvent.change(actionSelect, { target: { value: "CREATE_MULTICA_ISSUE" } });
    const agentSelect = screen.getByLabelText("指派智能体执行");
    fireEvent.change(agentSelect, { target: { value: "agent-1" } });
    expect((agentSelect as HTMLSelectElement).value).toBe("agent-1");

    // Test Studio resolved-state preview toggle
    fireEvent.click(screen.getByRole("button", { name: "已完成态" }));
    expect(screen.getByText(/已由 值班成员 确认处理/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "未处理态" }));

    // Verify bidirectional sync with JSON mode
    fireEvent.click(screen.getByRole("button", { name: "JSON 源码" }));
    expect(screen.getByDisplayValue(/"type": "metrics"/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "画布编排" }));
    expect(screen.getByText("卡片结构大纲 (3 区块)")).toBeInTheDocument();

    // Close Studio
    fireEvent.click(screen.getByRole("button", { name: "取消" }));

    // Tab 2: Clean External Push Channels + cURL preview
    fireEvent.click(screen.getByRole("tab", { name: /外部推送/ }));
    expect(await screen.findByText("ERP 审批回调")).toBeInTheDocument();
    expect(
      screen.getByText(/http:\/\/localhost:8080\/api\/webhooks\/services\/webhook\?connectorId=conn-1/),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "cURL" }));
    expect(await screen.findByText(/X-Webhook-Token: whsec_demo/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "发送测试卡片" }));
    await waitFor(() => {
      expect(mocks.testServiceConnector).toHaveBeenCalledWith("conn-1", undefined);
    });

    // Tab 3: Project Team Notification Routing + summary preview
    fireEvent.click(screen.getByRole("tab", { name: /项目群通知/ }));
    expect(await screen.findByText("项目关键节点群通知")).toBeInTheDocument();
    expect(screen.getByText("通知卡片模板")).toBeInTheDocument();
    expect(screen.getByText("当前通知生效摘要")).toBeInTheDocument();
  });
});
