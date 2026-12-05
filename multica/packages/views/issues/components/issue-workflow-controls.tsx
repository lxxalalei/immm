"use client";

import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, Loader2, Play, RotateCcw, Undo2 } from "@multica/ui/icons";
import { toast } from "sonner";
import { api, clientErrorMessage } from "@multica/core/api";
import { useWorkspaceId } from "@multica/core/hooks";
import { useIssueStatuses } from "@multica/core/issue-statuses/hooks";
import { issueKeys, issueTasksOptions } from "@multica/core/issues/queries";
import {
  isStepManualExecution,
  stepHandsOff,
  useProjectWorkflow,
  workflowAllowedNextKeys,
  workflowNextStatus,
  workflowStep,
} from "@multica/core/issue-workflows";
import type { Issue, IssueStatus, UpdateIssueRequest } from "@multica/core/types";
import { cn } from "@multica/ui/lib/utils";
import { PropRow } from "../../common/prop-row";
import { WorkflowHandoffConfirmDialog } from "../../workflows/handoff-confirm-dialog";
import { useStatusLabel } from "../utils/status-label";

interface IssueWorkflowControlsProps {
  issue: Issue;
  onUpdate: (updates: Partial<UpdateIssueRequest>) => void;
  readOnly?: boolean;
}

/**
 * Separates HiFox-style task workflow transitions (`next` / `back` / `resume`)
 * from orthogonal agent execution state (`idle` / `queued` / `running` + manual
 * run trigger) inside the IssueDetail properties sidebar.
 */
