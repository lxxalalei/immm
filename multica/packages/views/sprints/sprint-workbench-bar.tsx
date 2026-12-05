"use client";

import { useState } from "react";
import type { Sprint } from "@multica/core/api";
import { useWorkspaceId } from "@multica/core/hooks";
import { useWorkspacePaths } from "@multica/core/paths";
import { useIssueOpeningStore } from "@multica/core/issues/stores/issue-opening-store";
import {
  computeSprintRemainingDays,
  useExternalTaskLinksMap,
  useMonitorOverview,
  useSprintsData,
} from "@multica/core/sprints";
import type { Project } from "@multica/core/types";
import { Button } from "@multica/ui/components/ui/button";
import {
  Activity,
  Clock,
  PanelRight,
  Play,
  Plus,
} from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { useOptionalNavigation } from "../navigation";
import {
  CompleteSprintDialog,
  CreateSprintDialog,
  StartSprintDialog,
} from "./sprint-modals";

export type SprintScopeValue =
  | "all"
  | "active"
  | "backlog"
  | "planning"
  | (string & {});

export function SprintScopeTabs({
  selectedSprint,
  onSelectSprint,
  projectId,
  showPlanningTab = true,
  className,
}: {
  selectedSprint: SprintScopeValue;
  onSelectSprint: (next: SprintScopeValue) => void;
  projectId?: string;
  showPlanningTab?: boolean;
  className?: string;
}) {
  const wsId = useWorkspaceId();
  const { sprints, activeSprint } = useSprintsData(wsId, projectId);
  const [startTarget, setStartTarget] = useState<Sprint | null>(null);
  const [completeTarget, setCompleteTarget] = useState<Sprint | null>(null);

  const resolvedSelectedSprint: Sprint | null =
    selectedSprint === "active"
      ? activeSprint
      : selectedSprint !== "all" &&
          selectedSprint !== "backlog" &&
          selectedSprint !== "planning"
        ? sprints.find((s) => s.id === selectedSprint) ?? null
        : null;

  const futureSprints = sprints.filter(
    (s) =>
      s.status === "future" &&
      (!resolvedSelectedSprint?.project_id ||
        s.project_id === resolvedSelectedSprint.project_id),
  );
  const remainingDays = computeSprintRemainingDays(resolvedSelectedSprint);

  return (
    <>
      <div className={cn("flex min-w-0 items-center gap-1.5 text-xs", className)}>
        <div className="flex shrink-0 items-center gap-0.5 rounded-md bg-muted/60 p-0.5 whitespace-nowrap">
          <button
            type="button"
            onClick={() => onSelectSprint("all")}
            className={cn(
              "h-6 shrink-0 whitespace-nowrap rounded-sm px-2 text-xs font-medium transition-colors",
              selectedSprint === "all"
                ? "bg-background text-foreground shadow-2xs"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            全部
          </button>

          {activeSprint && (
            <button
              type="button"
              onClick={() => onSelectSprint("active")}
              className={cn(
                "inline-flex h-6 shrink-0 whitespace-nowrap items-center gap-1.5 rounded-sm px-2 text-xs font-medium transition-colors",
                selectedSprint === "active" ||
                  selectedSprint === activeSprint.id
                  ? "bg-background text-foreground shadow-2xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <span className="truncate max-w-36">{activeSprint.name}</span>
              <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                {activeSprint.done_count}/{activeSprint.issue_count}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={() => onSelectSprint("backlog")}
            className={cn(
              "h-6 shrink-0 whitespace-nowrap rounded-sm px-2 text-xs font-medium transition-colors",
              selectedSprint === "backlog"
                ? "bg-background text-foreground shadow-2xs"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            Backlog
          </button>

          {showPlanningTab && (
            <button
              type="button"
              onClick={() => onSelectSprint("planning")}
              className={cn(
                "h-6 shrink-0 whitespace-nowrap rounded-sm px-2 text-xs font-medium transition-colors",
                selectedSprint === "planning"
                  ? "bg-background text-foreground shadow-2xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              迭代规划
            </button>
          )}
        </div>

        {selectedSprint !== "planning" && sprints.length > 1 && (
          <select
            aria-label="切换迭代"
            value={
              selectedSprint === "active"
                ? activeSprint?.id ?? "all"
                : selectedSprint
            }
            onChange={(e) => onSelectSprint(e.target.value)}
            className="hidden h-6 max-w-36 rounded-md border border-transparent bg-transparent px-1.5 text-xs text-muted-foreground outline-none hover:bg-muted/60 hover:text-foreground focus:border-border xl:inline-block"
          >
            <option value="all">所有迭代</option>
            {sprints.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} ({s.issue_count})
              </option>
            ))}
            <option value="backlog">Backlog</option>
          </select>
        )}

        {resolvedSelectedSprint && (
          <div className="hidden items-center gap-1.5 text-muted-foreground xl:flex">
            {remainingDays !== null && resolvedSelectedSprint.status === "active" && (
              <span className="inline-flex items-center gap-1 text-[11px] tabular-nums">
                <Clock className="size-3" />
                {remainingDays}天
              </span>
            )}
            {resolvedSelectedSprint.total_story_points > 0 && (
              <span className="font-mono text-[11px] tabular-nums">
                {resolvedSelectedSprint.completed_story_points}/
                {resolvedSelectedSprint.total_story_points} SP
              </span>
            )}
            {resolvedSelectedSprint.status === "active" && (
              <Button
                size="xs"
                variant="ghost"
                className="h-6 px-1.5 text-[11px]"
                onClick={() => setCompleteTarget(resolvedSelectedSprint)}
              >
                完成迭代
              </Button>
            )}
            {resolvedSelectedSprint.status === "future" && (
              <Button
                size="xs"
                variant="ghost"
                className="h-6 px-1.5 text-[11px]"
                onClick={() => setStartTarget(resolvedSelectedSprint)}
              >
                <Play className="size-3" />
                开启
              </Button>
            )}
          </div>
        )}
      </div>

      <StartSprintDialog
        sprint={startTarget}
        open={!!startTarget}
        onOpenChange={(open) => !open && setStartTarget(null)}
        wsId={wsId}
      />
      <CompleteSprintDialog
        sprint={completeTarget}
        futureSprints={futureSprints}
        open={!!completeTarget}
        onOpenChange={(open) => !open && setCompleteTarget(null)}
        wsId={wsId}
      />
    </>
  );
}

export function SprintHeaderActions({
  selectedSprint,
  externalOnly,
  onToggleExternalOnly,
  projectId,
  projects = [],
}: {
  selectedSprint: SprintScopeValue;
  externalOnly: boolean;
  onToggleExternalOnly: () => void;
  projectId?: string;
  projects?: Project[];
}) {
  const wsId = useWorkspaceId();
  const p = useWorkspacePaths();
  const nav = useOptionalNavigation();
  const openMode = useIssueOpeningStore((s) => s.openMode);
  const setOpenMode = useIssueOpeningStore((s) => s.setOpenMode);
  const { runningOrPendingCount } = useExternalTaskLinksMap(wsId);
  const { data: monitorOverview } = useMonitorOverview(wsId);
  const gateCount =
    (monitorOverview?.summary.pending_plan_gates ?? 0) +
    (monitorOverview?.summary.pending_qa_gates ?? 0);
  const [createOpen, setCreateOpen] = useState(false);

  return (
    <>
      <div className="flex shrink-0 items-center gap-1 text-xs">
        <button
          type="button"
          onClick={() => nav?.push(p.monitor())}
          className="inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-xs text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
          title="打开运行与审批中心及待放行门禁队列"
        >
          <Activity className="size-3.5" />
          <span className="hidden lg:inline">运行审批</span>
          {gateCount > 0 && (
            <span className="inline-flex items-center gap-1 font-mono text-[11px] font-medium text-amber-600 dark:text-amber-400 tabular-nums">
              <span className="size-1.5 rounded-full bg-amber-500" />
              {gateCount}
            </span>
          )}
        </button>
        {selectedSprint !== "planning" && (
          <button
            type="button"
            onClick={onToggleExternalOnly}
            className={cn(
              "inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-xs font-medium transition-colors",
              externalOnly
                ? "bg-muted text-foreground"
                : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
            )}
            title="仅看正在由 Agent 执行或等待 HXIM 审批的任务"
          >
            {runningOrPendingCount > 0 && (
              <span className="size-1.5 rounded-full bg-amber-500" />
            )}
            <span className="hidden md:inline">运行/待审批</span>
            {runningOrPendingCount > 0 && (
              <span className="font-mono text-[11px] tabular-nums">
                {runningOrPendingCount}
              </span>
            )}
          </button>
        )}

        {selectedSprint !== "planning" && (
          <button
            type="button"
            onClick={() => setOpenMode(openMode === "peek" ? "page" : "peek")}
            className={cn(
              "inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs transition-colors",
              openMode === "peek"
                ? "bg-muted font-medium text-foreground"
                : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
            )}
            title={
              openMode === "peek"
                ? "当前：点击卡片在右侧抽屉打开"
                : "当前：点击卡片整页打开"
            }
          >
            <PanelRight className="size-3.5" />
            <span className="hidden lg:inline">抽屉</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => setCreateOpen(true)}
          className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground"
          title="新建迭代"
        >
          <Plus className="size-3.5" />
          <span className="hidden lg:inline">迭代</span>
        </button>
      </div>

      <CreateSprintDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        wsId={wsId}
        projects={projects}
        defaultProjectId={projectId}
      />
    </>
  );
}

export function SprintWorkbenchBar({
  selectedSprint,
  onSelectSprint,
  externalOnly,
  onToggleExternalOnly,
  projectId,
  projects = [],
  showPlanningTab = true,
  className,
}: {
  selectedSprint: SprintScopeValue;
  onSelectSprint: (next: SprintScopeValue) => void;
  externalOnly: boolean;
  onToggleExternalOnly: () => void;
  projectId?: string;
  projects?: Project[];
  showPlanningTab?: boolean;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-wrap items-center justify-between gap-2 border-b border-border/60 bg-background px-4 py-1 text-xs",
        className,
      )}
    >
      <SprintScopeTabs
        selectedSprint={selectedSprint}
        onSelectSprint={onSelectSprint}
        projectId={projectId}
        showPlanningTab={showPlanningTab}
      />
      <SprintHeaderActions
        selectedSprint={selectedSprint}
        externalOnly={externalOnly}
        onToggleExternalOnly={onToggleExternalOnly}
        projectId={projectId}
        projects={projects}
      />
    </div>
  );
}
