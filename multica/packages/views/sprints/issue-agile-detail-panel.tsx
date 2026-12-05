"use client";

import { useState } from "react";
import { useWorkspaceId } from "@multica/core/hooks";
import { useWorkspacePaths } from "@multica/core/paths";
import {
  issueJiraAssigneeName,
  issueJiraParentTitle,
  issueSprintId,
  issueStoryPoints,
  useExternalTaskLinksMap,
  useIssueRdState,
  useSprintMutations,
  useSprintsData,
} from "@multica/core/sprints";
import type { Issue } from "@multica/core/types";
import { Button } from "@multica/ui/components/ui/button";
import {
  Bot,
  ExternalLink,
  Layers,
  MessageSquare,
} from "@multica/ui/icons";
import { toast } from "sonner";
import { PropRow } from "../common/prop-row";
import { useOptionalNavigation } from "../navigation";
import { IssueExternalExecutionBadge } from "./sprint-badges";
import { IssueRdLoopPanel } from "./issue-rd-loop-panel";

const STORY_POINT_PRESETS = ["", "1", "2", "3", "5", "8", "13"];

function useIssueAgileControls(issue: Issue) {
  const wsId = useWorkspaceId();
  const { sprints, assignments } = useSprintsData(wsId, issue.project_id ?? undefined);
  const { assignIssueSprint, updateIssueAgile } = useSprintMutations(wsId);
  const currentSprintId = issueSprintId(issue, assignments) ?? "";
  const sp = issueStoryPoints(issue);
  const [spDraft, setSpDraft] = useState(sp !== null ? String(sp) : "");

  const handleSprintChange = async (nextSprintId: string) => {
    try {
      await assignIssueSprint.mutateAsync({
        issue_id: issue.id,
        sprint_id: nextSprintId || null,
      });
      toast.success(nextSprintId ? "已更新所属迭代" : "已移回 Backlog 待办池");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "更新迭代失败");
    }
  };

  const handleStoryPointsChange = async (val: string) => {
    setSpDraft(val);
    const parsed = val.trim() === "" ? null : Number(val);
    if (parsed !== null && !Number.isFinite(parsed)) return;
    try {
      await updateIssueAgile.mutateAsync({
        issueId: issue.id,
        data: { story_points: parsed },
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "更新故事点失败");
    }
  };

  return {
    sprints,
    currentSprintId,
    sp,
    spDraft,
    handleSprintChange,
    handleStoryPointsChange,
  };
}

