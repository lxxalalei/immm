import { forwardRef, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { MonitorOverviewResponse } from "@multica/core/api";
import { MonitorPage } from "./monitor-page";

const mocks = vi.hoisted(() => ({
  getMonitorOverview: vi.fn(),
  decideIssuePlanGate: vi.fn(),
  decideIssueQaGate: vi.fn(),
  runIssueQaPipeline: vi.fn(),
  updateIssueRdConfig: vi.fn(),
  bootstrapMonitorPipeline: vi.fn(),
  createCiTriageIssue: vi.fn(),
  peekOpen: vi.fn(),
}));

vi.mock("@multica/core/hooks", () => ({
  useWorkspaceId: () => "ws-1",
}));

vi.mock("@multica/core/paths", () => ({
  useWorkspacePaths: () => ({
    issues: () => "/hxim-lab/issues",
    monitor: () => "/hxim-lab/monitor",
    runtimes: () => "/hxim-lab/runtimes",
    settings: () => "/hxim-lab/settings",
  }),
}));

vi.mock("@multica/core/api", () => ({
  api: mocks,
  errorCode: () => undefined,
}));

vi.mock("../issues/components/issue-peek", () => ({
  IssuePeekHost: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

vi.mock("../issues/surface/peek-context", () => ({
  useIssuePeekActions: () => ({
    open: mocks.peekOpen,
    close: vi.fn(),
    publishColumns: vi.fn(),
  }),
}));

vi.mock("../navigation", () => ({
  AppLink: forwardRef<HTMLAnchorElement, any>(function MockAppLink({ children, href, ...props }, ref) {
    return (
      <a ref={ref} href={href} {...props}>
        {children}
      </a>
    );
  }),
}));

vi.mock("../layout/page-header", () => ({
  PageHeader: ({ children }: { children: ReactNode }) => <header>{children}</header>,
}));

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

const sampleOverview: MonitorOverviewResponse = {
  summary: {
    pending_plan_gates: 1,
    pending_qa_gates: 0,
    active_tasks: 1,
    online_runtimes: 4,
    total_runtimes: 6,
    in_review_issues: 1,
    blocked_or_failed: 0,
  },
  projects: [
    {
      project_id: "p-hxim",
      project_key: "HXIM",
      project_title: "火星",
      total_issues: 4,
      in_progress: 2,
      in_review: 0,
      done_count: 1,
      pending_gates: 1,
    },
    {
      project_id: "p-bgpt",
      project_key: "BGPT",
      project_title: "办公平台",
      total_issues: 2,
      in_progress: 1,
      in_review: 0,
      done_count: 0,
      pending_gates: 0,
    },
    {
      project_id: "p-hxweb",
      project_key: "HXWEB",
      project_title: "火星Web",
      total_issues: 1,
      in_progress: 0,
      in_review: 1,
      done_count: 0,
      pending_gates: 0,
    },
  ],
  gate_queue: [
    {
      issue_id: "iss-1",
      workspace_id: "ws-1",
      issue_key: "HXIM-101",
      issue_title: "修复消息撤回时已读回执统计误差",
      issue_status: "todo",
      issue_priority: "high",
      project_id: "p-hxim",
      project_key: "HXIM",
      project_title: "火星",
      assignee_type: null,
      assignee_id: null,
      assignee_name: null,
      pipeline_stage: "awaiting_dev_gate",
      plan_gate_enabled: true,
      plan_gate_status: "pending_approval",
      plan_summary: "修改撤回幂等计数器并补充测试",
      plan_files: ["server/receipt.go"],
      plan_decided_by: null,
      plan_decided_at: null,
      plan_note: null,
      qa_gate_enabled: true,
      qa_gate_status: "none",
      qa_summary: null,
      qa_checks: [],
      qa_decided_by: null,
      qa_decided_at: null,
      qa_note: null,
      preferred_runtime_id: "rt-codex",
      preferred_runtime_name: "Codex",
      preferred_runtime_provider: "codex",
      worktree_branch: "fix/hxim-101",
      last_error_summary: null,
      hxim_channel_id: null,
      hxim_card_message_id: null,
      deliverables_count: 0,
      image_deliverables_count: 0,
      acceptance_criteria_total: 2,
      acceptance_criteria_done: 0,
      pull_request_count: 0,
      active_task_id: null,
      active_task_status: null,
      updated_at: "2026-12-03T10:05:00Z",
    },
  ],
  pipeline_issues: [
    {
      issue_id: "iss-1",
      workspace_id: "ws-1",
      issue_key: "HXIM-101",
      issue_title: "修复消息撤回时已读回执统计误差",
      issue_status: "todo",
      issue_priority: "high",
      project_id: "p-hxim",
      project_key: "HXIM",
      project_title: "火星",
      assignee_type: null,
      assignee_id: null,
      assignee_name: null,
      pipeline_stage: "awaiting_dev_gate",
      plan_gate_enabled: true,
      plan_gate_status: "pending_approval",
      plan_summary: null,
      plan_files: [],
      plan_decided_by: null,
      plan_decided_at: null,
      plan_note: null,
      qa_gate_enabled: true,
      qa_gate_status: "none",
      qa_summary: null,
      qa_checks: [],
      qa_decided_by: null,
      qa_decided_at: null,
      qa_note: null,
      preferred_runtime_id: "rt-codex",
      preferred_runtime_name: "Codex",
      preferred_runtime_provider: "codex",
      worktree_branch: null,
      last_error_summary: null,
      hxim_channel_id: null,
      hxim_card_message_id: null,
      deliverables_count: 0,
      image_deliverables_count: 0,
      acceptance_criteria_total: 0,
      acceptance_criteria_done: 0,
      pull_request_count: 0,
      active_task_id: null,
      active_task_status: null,
      updated_at: "2026-12-03T10:05:00Z",
    },
  ],
  running_tasks: [
    {
      task_id: "task-1",
      status: "running",
      agent_id: "ag-dev",
      agent_name: "Dev Executor",
      runtime_id: "rt-codex",
      runtime_name: "Codex",
      runtime_provider: "codex",
      issue_id: "iss-1",
      issue_key: "HXIM-101",
      issue_title: "修复消息撤回时已读回执统计误差",
      project_key: "HXIM",
      pipeline_stage: "developing",
      worktree_branch: "wt/fix-hxim-101",
      error_message: null,
      created_at: "2026-12-03T10:00:00Z",
      started_at: "2026-12-03T10:00:05Z",
      completed_at: null,
      duration_sec: 32,
    },
  ],
  recent_runs: [],
  runtimes: [
    {
      id: "rt-codex",
      name: "Codex (local)",
      runtime_mode: "daemon",
      provider: "codex",
      status: "online",
      active_task_count: 1,
      completed_24h: 3,
      failed_24h: 0,
      last_seen_at: "2026-12-03T10:05:00Z",
    },
  ],
  recent_events: [],
  pipeline_setup: {
    bootstrapped: false,
    workflow_id: null,
    workflow_name: null,
    dev_agent_id: null,
    review_agent_id: null,
    qa_agent_id: null,
    squad_id: null,
    bound_projects: [],
  },
};

function renderMonitor() {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <MonitorPage />
    </QueryClientProvider>,
  );
}

describe("MonitorPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getMonitorOverview.mockResolvedValue(sampleOverview);
    mocks.bootstrapMonitorPipeline.mockResolvedValue({
      ok: true,
      pipeline_setup: { bootstrapped: true, workflow_name: "标准门禁协同流", agents: {} },
    });
    mocks.decideIssuePlanGate.mockResolvedValue({ ok: true });
  });

  it("renders KPI cards, HXIM/BGPT/HXWEB project funnels, and pending token gates", async () => {
    renderMonitor();

    expect(await screen.findByText("HXIM-101")).toBeInTheDocument();
    expect(screen.getByText("运行与审批中心")).toBeInTheDocument();
    expect(screen.getByText("HXIM")).toBeInTheDocument();
    expect(screen.getByText("BGPT")).toBeInTheDocument();
    expect(screen.getByText("HXWEB")).toBeInTheDocument();
    expect(screen.getByText("修复消息撤回时已读回执统计误差")).toBeInTheDocument();
  });

  it("approves pending workflow gate directly without hardcoded demo template buttons", async () => {
    renderMonitor();

    await screen.findByText("HXIM-101");
    expect(screen.queryByRole("button", { name: "创建标准交付流" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "创建文档审批流" })).not.toBeInTheDocument();
    expect(screen.getByText("待人工审批")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "批准继续" }));
    await waitFor(() => {
      expect(mocks.decideIssuePlanGate).toHaveBeenCalledWith("iss-1", {
        decision: "approved",
        source_system: "multica",
      });
    });
  });

  it("switches tabs cleanly between tasks list and running task queues", async () => {
    renderMonitor();

    await screen.findByText("HXIM-101");
    fireEvent.click(screen.getByRole("button", { name: /全部任务/ }));
    expect(screen.getByLabelText("切换 HXIM-101 Runtime")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /执行任务与队列/ }));
    expect(screen.getByText(/wt\/fix-hxim-101/)).toBeInTheDocument();
  });
});
