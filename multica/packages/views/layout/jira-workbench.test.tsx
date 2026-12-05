import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithI18n } from "../test/i18n";
import { JiraEmbeddedWorkbench } from "./jira-workbench";

const state = vi.hoisted(() => ({
  search: "",
  push: vi.fn(),
  links: [
    {
      id: "lnk-1",
      workspace_id: "ws-1",
      session_id: "sess-1",
      task_id: "task-1",
      agent_id: "agent-1",
      agent_name: "Dev Executor",
      session_title: "[Jira CORE-22] 工单执行助手",
      source_system: "jira",
      jira_run_id: "run-1",
      jira_issue_key: "CORE-22",
      jira_issue_title: "修复登录过期刷新竞争",
      jira_issue_url: "http://localhost:3000/browse/CORE-22",
      jira_status_name: "进行中",
      hxim_channel_id: "chat-mars-product",
      hxim_channel_name: "火星产品群",
      hxim_url: "http://localhost:4173",
      execution_status: "succeeded",
      approval_status: "pending_approval",
      summary: "建议拆分子任务并流转状态",
      proposed_actions: [{ type: "CREATE_SUBTASK", title: "加锁重试" }],
      created_at: "2026-12-01T10:00:00Z",
      updated_at: "2026-12-01T10:00:00Z",
    },
  ],
}));

vi.mock("@multica/core/paths", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@multica/core/paths")>();
  return {
    ...actual,
    useCurrentWorkspace: () => ({ id: "ws-1", name: "HXIM Lab", slug: "hxim-lab" }),
    useWorkspacePaths: () => actual.paths.workspace("hxim-lab"),
  };
});

vi.mock("../navigation", () => ({
  useNavigation: () => ({
    pathname: "/hxim-lab/issues",
    searchParams: new URLSearchParams(state.search),
    push: state.push,
  }),
}));

vi.mock("@multica/core/api", () => ({
  api: {
    listExternalTaskLinks: vi.fn(async () => ({ links: state.links })),
  },
}));

function renderWorkbench(jiraUrlOverride = "http://localhost:3000") {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return renderWithI18n(
    <QueryClientProvider client={client}>
      <JiraEmbeddedWorkbench
        jiraUrlOverride={jiraUrlOverride}
        hximUrlOverride="http://localhost:4173"
        nativeFallback={<div data-testid="native-issues-fallback" />}
      />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  state.search = "";
  state.push.mockReset();
});

describe("JiraEmbeddedWorkbench", () => {
  it("falls back to native Multica issues when jira URL is unset", () => {
    renderWorkbench("");
    expect(screen.getByTestId("native-issues-fallback")).toBeInTheDocument();
  });

  it("embeds real Jira with ?embed=1 and renders focused ?issue= route", async () => {
    state.search = "issue=CORE-22";
    renderWorkbench();

    const frame = screen.getByTitle("Embedded Jira Workbench") as HTMLIFrameElement;
    expect(frame.src).toBe("http://localhost:3000/browse/CORE-22?embed=1");

    await waitFor(() => {
      expect(screen.getByText("1")).toBeInTheDocument();
    });
  });

  it("renders linked runs cockpit with approval status on ?tab=runs", async () => {
    state.search = "tab=runs";
    renderWorkbench();

    await waitFor(() => {
      expect(screen.getByText("CORE-22")).toBeInTheDocument();
      expect(screen.getByText("Pending HXIM approval")).toBeInTheDocument();
      expect(screen.getByText("Dev Executor")).toBeInTheDocument();
    });
  });
});
