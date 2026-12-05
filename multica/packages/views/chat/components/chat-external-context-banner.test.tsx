import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { renderWithI18n } from "../../test/i18n";
import { ChatExternalContextBanner } from "./chat-external-context-banner";

const linksPayload = [
  {
    id: "lnk-9",
    workspace_id: "ws-1",
    session_id: "sess-9",
    task_id: "task-9",
    agent_id: "agent-1",
    agent_name: "Dev Executor",
    session_title: "[Jira CORE-22] 工单执行助手",
    source_system: "jira",
    jira_run_id: "run-9",
    jira_issue_key: "CORE-22",
    jira_issue_title: "修复登录过期刷新竞争",
    jira_issue_url: "http://localhost:3000/browse/CORE-22",
    jira_status_name: "进行中",
    hxim_channel_id: "chat-mars-product",
    hxim_channel_name: "火星产品群",
    hxim_url: "http://localhost:4173",
    execution_status: "succeeded",
    approval_status: "approved",
    resolved_by: "陈宇",
    proposed_actions: [{ type: "CREATE_SUBTASK", title: "加锁重试" }],
    created_at: "2026-12-01T10:00:00Z",
    updated_at: "2026-12-01T10:01:00Z",
  },
];

vi.mock("@multica/core/paths", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@multica/core/paths")>();
  return {
    ...actual,
    useWorkspacePaths: () => actual.paths.workspace("hxim-lab"),
  };
});

vi.mock("../../navigation", () => ({
  useNavigation: () => ({
    pathname: "/hxim-lab/chat",
    searchParams: new URLSearchParams(),
    push: vi.fn(),
  }),
}));

vi.mock("@multica/core/api", () => ({
  api: {
    listExternalTaskLinks: vi.fn(async () => ({ links: linksPayload })),
  },
}));

describe("ChatExternalContextBanner", () => {
  it("renders Jira work-order chip, HXIM group, and synchronized approval state", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    renderWithI18n(
      <QueryClientProvider client={client}>
        <ChatExternalContextBanner sessionId="sess-9" workspaceId="ws-1" />
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("chat-external-context-banner")).toBeInTheDocument();
      expect(screen.getByText("CORE-22")).toBeInTheDocument();
      expect(screen.getByText("Channel: 火星产品群")).toBeInTheDocument();
      expect(screen.getByText("Approved & written to Jira")).toBeInTheDocument();
      expect(screen.getByText("By 陈宇")).toBeInTheDocument();
    });
  });
});
