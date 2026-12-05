import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { IssueRdStateResponse } from "@multica/core/api";
import type { Issue } from "@multica/core/types";
import { IssueRdLoopPanel } from "./issue-rd-loop-panel";

const mocks = vi.hoisted(() => ({
  getIssueRdState: vi.fn(),
  decideIssuePlanGate: vi.fn(),
  decideIssueQaGate: vi.fn(),
}));

vi.mock("@multica/core/hooks", () => ({
  useWorkspaceId: () => "ws-1",
}));

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock("@multica/core/api", () => ({
  api: mocks,
  errorCode: () => undefined,
}));

const baseIssue: Issue = {
  id: "issue-1",
  workspace_id: "ws-1",
  number: 42,
  identifier: "HXIM-42",
  title: "修订员工报销审批制度文档",
  description: "补充财务复核要求",
  status: "todo",
  priority: "high",
  assignee_type: null,
  assignee_id: null,
  creator_type: "member",
  creator_id: "user-1",
  parent_issue_id: null,
  project_id: "proj-ops",
  position: 0,
  stage: null,
  start_date: null,
  due_date: null,
  metadata: {},
  properties: {},
  created_at: "2026-12-03T10:00:00Z",
  updated_at: "2026-12-03T10:00:00Z",
  revision: 1,
};

function makeRdResp(overrides?: Partial<IssueRdStateResponse["state"]>): IssueRdStateResponse {
  return {
    state: {
      issue_id: "issue-1",
      workspace_id: "ws-1",
      issue_key: "HXIM-42",
      issue_title: baseIssue.title,
      issue_status: "todo",
      issue_priority: "high",
      project_id: "proj-ops",
      project_key: "OPS",
      project_title: "行政办公",
      assignee_type: null,
      assignee_id: null,
      assignee_name: null,
      pipeline_stage: "awaiting_dev_gate",
      plan_gate_enabled: true,
      plan_gate_status: "pending_approval",
      gate_label: "大纲与范围确认",
      plan_summary: "1. 明确报销范围\n2. 补充审批额度表格",
      plan_files: [],
      plan_decided_by: null,
      plan_decided_at: null,
      plan_note: null,
      qa_gate_enabled: true,
      qa_gate_status: "none",
      qa_summary: "",
      qa_checks: [],
      qa_decided_by: null,
      qa_decided_at: null,
      qa_note: null,
      worktree_branch: null,
      last_error_summary: null,
      preferred_runtime_id: null,
      preferred_runtime_name: null,
      preferred_runtime_provider: null,
      hxim_channel_id: null,
      hxim_card_message_id: null,
      deliverables_count: 0,
      image_deliverables_count: 0,
      acceptance_criteria_total: 0,
      acceptance_criteria_done: 0,
      pull_request_count: 0,
      active_task_id: null,
      active_task_status: null,
      updated_at: "2026-12-03T10:00:00Z",
      ...overrides,
    },
    events: [],
    recent_tasks: [],
  };
}

function renderPanel(issue = baseIssue) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <IssueRdLoopPanel issue={issue} />
    </QueryClientProvider>,
  );
}

describe("IssueRdLoopPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.decideIssuePlanGate.mockResolvedValue({ ok: true });
    mocks.decideIssueQaGate.mockResolvedValue({ ok: true });
  });

  it("renders temporary inline confirmation strip only when workflow step awaits approval", async () => {
    mocks.getIssueRdState.mockResolvedValue(makeRdResp());
    renderPanel();

    expect(await screen.findByTestId("issue-rd-loop-panel")).toBeInTheDocument();
    expect(screen.getByText(/待人工确认 · 大纲与范围确认/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "批准继续" }));
    await waitFor(() => {
      expect(mocks.decideIssuePlanGate).toHaveBeenCalledWith("issue-1", {
        decision: "approved",
        note: undefined,
        source_system: "multica",
      });
    });
  });

  it("renders nothing when workflow has no gates (state === null)", async () => {
    mocks.getIssueRdState.mockResolvedValue({
      state: null,
      workflow_has_gates: false,
      events: [],
      recent_tasks: [],
    });
    renderPanel();
    await waitFor(() => {
      expect(mocks.getIssueRdState).toHaveBeenCalledWith("issue-1");
    });
    expect(screen.queryByTestId("issue-rd-loop-panel")).not.toBeInTheDocument();
  });

  it("renders nothing when gate is idle or already approved", async () => {
    mocks.getIssueRdState.mockResolvedValue(
      makeRdResp({
        pipeline_stage: "developing",
        plan_gate_status: "approved",
        plan_decided_by: "Arale",
        qa_gate_status: "none",
      }),
    );
    renderPanel();
    await waitFor(() => {
      expect(mocks.getIssueRdState).toHaveBeenCalledWith("issue-1");
    });
    expect(screen.queryByTestId("issue-rd-loop-panel")).not.toBeInTheDocument();
  });

  it("shows configured checklist items and supports rejecting with a note", async () => {
    mocks.getIssueRdState.mockResolvedValue(
      makeRdResp({
        pipeline_stage: "awaiting_qa_gate",
        plan_gate_status: "approved",
        qa_gate_status: "ready_for_release",
        gate_label: "内容终审放行",
        qa_checks: [
          { key: "tpl_0", label: "法务条款与数据口径已核对", status: "pending", detail: "待确认" },
        ],
      }),
    );
    renderPanel();

    expect(await screen.findByText(/待人工确认 · 内容终审放行/)).toBeInTheDocument();
    expect(screen.getByText("法务条款与数据口径已核对")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "打回" }));
    const noteInput = screen.getByPlaceholderText("填写打回或修改意见...");
    fireEvent.change(noteInput, { target: { value: "请补充附录链接" } });
    fireEvent.click(screen.getByRole("button", { name: "确认打回" }));

    await waitFor(() => {
      expect(mocks.decideIssueQaGate).toHaveBeenCalledWith("issue-1", {
        decision: "rejected",
        note: "请补充附录链接",
        source_system: "multica",
      });
    });
  });
});