export function IssueExternalExecutionBanner({
  issue,
  isPeek = false,
  readOnly = false,
}: {
  issue: Issue;
  isPeek?: boolean;
  readOnly?: boolean;
}) {
  const wsId = useWorkspaceId();
  const p = useWorkspacePaths();
  const nav = useOptionalNavigation();
  const { data: rdResp } = useIssueRdState(wsId, issue.id);
  const { forIssue } = useExternalTaskLinksMap(wsId);
  const link = forIssue(issue);
  const {
    sprints,
    currentSprintId,
    sp,
    spDraft,
    handleSprintChange,
    handleStoryPointsChange,
  } = useIssueAgileControls(issue);

  const spValue = sp !== null ? String(sp) : spDraft;
  const hasRdState = Boolean(rdResp?.state);
  // Full issue detail already shows Sprint/SP/Parent in the right sidebar;
  // only show compact inline agile pickers in peek mode (no sidebar).
  const hasAgileBar = Boolean(isPeek && !readOnly);
  if (!hasRdState && !hasAgileBar && !link) {
    return null;
  }

  return (
    <div className="mt-6 space-y-2.5">
      <IssueRdLoopPanel key={issue.id} issue={issue} readOnly={readOnly} />
      {hasAgileBar && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          {sprints.length > 0 && (
            <label className="inline-flex items-center gap-1 rounded-md border border-border/80 bg-background px-1.5 py-0.5 text-[11px] font-medium text-foreground">
              <Layers className="size-3 shrink-0 text-muted-foreground" />
              <select
                aria-label="迭代 Sprint"
                value={currentSprintId}
                onChange={(e) => void handleSprintChange(e.target.value)}
                className="max-w-[170px] bg-transparent pr-1 text-[11px] font-medium text-foreground outline-none"
              >
                <option value="">Backlog 待办池</option>
                {sprints.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                    {s.status === "active"
                      ? " (进行中)"
                      : s.status === "closed"
                        ? " (已完成)"
                        : ""}
                  </option>
                ))}
              </select>
            </label>
          )}

          <select
            aria-label="故事点"
            value={spValue}
            onChange={(e) => void handleStoryPointsChange(e.target.value)}
            className="h-6 rounded-md border border-border/80 bg-background px-1.5 font-mono text-[11px] text-foreground outline-none hover:bg-muted/40"
          >
            <option value="">未估算 SP</option>
            {STORY_POINT_PRESETS.filter(Boolean).map((n) => (
              <option key={n} value={n}>
                {n} SP
              </option>
            ))}
            {sp !== null && !STORY_POINT_PRESETS.includes(String(sp)) && (
              <option value={String(sp)}>{sp} SP</option>
            )}
          </select>
        </div>
      )}

      {link && (
        <div className="rounded-lg border border-border bg-muted/20 p-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <Bot className="size-3.5 text-muted-foreground" />
              <span className="font-medium text-foreground">
                {link.agent_name}
              </span>
              <IssueExternalExecutionBadge link={link} />
              {link.hxim_channel_name && (
                <span className="text-[11px] text-muted-foreground">
                  群聊：{link.hxim_channel_name}
                </span>
              )}
              {link.resolved_by && (
                <span className="text-[11px] text-muted-foreground">
                  · 处理人 {link.resolved_by}
                </span>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              {link.hxim_url && (
                <a
                  href={link.hxim_url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex h-6 items-center gap-1 rounded border border-border bg-background px-2 text-[11px] font-medium text-muted-foreground hover:bg-accent hover:text-foreground"
                >
                  <MessageSquare className="size-3" />
                  <span>HXIM</span>
                  <ExternalLink className="size-2.5 opacity-70" />
                </a>
              )}
              {link.session_id && nav && (
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => nav.push(p.chatSession(link.session_id))}
                  className="h-6 px-2 text-[11px]"
                >
                  查看执行会话
                </Button>
              )}
            </div>
          </div>

          {link.summary && (
            <p className="mt-1.5 line-clamp-2 text-[11px] leading-relaxed text-muted-foreground">
              {link.summary}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

export function IssueAgileSidebarRows({
  issue,
  readOnly = false,
}: {
  issue: Issue;
  readOnly?: boolean;
}) {
  const {
    sprints,
    currentSprintId,
    sp,
    spDraft,
    handleSprintChange,
    handleStoryPointsChange,
  } = useIssueAgileControls(issue);
  const parentTitle = issueJiraParentTitle(issue);
  const jiraAssignee = issueJiraAssigneeName(issue);

  return (
    <>
      {sprints.length > 0 && (
        <PropRow interactive={!readOnly} label="迭代 Sprint">
          {readOnly ? (
            <span className="px-1.5 text-caption text-muted-foreground">
              {sprints.find((s) => s.id === currentSprintId)?.name ?? "Backlog"}
            </span>
          ) : (
            <select
              aria-label="迭代 Sprint"
              value={currentSprintId}
              onChange={(e) => void handleSprintChange(e.target.value)}
              className="h-7 w-full rounded border border-transparent bg-transparent px-1.5 text-caption text-foreground outline-none hover:border-border hover:bg-muted/40 focus:border-ring"
            >
              <option value="">Backlog 待办池</option>
              {sprints.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                  {s.status === "active"
                    ? " (进行中)"
                    : s.status === "closed"
                      ? " (已完成)"
                      : ""}
                </option>
              ))}
            </select>
          )}
        </PropRow>
      )}

      <PropRow interactive={!readOnly} label="故事点 (SP)">
        {readOnly ? (
          <span className="px-1.5 font-mono text-caption text-muted-foreground">
            {sp !== null ? `${sp} SP` : "未估算"}
          </span>
        ) : (
          <select
            aria-label="故事点"
            value={sp !== null ? String(sp) : spDraft}
            onChange={(e) => void handleStoryPointsChange(e.target.value)}
            className="h-7 w-full rounded border border-transparent bg-transparent px-1.5 font-mono text-caption text-foreground outline-none hover:border-border hover:bg-muted/40 focus:border-ring"
          >
            <option value="">未估算</option>
            {STORY_POINT_PRESETS.filter(Boolean).map((n) => (
              <option key={n} value={n}>
                {n} SP
              </option>
            ))}
            {sp !== null &&
              !STORY_POINT_PRESETS.includes(String(sp)) && (
                <option value={String(sp)}>{sp} SP</option>
              )}
          </select>
        )}
      </PropRow>

      {parentTitle && (
        <PropRow interactive={false} label="所属上级">
          <span className="truncate px-1.5 text-caption text-muted-foreground" title={parentTitle}>
            {parentTitle}
          </span>
        </PropRow>
      )}

      {!issue.assignee_id && jiraAssignee && (
        <PropRow interactive={false} label="协作经办人">
          <span className="px-1.5 text-caption text-muted-foreground">
            {jiraAssignee}
          </span>
        </PropRow>
      )}
    </>
  );
}
