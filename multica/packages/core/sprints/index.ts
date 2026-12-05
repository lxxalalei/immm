import { useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  api,
  type ExternalTaskLink,
  type ListSprintsResponse,
  type Sprint,
  type SprintStatus,
} from "../api";
import { issueKeys } from "../issues/queries";
import { projectKeys } from "../projects/queries";
import type { Issue } from "../types";

export const sprintKeys = {
  all: (wsId: string) => ["sprints", wsId] as const,
  list: (wsId: string, projectId?: string) =>
    ["sprints", wsId, projectId ?? "all"] as const,
};

export const externalLinksKeys = {
  all: (wsId: string) => ["external-links", wsId] as const,
};

const EMPTY_SPRINTS_RESPONSE: ListSprintsResponse = {
  sprints: [],
  assignments: {},
  project_bindings: [],
  wip_limits: {},
};

const EMPTY_LINKS: ExternalTaskLink[] = [];

export function useSprintsData(wsId: string | undefined, projectId?: string) {
  const canQuery =
    typeof wsId === "string" &&
    wsId.length > 0 &&
    typeof api?.listSprints === "function";

  const query = useQuery({
    queryKey: sprintKeys.list(wsId ?? "", projectId),
    queryFn: () => api.listSprints(projectId),
    enabled: canQuery,
    staleTime: 10_000,
    refetchInterval: 20_000,
  });

  const raw = query.data ?? EMPTY_SPRINTS_RESPONSE;
  const sprints = Array.isArray(raw.sprints)
    ? raw.sprints
    : EMPTY_SPRINTS_RESPONSE.sprints;
  const assignments = raw.assignments ?? EMPTY_SPRINTS_RESPONSE.assignments;
  const projectBindings = Array.isArray(raw.project_bindings)
    ? raw.project_bindings
    : EMPTY_SPRINTS_RESPONSE.project_bindings;
  const wipLimits = raw.wip_limits ?? EMPTY_SPRINTS_RESPONSE.wip_limits;

  const activeSprint = useMemo(
    () => sprints.find((s) => s.status === "active") ?? null,
    [sprints],
  );

  return {
    ...query,
    sprints,
    activeSprint,
    assignments,
    projectBindings,
    wipLimits,
  };
}

export function useExternalTaskLinksMap(wsId: string | undefined) {
  const canQuery =
    typeof wsId === "string" &&
    wsId.length > 0 &&
    typeof api?.listExternalTaskLinks === "function";

  const query = useQuery({
    queryKey: externalLinksKeys.all(wsId ?? ""),
    queryFn: () => api.listExternalTaskLinks(),
    enabled: canQuery,
    staleTime: 4_000,
    refetchInterval: 5_000,
  });

  const links = Array.isArray(query.data?.links) ? query.data.links : EMPTY_LINKS;

  return useMemo(() => {
    const byJiraKey = new Map<string, ExternalTaskLink>();
    const activeKeys = new Set<string>();
    const bySessionId = new Map<string, ExternalTaskLink>();
    let runningOrPendingCount = 0;

    for (const link of links) {
      if (link.session_id && !bySessionId.has(link.session_id)) {
        bySessionId.set(link.session_id, link);
      }
      const key = (link.jira_issue_key ?? "").trim().toUpperCase();
      if (!key) continue;
      if (!byJiraKey.has(key)) {
        byJiraKey.set(key, link);
      }
      if (
        link.execution_status === "running" ||
        link.approval_status === "pending_approval"
      ) {
        if (!activeKeys.has(key)) {
          activeKeys.add(key);
          runningOrPendingCount += 1;
        }
      }
    }

    return {
      isLoading: query.isLoading,
      links,
      byJiraKey,
      bySessionId,
      activeKeys,
      runningOrPendingCount,
      forIssue: (issue: Pick<Issue, "metadata"> | null | undefined) => {
        const key = issueJiraKey(issue);
        return key ? byJiraKey.get(key) : undefined;
      },
      isActiveOrPendingIssue: (issue: Pick<Issue, "metadata"> | null | undefined) => {
        const key = issueJiraKey(issue);
        return key ? activeKeys.has(key) : false;
      },
    };
  }, [links, query.isLoading]);
}

