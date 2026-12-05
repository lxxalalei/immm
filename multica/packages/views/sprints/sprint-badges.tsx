"use client";

import type { ExternalTaskLink, IssueRdStateDTO } from "@multica/core/api";
import {
  formatProjectIssueKey,
  issueJiraType,
  issueStoryPoints,
} from "@multica/core/sprints";
import type { Issue } from "@multica/core/types";
import { cn } from "@multica/ui/lib/utils";

export function IssueAgileTypeBadge(_props: {
  type: string | null | undefined;
  className?: string;
}) {
  return null;
}

export function IssueExternalExecutionBadge({
  link,
  compact = false,
  className,
}: {
  link: ExternalTaskLink | undefined;
  compact?: boolean;
  className?: string;
}) {
  if (!link) return null;

  if (link.execution_status === "running") {
    return (
      <span
        className={cn(
          "inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-[11px] font-medium text-sky-600 dark:text-sky-400",
          className,
        )}
        title={`Agent ${link.agent_name} 执行中`}
      >
        <span className="size-1.5 animate-pulse rounded-full bg-sky-500" />
        <span>{compact ? "执行中" : "Agent 执行中"}</span>
      </span>
    );
  }

  if (link.approval_status === "pending_approval") {
    return (
      <span
        className={cn(
          "inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-[11px] font-medium text-amber-600 dark:text-amber-400",
          className,
        )}
        title={`等待 ${link.hxim_channel_name || "HXIM"} 群内审批`}
      >
        <span className="size-1.5 rounded-full bg-amber-500" />
        <span>{compact ? "待审批" : "待 HXIM 审批"}</span>
      </span>
    );
  }

  if (link.approval_status === "approved") {
    return (
      <span
        className={cn(
          "inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-[11px] font-medium text-muted-foreground",
          className,
        )}
        title={link.resolved_by ? `已由 ${link.resolved_by} 批准` : "已批准确认"}
      >
        <span className="size-1.5 rounded-full bg-emerald-500" />
        <span>已批准</span>
      </span>
    );
  }

  if (link.approval_status === "rejected" || link.execution_status === "failed") {
    return (
      <span
        className={cn(
          "inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-[11px] font-medium text-rose-600 dark:text-rose-400",
          className,
        )}
      >
        <span className="size-1.5 rounded-full bg-rose-500" />
        <span>{link.approval_status === "rejected" ? "已驳回" : "失败"}</span>
      </span>
    );
  }

  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-[11px] text-muted-foreground",
        className,
      )}
    >
      <span className="size-1.5 rounded-full bg-muted-foreground/60" />
      <span>已完成</span>
    </span>
  );
}

export function UnifiedCardAgileChips({
  issue,
  link,
  rdState,
}: {
  issue: Pick<Issue, "metadata">;
  link?: ExternalTaskLink;
  rdState?: IssueRdStateDTO;
}) {
  const storyPoints = issueStoryPoints(issue);
  const gateText =
    rdState?.plan_gate_status === "pending_approval" || rdState?.pipeline_stage === "awaiting_dev_gate"
      ? { label: rdState?.gate_label || "待确认", tone: "amber" as const }
      : rdState?.qa_gate_status === "ready_for_release" ||
          rdState?.qa_gate_status === "pending_verification" ||
          rdState?.pipeline_stage === "awaiting_qa_gate"
        ? { label: rdState?.gate_label || "待放行", tone: "amber" as const }
        : rdState?.plan_gate_status === "rejected" || rdState?.qa_gate_status === "rejected"
          ? { label: "已打回", tone: "rose" as const }
          : null;

  if (storyPoints === null && !link && !gateText) return null;

  return (
    <>
      {storyPoints !== null && (
        <span
          className="inline-flex shrink-0 items-center font-mono text-micro font-medium tabular-nums text-muted-foreground"
          title={`故事点：${storyPoints}`}
        >
          {storyPoints} SP
        </span>
      )}
      {gateText && (
        <span
          className={cn(
            "inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-[11px] font-medium",
            gateText.tone === "amber"
              ? "text-amber-600 dark:text-amber-400"
              : "text-rose-600 dark:text-rose-400",
          )}
        >
          <span
            className={cn(
              "size-1.5 rounded-full",
              gateText.tone === "amber" ? "bg-amber-500" : "bg-rose-500",
            )}
          />
          <span>{gateText.label}</span>
        </span>
      )}
      {link && <IssueExternalExecutionBadge link={link} compact />}
    </>
  );
}

export function displayIssueKey(
  issue: Pick<Issue, "identifier" | "project_id"> & { number?: number | null },
  projectCodeMap?: Map<string, string>,
): string {
  return formatProjectIssueKey(issue, projectCodeMap);
}

export function displayIssueType(
  issue: Pick<Issue, "metadata">,
): string | null {
  return issueJiraType(issue);
}
