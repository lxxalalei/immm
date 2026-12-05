import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Issue } from "@multica/core/types";
import { IssueRelationsMainPanel } from "./issue-relations-main-panel";

const mocks = vi.hoisted(() => ({
  createIssue: vi.fn(),
  listIssueLinks: vi.fn(),
  listIssueLinkTypes: vi.fn(),
  addIssueRelatedLink: vi.fn(),
  removeIssueRelatedLink: vi.fn(),
  deleteIssueGitRef: vi.fn(),
  listIssueDuplicates: vi.fn(),
  listIssues: vi.fn(),
  updateIssue: vi.fn(),
  searchIssues: vi.fn(),
  openModal: vi.fn(),
}));

vi.mock("@multica/core/hooks", () => ({
  useWorkspaceId: () => "ws-1",
}));

vi.mock("@multica/core/paths", () => ({
  useWorkspacePaths: () => ({
    issueDetail: (ref: string) => `/hxim-lab/issues/${ref}`,
  }),
  issueRouteRef: (item: { identifier?: string; id: string }) => item.identifier || item.id,
}));

vi.mock("@multica/core/issue-statuses/hooks", () => ({
  useIssueStatuses: () => ({
    categoryOf: () => "started",
    colorOf: () => "#666",
    iconOf: () => "circle",
  }),
}));

vi.mock("@multica/core/modals", () => ({
  useModalStore: (sel: (s: { open: typeof mocks.openModal }) => unknown) =>
    sel({ open: mocks.openModal }),
}));