export function IssueWorkflowControls({
  issue,
  onUpdate,
  readOnly = false,
}: IssueWorkflowControlsProps) {
  const wsId = useWorkspaceId();
  const qc = useQueryClient();
  const catalog = useIssueStatuses(wsId);
  const labelOf = useStatusLabel(wsId);
  const workflow = useProjectWorkflow(wsId, issue.project_id);
  const { data: tasks = [] } = useQuery(issueTasksOptions(issue.id));

  const [pendingStatus, setPendingStatus] = useState<IssueStatus | null>(null);
  const [runningTrigger, setRunningTrigger] = useState(false);

  const currentStep = useMemo(
    () => (workflow ? workflowStep(workflow, issue.status) : undefined),
    [workflow, issue.status],
  );
  const allowedNext = useMemo(
    () => (workflow ? workflowAllowedNextKeys(workflow, issue.status) : null),
    [workflow, issue.status],
  );

  const blockedFromStatus =
    issue.status === "blocked" && typeof issue.metadata?.blocked_from_status === "string"
      ? issue.metadata.blocked_from_status
      : null;

  const nextStatus = useMemo(() => {
    if (!workflow || !currentStep) return "";
    const explicit = currentStep.next_status_key ?? "";
    if (explicit && (!allowedNext || allowedNext.has(explicit))) return explicit;
    if (!workflow.is_default) {
      const fallback = workflowNextStatus(workflow, issue.status, catalog.categoryOf);
      if (fallback && (!allowedNext || allowedNext.has(fallback))) return fallback;
    }
    return "";
  }, [workflow, currentStep, allowedNext, issue.status, catalog.categoryOf]);

  const backStatus = useMemo(() => {
    if (!currentStep?.back_status_key) return "";
    if (allowedNext && !allowedNext.has(currentStep.back_status_key)) return "";
    return currentStep.back_status_key;
  }, [currentStep, allowedNext]);

  const { runningCount, queuedCount } = useMemo(() => {
    let running = 0;
    let queued = 0;
    for (const task of tasks) {
      if (task.status === "running") running++;
      else if (
        task.status === "queued" ||
        task.status === "dispatched" ||
        task.status === "waiting_local_directory"
      ) {
        queued++;
      }
    }
    return { runningCount: running, queuedCount: queued };
  }, [tasks]);

  const isAgentAssignee =
    issue.assignee_type === "agent" || issue.assignee_type === "squad";
  const currentCategory = catalog.categoryOf(issue.status);
  const isTerminal = currentCategory === "done" || currentCategory === "closed";
  const isManualStep = isStepManualExecution(currentStep);

  const showTransitionRow =
    !readOnly && Boolean(blockedFromStatus || nextStatus || backStatus);
  const showExecutionRow =
    isAgentAssignee || runningCount > 0 || queuedCount > 0 || isManualStep;

  if (!showTransitionRow && !showExecutionRow) return null;

  const requestStatusChange = (target: string) => {
    if (!target || target === issue.status) return;
    if (workflow && stepHandsOff(workflowStep(workflow, target))) {
      setPendingStatus(target);
      return;
    }
    onUpdate({ status: target });
  };

  const triggerAgentRun = async () => {
    if (runningTrigger) return;
    setRunningTrigger(true);
    try {
      await api.rerunIssue(issue.id);
      toast.success("已加入智能体执行队列");
      void qc.invalidateQueries({ queryKey: issueKeys.tasks(issue.id) });
    } catch (err) {
      toast.error(clientErrorMessage(err) ?? "触发执行失败");
    } finally {
      setRunningTrigger(false);
    }
  };

  const executionMeta = (() => {
    if (runningCount > 0) {
      return {
        label: runningCount > 1 ? `运行中 (${runningCount})` : "运行中",
        dotClass: "bg-emerald-500 animate-pulse",
        textClass: "text-emerald-600 dark:text-emerald-400",
      };
    }
    if (queuedCount > 0) {
      return {
        label: queuedCount > 1 ? `排队中 (${queuedCount})` : "排队中",
        dotClass: "bg-amber-500",
        textClass: "text-amber-600 dark:text-amber-400",
      };
    }
    if (issue.status === "blocked") {
      return {
        label: "已暂停",
        dotClass: "bg-rose-500",
        textClass: "text-rose-600 dark:text-rose-400",
      };
    }
    if (isManualStep) {
      return {
        label: "待手动触发",
        dotClass: "bg-sky-500",
        textClass: "text-sky-600 dark:text-sky-400",
      };
    }
    return {
      label: "空闲",
      dotClass: "bg-muted-foreground/50",
      textClass: "text-muted-foreground",
    };
  })();

  const canManualTrigger =
    !readOnly &&
    isAgentAssignee &&
    !isTerminal &&
    issue.status !== "blocked" &&
    runningCount === 0 &&
    queuedCount === 0;

  return (
    <>
      {showTransitionRow && (
        <PropRow interactive={false} label="流转">
          <div className="flex flex-wrap items-center gap-1.5 py-0.5">
            {blockedFromStatus && (
              <button
                type="button"
                onClick={() => requestStatusChange(blockedFromStatus)}
                className="inline-flex items-center gap-1 rounded-md border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-700 transition-colors hover:bg-emerald-500/20 dark:text-emerald-300"
              >
                <RotateCcw aria-hidden className="size-3 shrink-0" />
                <span>恢复至 {labelOf(blockedFromStatus)}</span>
              </button>
            )}
            {nextStatus && !blockedFromStatus && (
              <button
                type="button"
                onClick={() => requestStatusChange(nextStatus)}
                className="inline-flex items-center gap-1 rounded-md border border-border bg-accent/70 px-2 py-0.5 text-[11px] font-medium text-foreground transition-colors hover:bg-accent"
              >
                <span>推进至 {labelOf(nextStatus)}</span>
                <ArrowRight aria-hidden className="size-3 shrink-0 text-muted-foreground" />
              </button>
            )}
            {backStatus && (
              <button
                type="button"
                onClick={() => requestStatusChange(backStatus)}
                className="inline-flex items-center gap-1 rounded-md border border-border/70 px-2 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                <Undo2 aria-hidden className="size-3 shrink-0" />
                <span>退回 {labelOf(backStatus)}</span>
              </button>
            )}
          </div>
        </PropRow>
      )}
      {showExecutionRow && (
        <PropRow interactive={false} label="执行状态">
          <div className="flex min-w-0 flex-1 items-center justify-between gap-2">
            <span className={cn("inline-flex items-center gap-1.5 truncate text-caption font-medium", executionMeta.textClass)}>
              <span className={cn("size-1.5 shrink-0 rounded-full", executionMeta.dotClass)} />
              <span className="truncate">{executionMeta.label}</span>
            </span>
            {canManualTrigger && (
              <button
                type="button"
                disabled={runningTrigger}
                onClick={() => void triggerAgentRun()}
                className="inline-flex shrink-0 items-center gap-1 rounded-md border border-border bg-background px-2 py-0.5 text-[11px] font-medium text-foreground transition-colors hover:bg-accent disabled:opacity-50"
              >
                {runningTrigger ? (
                  <Loader2 aria-hidden className="size-3 animate-spin" />
                ) : (
                  <Play aria-hidden className="size-3" />
                )}
                <span>运行</span>
              </button>
            )}
          </div>
        </PropRow>
      )}
      {workflow && (
        <WorkflowHandoffConfirmDialog
          issue={pendingStatus ? issue : null}
          toStatus={pendingStatus ?? ""}
          onCancel={() => setPendingStatus(null)}
          onConfirm={({ stopPreviousRuns }) => {
            const next = pendingStatus;
            setPendingStatus(null);
            if (next) {
              onUpdate({
                status: next,
                ...(stopPreviousRuns ? { stop_previous_assignee_runs: true } : {}),
              });
            }
          }}
        />
      )}
    </>
  );
}