export function useSprintMutations(wsId: string | undefined) {
  const qc = useQueryClient();

  const invalidateAll = () => {
    if (!wsId) return;
    void qc.invalidateQueries({ queryKey: sprintKeys.all(wsId) });
    void qc.invalidateQueries({ queryKey: issueKeys.all(wsId) });
    void qc.invalidateQueries({ queryKey: projectKeys.all(wsId) });
  };

  const createSprint = useMutation({
    mutationFn: (data: {
      project_id?: string | null;
      name?: string;
      goal?: string | null;
      status?: SprintStatus;
      start_date?: string | null;
      end_date?: string | null;
    }) => api.createSprint(data),
    onSuccess: invalidateAll,
  });

  const updateSprint = useMutation({
    mutationFn: ({
      sprintId,
      data,
    }: {
      sprintId: string;
      data: {
        name?: string;
        goal?: string | null;
        status?: SprintStatus;
        start_date?: string | null;
        end_date?: string | null;
        move_incomplete_to?: string | null;
      };
    }) => api.updateSprint(sprintId, data),
    onSuccess: invalidateAll,
  });

  const deleteSprint = useMutation({
    mutationFn: (sprintId: string) => api.deleteSprint(sprintId),
    onSuccess: invalidateAll,
  });

  const assignIssueSprint = useMutation({
    mutationFn: (data: { issue_id: string; sprint_id: string | null; rank?: number }) =>
      api.assignIssueSprint(data),
    onSuccess: invalidateAll,
  });

  const updateIssueAgile = useMutation({
    mutationFn: ({
      issueId,
      data,
    }: {
      issueId: string;
      data: { story_points?: number | null; jira_type?: string; sprint_id?: string | null };
    }) => api.updateIssueAgile(issueId, data),
    onSuccess: invalidateAll,
  });

  const syncJira = useMutation({
    mutationFn: () => api.importFromJira(),
    onSuccess: invalidateAll,
  });

  return {
    createSprint,
    updateSprint,
    deleteSprint,
    assignIssueSprint,
    updateIssueAgile,
    syncJira,
  };
}

export function useProjectCodeMap(wsId: string | undefined) {
  const { projectBindings } = useSprintsData(wsId);
  return useMemo(() => {
    const map = new Map<string, string>();
    for (const b of projectBindings) {
      const code = (b.jira_project_key ?? "").trim().toUpperCase();
      if (b.project_id && code) {
        map.set(b.project_id, code);
      }
    }
    return map;
  }, [projectBindings]);
}

export function formatProjectIssueKey(
  issue: Pick<Issue, "identifier" | "project_id"> & { number?: number | null },
  projectCodeMap?: Map<string, string>,
): string {
  if (
    projectCodeMap &&
    issue.project_id &&
    typeof issue.number === "number" &&
    issue.number > 0
  ) {
    const code = projectCodeMap.get(issue.project_id);
    if (code) return `${code}-${issue.number}`;
  }
  return issue.identifier;
}

export function issueJiraKey(issue: Pick<Issue, "metadata"> | null | undefined): string | null {
  const raw = issue?.metadata?.jira_key;
  if (typeof raw === "string" && raw.trim()) {
    return raw.trim().toUpperCase();
  }
  return null;
}

export function issueJiraType(issue: Pick<Issue, "metadata"> | null | undefined): string | null {
  const raw = issue?.metadata?.jira_type;
  if (typeof raw === "string" && raw.trim()) {
    return raw.trim().toUpperCase();
  }
  return null;
}

export function issueStoryPoints(issue: Pick<Issue, "metadata"> | null | undefined): number | null {
  const raw = issue?.metadata?.story_points;
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  return null;
}

export function issueSprintId(
  issue: Pick<Issue, "id" | "metadata"> | null | undefined,
  assignments?: Record<string, string>,
): string | null {
  if (!issue) return null;
  if (assignments && Object.prototype.hasOwnProperty.call(assignments, issue.id)) {
    return assignments[issue.id] || null;
  }
  const raw = issue.metadata?.sprint_id;
  return typeof raw === "string" && raw.trim() ? raw.trim() : null;
}

export function issueSprintName(issue: Pick<Issue, "metadata"> | null | undefined): string | null {
  const raw = issue?.metadata?.sprint_name;
  return typeof raw === "string" && raw.trim() ? raw.trim() : null;
}

export function issueJiraParentTitle(issue: Pick<Issue, "metadata"> | null | undefined): string | null {
  const raw = issue?.metadata?.jira_parent_title;
  return typeof raw === "string" && raw.trim() ? raw.trim() : null;
}

export function issueJiraAssigneeName(issue: Pick<Issue, "metadata"> | null | undefined): string | null {
  const raw = issue?.metadata?.jira_assignee_name;
  return typeof raw === "string" && raw.trim() ? raw.trim() : null;
}

export function computeSprintRemainingDays(sprint: Pick<Sprint, "end_date"> | null | undefined): number | null {
  if (!sprint?.end_date) return null;
  const end = new Date(`${sprint.end_date.slice(0, 10)}T23:59:59`);
  if (Number.isNaN(end.getTime())) return null;
  return Math.max(0, Math.ceil((end.getTime() - Date.now()) / (1000 * 60 * 60 * 24)));
}