vi.mock("@multica/core/search-index", () => ({
  searchIssues: mocks.searchIssues,
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("@multica/core/api", () => ({
  api: {
    createIssue: mocks.createIssue,
    listIssueLinks: mocks.listIssueLinks,
    listIssueLinkTypes: mocks.listIssueLinkTypes,
    addIssueRelatedLink: mocks.addIssueRelatedLink,
    removeIssueRelatedLink: mocks.removeIssueRelatedLink,
    deleteIssueGitRef: mocks.deleteIssueGitRef,
    listIssueDuplicates: mocks.listIssueDuplicates,
    listIssues: mocks.listIssues,
    updateIssue: mocks.updateIssue,
  },
}));

vi.mock("../../common/actor-avatar", () => ({
  ActorAvatar: ({ actorId }: { actorId: string }) => <span>{actorId}</span>,
}));

vi.mock("../../navigation", () => ({
  AppLink: ({ href, children, className }: { href: string; children: React.ReactNode; className?: string }) => (
    <a href={href} className={className}>
      {children}
    </a>
  ),
}));

const sampleIssue: Issue = {
  id: "iss-1",
  workspace_id: "ws-1",
  number: 5,
  identifier: "HXIM-5",
  title: "主问题工单",
  description: "测试详情",
  status: "todo",
  priority: "high",
  assignee_type: null,
  assignee_id: null,
  creator_type: "member",
  creator_id: "u-1",
  parent_issue_id: null,
  project_id: "proj-1",
  position: 0,
  stage: null,
  start_date: null,
  due_date: null,
  metadata: {},
  properties: {},
  blocked_by: [
    {
      id: "iss-blocker",
      identifier: "HXIM-26",
      title: "前置依赖修复",
      status: "in_progress",
      via: "manual",
      closed: false,
    },
  ],
  blocking: [],
  blocked_count: 1,
  created_at: "2026-12-04T00:00:00Z",
  updated_at: "2026-12-04T00:00:00Z",
  revision: 1,
};

function renderPanel() {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <IssueRelationsMainPanel issue={sampleIssue} />
    </QueryClientProvider>,
  );
}

describe("IssueRelationsMainPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.listIssueLinkTypes.mockResolvedValue({
      link_types: [
        { id: "lt-blocks", workspace_id: "ws-1", key: "blocks", name: "阻塞", outward_label: "阻塞", inward_label: "被阻塞", is_system: true, position: 1, usage_count: 0, created_at: "", updated_at: "" },
        { id: "lt-clones", workspace_id: "ws-1", key: "clones", name: "克隆", outward_label: "克隆", inward_label: "被克隆", is_system: true, position: 2, usage_count: 0, created_at: "", updated_at: "" },
        { id: "lt-relates", workspace_id: "ws-1", key: "relates", name: "相关", outward_label: "相关", inward_label: "相关", is_system: true, position: 4, usage_count: 1, created_at: "", updated_at: "" },
        { id: "lt-cause", workspace_id: "ws-1", key: "custom_cause", name: "因果", outward_label: "导致", inward_label: "由其导致", is_system: false, position: 5, usage_count: 1, created_at: "", updated_at: "" },
      ],
    });
    mocks.listIssueDuplicates.mockResolvedValue({ duplicates: [] });
    mocks.listIssueLinks.mockResolvedValue({
      related: [
        {
          id: "dep-1",
          issue_id: "iss-4",
          identifier: "HXIM-4",
          title: "Issue 双栏详情",
          status: "in_review",
          priority: "medium",
          project_id: "proj-1",
          assignee_type: null,
          assignee_id: null,
        },
      ],
      typed_links: [
        {
          id: "dep-typed-1",
          link_type_id: "lt-cause",
          link_type_key: "custom_cause",
          link_type_name: "因果",
          direction: "outward",
          relation_label: "导致",
          issue_id: "iss-8",
          identifier: "HXIM-8",
          title: "后续异常触发",
          status: "todo",
          priority: "high",
          project_id: "proj-1",
          assignee_type: null,
          assignee_id: null,
        },
      ],
      git_refs: [
        {
          id: "ref-1",
          repoId: "repo-1",
          repoName: "hxim-demo-repo",
          issueId: "iss-1",
          issueKey: "HXIM-5",
          channelId: null,
          attachmentId: null,
          attachmentName: null,
          refType: "FILE",
          refPath: "docs/第五阶段.md",
          branch: "main",
          commitSha: "e61cb3a",
          title: null,
          webUrl: null,
          createdAt: "2026-12-04T00:00:00Z",
        },
      ],
    });
    mocks.listIssues.mockResolvedValue({
      issues: [
        {
          ...sampleIssue,
          id: "iss-99",
          identifier: "HXIM-99",
          title: "新增关联候选任务",
        },
      ],
    });
    mocks.createIssue.mockResolvedValue({
      ...sampleIssue,
      id: "iss-created-1",
      identifier: "HXIM-101",
      title: "新建关联工单",
    });
    mocks.addIssueRelatedLink.mockResolvedValue({ related: [], git_refs: [] });
    mocks.removeIssueRelatedLink.mockResolvedValue({ ok: true });
    mocks.deleteIssueGitRef.mockResolvedValue({ ok: true });
  });

  it("renders blocked_by, related links, custom typed links, and git refs grouped Jira-style", async () => {
    renderPanel();

    expect(await screen.findByText("HXIM-4")).toBeInTheDocument();
    expect(screen.getByText("HXIM-26")).toBeInTheDocument();
    expect(screen.getByText("HXIM-8")).toBeInTheDocument();
    expect(screen.getByText("docs/第五阶段.md")).toBeInTheDocument();
    expect(screen.getByText("被阻塞")).toBeInTheDocument();
    expect(screen.getByText("导致")).toBeInTheDocument();
    expect(screen.getByText("相关")).toBeInTheDocument();
  });

  it("links an existing issue using a custom directional link type", async () => {
    renderPanel();

    fireEvent.click(await screen.findByRole("button", { name: "关联已有工单" }));
    const select = screen.getByLabelText("关联类型");
    fireEvent.change(select, { target: { value: "typed:lt-cause:inward" } });
    fireEvent.click(await screen.findByText("新增关联候选任务"));

    await waitFor(() => {
      expect(mocks.addIssueRelatedLink).toHaveBeenCalledWith("iss-1", "iss-99", {
        link_type_id: "lt-cause",
        direction: "inward",
      });
    });
  });

  it("links an existing issue when clicking the link icon button", async () => {
    renderPanel();

    fireEvent.click(await screen.findByRole("button", { name: "关联已有工单" }));
    fireEvent.click(await screen.findByText("新增关联候选任务"));

    await waitFor(() => {
      expect(mocks.addIssueRelatedLink).toHaveBeenCalledWith("iss-1", "iss-99");
    });
  });

  it("opens create-issue modal seeded with link_relation when clicking the plus icon button", async () => {
    renderPanel();

    fireEvent.click(await screen.findByRole("button", { name: "新建并关联工单" }));

    expect(mocks.openModal).toHaveBeenCalledWith("create-issue", {
      project_id: "proj-1",
      link_relation: {
        source_issue_id: "iss-1",
        source_issue_identifier: "HXIM-5",
        kind: "related",
      },
    });
  });

  it("removes a related link from the main panel", async () => {
    renderPanel();

    const removeBtn = await screen.findByLabelText("移除关联 HXIM-4");
    fireEvent.click(removeBtn);

    await waitFor(() => {
      expect(mocks.removeIssueRelatedLink).toHaveBeenCalledWith("iss-1", "iss-4");
    });
  });
});
