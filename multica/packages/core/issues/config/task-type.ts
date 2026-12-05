import type { IssueMetadata, IssueTaskType } from "../../types";

export const TASK_TYPE_ORDER: readonly IssueTaskType[] = [
  "task",
  "requirement",
  "bug",
  "subtask",
  "ops",
];

export const TASK_TYPE_CONFIG: Record<
  IssueTaskType,
  { label: string; color: string; bg: string }
> = {
  task: {
    label: "任务",
    color: "text-blue-600 dark:text-blue-400",
    bg: "bg-blue-500/12",
  },
  requirement: {
    label: "需求",
    color: "text-emerald-600 dark:text-emerald-400",
    bg: "bg-emerald-500/12",
  },
  bug: {
    label: "缺陷",
    color: "text-red-600 dark:text-red-400",
    bg: "bg-red-500/12",
  },
  subtask: {
    label: "子任务",
    color: "text-sky-600 dark:text-sky-400",
    bg: "bg-sky-500/12",
  },
  ops: {
    label: "事务/审批",
    color: "text-amber-600 dark:text-amber-400",
    bg: "bg-amber-500/12",
  },
};

export function normalizeIssueTaskType(
  raw: unknown,
): IssueTaskType | null {
  if (typeof raw !== "string") return null;
  switch (raw.trim().toLowerCase()) {
    case "task":
      return "task";
    case "requirement":
    case "story":
    case "feature":
    case "epic":
      return "requirement";
    case "bug":
    case "defect":
    case "incident":
      return "bug";
    case "subtask":
    case "sub_task":
      return "subtask";
    case "ops":
    case "approval":
    case "ticket":
      return "ops";
    default:
      return null;
  }
}

export function resolveIssueTaskType(issue: {
  metadata?: IssueMetadata | null;
  parent_issue_id?: string | null;
}): IssueTaskType {
  const explicit = normalizeIssueTaskType(issue.metadata?.task_type);
  if (explicit) return explicit;
  const legacyJira = normalizeIssueTaskType(issue.metadata?.jira_type);
  if (legacyJira) return legacyJira;
  if (issue.parent_issue_id) return "subtask";
  return "task";
}