export const rdKeys = {
  all: (wsId: string) => ["rd", wsId] as const,
  overview: (wsId: string) => ["rd", wsId, "overview"] as const,
  issue: (wsId: string, issueId: string) => ["rd", wsId, "issue", issueId] as const,
};

export function useMonitorOverview(wsId: string | undefined) {
  const canQuery =
    typeof wsId === "string" &&
    wsId.length > 0 &&
    typeof api?.getMonitorOverview === "function";

  return useQuery({
    queryKey: rdKeys.overview(wsId ?? ""),
    queryFn: () => api.getMonitorOverview(),
    enabled: canQuery,
    staleTime: 4_000,
    refetchInterval: 5_000,
  });
}

export function useIssueRdState(wsId: string | undefined, issueId: string | undefined) {
  const canQuery =
    typeof wsId === "string" &&
    wsId.length > 0 &&
    typeof issueId === "string" &&
    issueId.length > 0 &&
    typeof api?.getIssueRdState === "function";

  return useQuery({
    queryKey: rdKeys.issue(wsId ?? "", issueId ?? ""),
    queryFn: () => api.getIssueRdState(issueId!),
    enabled: canQuery,
    staleTime: 4_000,
    refetchInterval: 6_000,
  });
}

export function useRdLoopMutations(wsId: string | undefined) {
  const qc = useQueryClient();

  const invalidate = (issueId?: string) => {
    if (!wsId) return;
    void qc.invalidateQueries({ queryKey: rdKeys.all(wsId) });
    if (issueId) {
      void qc.invalidateQueries({ queryKey: rdKeys.issue(wsId, issueId) });
    }
    void qc.invalidateQueries({ queryKey: issueKeys.all(wsId) });
    void qc.invalidateQueries({ queryKey: sprintKeys.all(wsId) });
    void qc.invalidateQueries({ queryKey: projectKeys.all(wsId) });
  };

  const submitPlanGate = useMutation({
    mutationFn: ({
      issueId,
      ...data
    }: {
      issueId: string;
      plan_summary?: string;
      plan_files?: string[];
      worktree_branch?: string;
      channel_id?: string;
      notify_hxim?: boolean;
    }) => api.submitIssuePlanGate(issueId, data),
    onSuccess: (_res, vars) => invalidate(vars.issueId),
  });

  const decidePlanGate = useMutation({
    mutationFn: ({
      issueId,
      ...data
    }: {
      issueId: string;
      decision: "approved" | "rejected";
      actor_name?: string;
      note?: string;
      source_system?: string;
    }) => api.decideIssuePlanGate(issueId, data),
    onSuccess: (_res, vars) => invalidate(vars.issueId),
  });

  const runQaPipeline = useMutation({
    mutationFn: ({
      issueId,
      ...data
    }: {
      issueId: string;
      summary?: string;
      trigger_agents?: boolean;
      mark_verified?: boolean;
      notify_hxim?: boolean;
    }) => api.runIssueQaPipeline(issueId, data),
    onSuccess: (_res, vars) => invalidate(vars.issueId),
  });

  const decideQaGate = useMutation({
    mutationFn: ({
      issueId,
      ...data
    }: {
      issueId: string;
      decision: "approved" | "rejected";
      actor_name?: string;
      note?: string;
      source_system?: string;
    }) => api.decideIssueQaGate(issueId, data),
    onSuccess: (_res, vars) => invalidate(vars.issueId),
  });

  const updateRdConfig = useMutation({
    mutationFn: ({
      issueId,
      ...data
    }: {
      issueId: string;
      preferred_runtime_id?: string;
      worktree_branch?: string;
      plan_gate_enabled?: boolean;
      qa_gate_enabled?: boolean;
      hxim_channel_id?: string;
      apply_to_agent?: boolean;
    }) => api.updateIssueRdConfig(issueId, data),
    onSuccess: (_res, vars) => invalidate(vars.issueId),
  });

  const bootstrapPipeline = useMutation({
    mutationFn: (data?: {
      preset?: "delivery" | "content";
      bind_unassigned?: boolean;
    }) => api.bootstrapMonitorPipeline(data),
    onSuccess: () => invalidate(),
  });

  const createCiTriage = useMutation({
    mutationFn: (data: {
      project_key?: string;
      title: string;
      log_tail: string;
      branch?: string;
      command?: string;
    }) => api.createCiTriageIssue(data),
    onSuccess: () => invalidate(),
  });

  return {
    submitPlanGate,
    decidePlanGate,
    runQaPipeline,
    decideQaGate,
    updateRdConfig,
    bootstrapPipeline,
    createCiTriage,
  };
}
