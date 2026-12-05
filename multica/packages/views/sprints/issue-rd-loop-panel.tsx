"use client";

import { useState } from "react";
import { useWorkspaceId } from "@multica/core/hooks";
import type { QaCheckItem } from "@multica/core/api";
import {
  useIssueRdState,
  useRdLoopMutations,
} from "@multica/core/sprints";
import type { Issue } from "@multica/core/types";
import { Button } from "@multica/ui/components/ui/button";
import { cn } from "@multica/ui/lib/utils";
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  ShieldCheck,
} from "@multica/ui/icons";
import { toast } from "sonner";

function CheckStatusIcon({ status }: { status: QaCheckItem["status"] }) {
  if (status === "passed") {
    return <CheckCircle2 className="size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />;
  }
  if (status === "failed") {
    return <AlertCircle className="size-3.5 shrink-0 text-rose-600 dark:text-rose-400" />;
  }
  return <Clock className="size-3.5 shrink-0 text-amber-600 dark:text-amber-400" />;
}

/**
 * Contextual inline approval bar shown on an issue ONLY while a configured
 * workflow step gate is actively awaiting confirmation or was rejected.
 * Returns null for all normal, idle, non-gated, or already-approved tasks.
 */
export function IssueRdLoopPanel({
  issue,
  readOnly = false,
}: {
  issue: Issue;
  readOnly?: boolean;
}) {
  const wsId = useWorkspaceId();
  const { data: rdResp } = useIssueRdState(wsId, issue.id);
  const { decidePlanGate, decideQaGate } = useRdLoopMutations(wsId);

  const [rejecting, setRejecting] = useState(false);
  const [rejectNote, setRejectNote] = useState("");

  const state = rdResp?.state ?? null;
  const needsPlanConfirm = state?.plan_gate_status === "pending_approval";
  const needsQaConfirm =
    state?.qa_gate_status === "ready_for_release" ||
    state?.qa_gate_status === "pending_verification" ||
    state?.pipeline_stage === "awaiting_qa_gate";
  const isRejected =
    state?.plan_gate_status === "rejected" ||
    state?.qa_gate_status === "rejected";

  if (!state || (!needsPlanConfirm && !needsQaConfirm && !isRejected)) {
    return null;
  }

  const isBusy = decidePlanGate.isPending || decideQaGate.isPending;
  const isQaPhase = needsQaConfirm || state.qa_gate_status === "rejected";
  const gateTitle =
    state.gate_label ||
    (isQaPhase ? "阶段放行确认" : "执行前确认");
  const summaryText = isQaPhase ? state.qa_summary : state.plan_summary;
  const rejectionReason =
    state.plan_gate_status === "rejected" ? state.plan_note : state.qa_note;

  const handleDecision = async (decision: "approved" | "rejected") => {
    try {
      const mutate = isQaPhase ? decideQaGate : decidePlanGate;
      await mutate.mutateAsync({
        issueId: issue.id,
        decision,
        note: decision === "rejected" ? rejectNote.trim() || undefined : undefined,
        source_system: "multica",
      });
      setRejecting(false);
      setRejectNote("");
      toast.success(
        decision === "approved"
          ? `已确认「${gateTitle}」，任务已继续流转`
          : "已打回补充",
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "操作失败");
    }
  };

  return (
    <div
      data-testid="issue-rd-loop-panel"
      className={cn(
        "rounded-lg border text-xs",
        isRejected && !needsPlanConfirm && !needsQaConfirm
          ? "border-rose-500/30 bg-rose-500/[0.04]"
          : "border-amber-500/35 bg-amber-500/[0.05]",
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <ShieldCheck
            className={cn(
              "size-4 shrink-0",
              isRejected && !needsPlanConfirm && !needsQaConfirm
                ? "text-rose-600 dark:text-rose-400"
                : "text-amber-600 dark:text-amber-400",
            )}
          />
          <div className="min-w-0 flex-1">
            <div className="font-medium text-foreground">
              {isRejected && !needsPlanConfirm && !needsQaConfirm
                ? `已打回修改 · ${gateTitle}`
                : `待人工确认 · ${gateTitle}`}
            </div>
            {(rejectionReason || summaryText) && (
              <p className="mt-0.5 line-clamp-2 text-[11px] text-muted-foreground">
                {rejectionReason || summaryText}
              </p>
            )}
          </div>
        </div>

        {!readOnly && (needsPlanConfirm || needsQaConfirm) && (
          <div className="flex shrink-0 items-center gap-1.5">
            <Button
              size="xs"
              variant="outline"
              disabled={isBusy}
              onClick={() => setRejecting((prev) => !prev)}
              className="h-6 px-2 text-[11px]"
            >
              打回
            </Button>
            <Button
              size="xs"
              disabled={isBusy}
              onClick={() => void handleDecision("approved")}
              className="h-6 px-2.5 text-[11px]"
            >
              批准继续
            </Button>
          </div>
        )}
      </div>

      {rejecting && !readOnly && (
        <div className="flex items-center gap-2 border-t border-border/60 bg-background/80 px-3 py-2">
          <input
            type="text"
            value={rejectNote}
            onChange={(e) => setRejectNote(e.target.value)}
            placeholder="填写打回或修改意见..."
            className="h-7 flex-1 rounded border border-border bg-background px-2 text-xs text-foreground outline-none focus:border-ring"
          />
          <Button
            size="xs"
            variant="ghost"
            onClick={() => {
              setRejecting(false);
              setRejectNote("");
            }}
            className="h-7 px-2 text-[11px]"
          >
            取消
          </Button>
          <Button
            size="xs"
            variant="destructive"
            disabled={isBusy}
            onClick={() => void handleDecision("rejected")}
            className="h-7 px-2.5 text-[11px]"
          >
            确认打回
          </Button>
        </div>
      )}

      {state.qa_checks.length > 0 && (
        <div className="space-y-1 border-t border-border/50 px-3 py-2">
          {state.qa_checks.map((chk) => (
            <div key={chk.key} className="flex items-center justify-between gap-2 text-[11px]">
              <span className="inline-flex min-w-0 items-center gap-1.5 text-foreground">
                <CheckStatusIcon status={chk.status} />
                <span className="truncate">{chk.label}</span>
              </span>
              {chk.detail && (
                <span className="shrink-0 text-[10px] text-muted-foreground">
                  {chk.detail}
                </span>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
