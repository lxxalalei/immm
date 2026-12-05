"use client";

import { useCallback, useMemo } from "react";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import type { UpdateIssueRequest } from "@multica/core/types";
import {
  useBatchDeleteIssues,
  useBatchUpdateIssues,
  useUpdateIssue,
} from "@multica/core/issues/mutations";
import { errorCode } from "@multica/core/api";
import { useModalStore } from "@multica/core/modals";
import {
  type IssueSurfaceActions,
  type IssueSurfaceMutationOptions,
} from "./actions-context";
import type { IssueCreateDefaults } from "./types";
import { useT } from "../../i18n";

export type MoveIssueUpdates = Pick<
  UpdateIssueRequest,
  | "status"
  | "assignee_type"
  | "assignee_id"
  | "position"
  | "stop_previous_assignee_runs"
  | "parent_issue_id"
  | "project_id"
> & {
  before_id: string | null;
  after_id: string | null;
};

export interface IssueSurfaceActionController {
  actions: IssueSurfaceActions;
  openCreateIssue: (defaults?: IssueCreateDefaults) => void;
  moveIssue: (
    issueId: string,
    updates: MoveIssueUpdates,
    onSettled?: () => void,
  ) => void;
}

export function handleWorkflowGateConflict(
  err: unknown,
  code: string | undefined,
  queryClient: QueryClient,
  description = "已在顶部「流程门禁与审批」展开确认栏，并可同步在 HXIM 群聊批复放行",
): boolean {
  if (code !== "plan_gate_required" && code !== "qa_gate_required") {
    return false;
  }
  void queryClient.invalidateQueries({ queryKey: ["rd"] });
  toast.error(
    err instanceof Error && err.message
      ? err.message
      : code === "plan_gate_required"
        ? "需先通过工作流前置确认门禁"
        : "需先通过工作流阶段放行门禁",
    { description },
  );
  return true;
}

export function useIssueSurfaceActions({
  createDefaults,
}: {
  createDefaults: IssueCreateDefaults;
}): IssueSurfaceActionController {
  const { t } = useT("projects");
  const { t: tIssues } = useT("issues");
  const queryClient = useQueryClient();
  const updateIssueMutation = useUpdateIssue();
  const batchUpdateMutation = useBatchUpdateIssues();
  const batchDeleteMutation = useBatchDeleteIssues();

  const updateIssue = useCallback(
    (
      issueId: string,
      updates: Partial<UpdateIssueRequest>,
      options?: IssueSurfaceMutationOptions,
    ) => {
      // Keep UI callbacks observer-scoped; error feedback belongs to the request.
      void updateIssueMutation
        .mutateAsync(
          { id: issueId, ...updates },
          {
            onSuccess: (issue) => options?.onSuccess?.(issue),
            onError: (err) => options?.onError?.(err),
            onSettled: () => options?.onSettled?.(),
          },
        )
        .catch((err: unknown) => {
          const code = errorCode(err);
          if (
            handleWorkflowGateConflict(
              err,
              code,
              queryClient,
              "请在流程门禁确认栏或前往 HXIM 群聊批复放行",
            )
          ) {
            return;
          }
          toast.error(
            code === "revision_conflict"
              ? tIssues(($) => $.revision.conflict)
              : err instanceof Error && err.message
              ? err.message
              : (options?.errorMessage ??
                  t(($) => $.detail.toast_move_issue_failed)),
          );
        });
    },
    [t, tIssues, queryClient, updateIssueMutation],
  );

  const moveIssue = useCallback(
    (
      issueId: string,
      updates: MoveIssueUpdates,
      onSettled?: () => void,
    ) => {
      const { before_id, after_id, ...optimisticUpdates } = updates;
      updateIssueMutation.mutate(
        {
          id: issueId,
          ...optimisticUpdates,
          move_intent: { before_id, after_id },
        },
        {
          onError: (err) => {
            const code = errorCode(err);
            if (
              handleWorkflowGateConflict(
                err,
                code,
                queryClient,
                "请打开任务详情顶部确认栏或前往 HXIM 群聊批复放行",
              )
            ) {
              return;
            }
            toast.error(
              code === "revision_conflict"
                ? tIssues(($) => $.revision.conflict)
                : err instanceof Error && err.message
                ? err.message
                : t(($) => $.detail.toast_move_issue_failed),
            );
          },
          onSettled,
        },
      );
    },
    [t, tIssues, queryClient, updateIssueMutation],
  );

  const openCreateIssue = useCallback(
    (defaults?: IssueCreateDefaults) => {
      useModalStore
        .getState()
        .open("create-issue", { ...createDefaults, ...defaults });
    },
    [createDefaults],
  );

  const actions = useMemo<IssueSurfaceActions>(
    () => ({
      isPending:
        updateIssueMutation.isPending ||
        batchUpdateMutation.isPending ||
        batchDeleteMutation.isPending,
      createIssue: openCreateIssue,
      updateIssue,
      moveIssue: (issueId, updates, options) =>
        updateIssue(issueId, updates, {
          errorMessage: t(($) => $.detail.toast_move_issue_failed),
          ...options,
        }),
      batchUpdate: (issueIds, updates, ops) =>
        batchUpdateMutation.mutateAsync({ ids: issueIds, updates, ...ops }),
      batchDelete: async (issueIds) => {
        await batchDeleteMutation.mutateAsync(issueIds);
      },
    }),
    [
      batchDeleteMutation,
      batchUpdateMutation,
      openCreateIssue,
      t,
      updateIssue,
      updateIssueMutation.isPending,
    ],
  );

  return { actions, openCreateIssue, moveIssue };
}
