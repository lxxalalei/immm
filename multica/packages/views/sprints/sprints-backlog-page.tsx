"use client";

import { useEffect, useMemo, useState } from "react";
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  closestCenter,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { CSS } from "@dnd-kit/utilities";
import { useQuery } from "@tanstack/react-query";
import type { ExternalTaskLink, Sprint } from "@multica/core/api";
import { useWorkspaceId } from "@multica/core/hooks";
import { issueListOptions } from "@multica/core/issues/queries";
import { useModalStore } from "@multica/core/modals";
import { useWorkspacePaths } from "@multica/core/paths";
import { projectListOptions } from "@multica/core/projects/queries";
import {
  computeSprintRemainingDays,
  issueJiraAssigneeName,
  issueSprintId,
  issueStoryPoints,
  useExternalTaskLinksMap,
  useProjectCodeMap,
  useSprintMutations,
  useSprintsData,
} from "@multica/core/sprints";
import type { Issue, Project } from "@multica/core/types";
import { Button } from "@multica/ui/components/ui/button";
import {
  ChevronDown,
  ChevronRight,
  Clock,
  GripVertical,
  Layers,
  Play,
  Plus,
  Search,
  Trash2,
} from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { toast } from "sonner";
import { ActorAvatar } from "../common/actor-avatar";
import { IssueAgentActivityIndicator } from "../issues/components/issue-agent-activity-indicator";
import { IssuePeekHost } from "../issues/components/issue-peek";
import { PriorityIcon } from "../issues/components/priority-icon";
import { StatusIcon } from "../issues/components/status-icon";
import { useStatusLabel } from "../issues/utils/status-label";
import {
  PEEK_TARGET_ATTR,
  useIsIssuePeeked,
  useIssuePeekActions,
} from "../issues/surface/peek-context";
import { PageHeader } from "../layout/page-header";
import { AppLink } from "../navigation";
import {
  IssueExternalExecutionBadge,
  displayIssueKey,
} from "./sprint-badges";
import {
  CompleteSprintDialog,
  CreateSprintDialog,
  StartSprintDialog,
} from "./sprint-modals";

const EMPTY_ISSUES: Issue[] = [];
const EMPTY_PROJECTS: Project[] = [];

function DraggableBacklogRow({
  issue,
  sprints,
  currentSprintId,
  externalLink,
  onMoveSprint,
}: {
  issue: Issue;
  sprints: Sprint[];
  currentSprintId: string | null;
  externalLink?: ExternalTaskLink;
  onMoveSprint: (issueId: string, sprintId: string | null) => void;
}) {
  const wsId = useWorkspaceId();
  const statusLabel = useStatusLabel(wsId);
  const projectCodeMap = useProjectCodeMap(wsId);
  const peek = useIssuePeekActions();
  const peeked = useIsIssuePeeked(issue.id);

  const { attributes, listeners, setNodeRef, transform, isDragging } =
    useDraggable({
      id: issue.id,
      data: { issue },
    });

  const style: React.CSSProperties | undefined = transform
    ? { transform: CSS.Translate.toString(transform) }
    : undefined;

  const key = displayIssueKey(issue, projectCodeMap);
  const sp = issueStoryPoints(issue);
  const extAssignee = issueJiraAssigneeName(issue);

  return (
    <div
      ref={setNodeRef}
      style={style}
      {...{ [PEEK_TARGET_ATTR]: issue.id }}
      data-peeked={peeked ? "" : undefined}
      className={cn(
        "group flex items-center justify-between gap-3 px-3 py-2 text-body transition-colors hover:bg-muted/40",
        peeked && "bg-brand/5 shadow-[inset_2px_0_0_var(--brand)]",
        isDragging && "opacity-40",
      )}
    >
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <button
          type="button"
          {...attributes}
          {...listeners}
          className="cursor-grab p-0.5 text-muted-foreground/50 opacity-60 transition-opacity hover:text-foreground group-hover:opacity-100 active:cursor-grabbing"
          title="拖拽调整所属迭代"
        >
          <GripVertical className="size-3.5" />
        </button>

        <button
          type="button"
          onClick={() => peek?.open(issue.id)}
          className="flex min-w-0 flex-1 items-center gap-2 text-left"
        >
          <PriorityIcon priority={issue.priority} />
          <span className="min-w-14 shrink-0 font-mono text-xs text-muted-foreground">
            {key}
          </span>
          <span className="truncate font-medium text-foreground">
            {issue.title}
          </span>
        </button>
      </div>

      <div className="flex shrink-0 items-center gap-2.5">
        <IssueAgentActivityIndicator issueId={issue.id} hoverCard={false} />
        {externalLink && <IssueExternalExecutionBadge link={externalLink} compact />}

        {sp !== null && (
          <span className="font-mono text-micro text-muted-foreground tabular-nums">
            {sp} SP
          </span>
        )}

        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
          <StatusIcon status={issue.status} className="size-3" />
          <span>{statusLabel(issue.status)}</span>
        </span>

        {issue.assignee_type && issue.assignee_id ? (
          <ActorAvatar
            actorType={issue.assignee_type}
            actorId={issue.assignee_id}
            size="sm"
            profileLink={false}
          />
        ) : extAssignee ? (
          <span
            className="text-[11px] text-muted-foreground"
            title={extAssignee}
          >
            {extAssignee}
          </span>
        ) : null}

        <select
          aria-label={`移动 ${key} 到迭代`}
          value={currentSprintId ?? ""}
          onChange={(e) => onMoveSprint(issue.id, e.target.value || null)}
          className="h-6 max-w-28 rounded border border-border/70 bg-background px-1.5 text-[11px] text-muted-foreground outline-none hover:border-foreground/30 hover:text-foreground"
        >
          <option value="">Backlog</option>
          {sprints
            .filter((s) => s.status !== "closed")
            .map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
        </select>
      </div>
    </div>
  );
}

function DroppableBucket({
  id,
  children,
  className,
}: {
  id: string;
  children: React.ReactNode;
  className?: string;
}) {
  const { setNodeRef, isOver } = useDroppable({ id });
  return (
    <div
      ref={setNodeRef}
      className={cn(
        "rounded-lg border border-border bg-background transition-colors",
        isOver && "border-foreground/40 ring-2 ring-foreground/10",
        className,
      )}
    >
      {children}
    </div>
  );
}

function SprintPlanningContent({
  onSwitchToBoard,
}: {
  onSwitchToBoard?: (sprintId: string) => void;
}) {
  const wsId = useWorkspaceId();
  const p = useWorkspacePaths();
  const openModal = useModalStore((s) => s.open);
  const peek = useIssuePeekActions();

  const [selectedProjectId, setSelectedProjectId] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [externalOnly, setExternalOnly] = useState(false);
  const [showClosed, setShowClosed] = useState(false);
  const [collapsedIds, setCollapsedIds] = useState<Record<string, boolean>>({});
  const [activeDragIssue, setActiveDragIssue] = useState<Issue | null>(null);

  const [createSprintOpen, setCreateSprintOpen] = useState(false);
  const [startTarget, setStartTarget] = useState<Sprint | null>(null);
  const [completeTarget, setCompleteTarget] = useState<Sprint | null>(null);

  const { data: issues = EMPTY_ISSUES } = useQuery({
    ...issueListOptions(wsId),
    enabled: Boolean(wsId),
  });
  const { data: projects = EMPTY_PROJECTS } = useQuery({
    ...projectListOptions(wsId),
    enabled: Boolean(wsId),
  });

  const projectIdFilter =
    selectedProjectId !== "all" ? selectedProjectId : undefined;
  const projectCodeMap = useProjectCodeMap(wsId);
  const { sprints, assignments } = useSprintsData(wsId, projectIdFilter);
  const {
    forIssue,
    isActiveOrPendingIssue,
    runningOrPendingCount,
  } = useExternalTaskLinksMap(wsId);
  const { assignIssueSprint, deleteSprint } = useSprintMutations(wsId);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
  );

  const filteredIssues = useMemo(() => {
    const q = search.trim().toLowerCase();
    return issues.filter((issue) => {
      if (selectedProjectId !== "all" && issue.project_id !== selectedProjectId) {
        return false;
      }
      if (externalOnly && !isActiveOrPendingIssue(issue)) {
        return false;
      }
      if (!q) return true;
      const key = displayIssueKey(issue, projectCodeMap).toLowerCase();
      return (
        key.includes(q) ||
        issue.title.toLowerCase().includes(q) ||
        (issue.description ?? "").toLowerCase().includes(q)
      );
    });
  }, [issues, selectedProjectId, externalOnly, isActiveOrPendingIssue, search, projectCodeMap]);

  const { visibleSprints, closedSprints, issuesBySprint, backlogIssues } =
    useMemo(() => {
      const grouped = new Map<string, Issue[]>();
      for (const sp of sprints) grouped.set(sp.id, []);
      const backlog: Issue[] = [];
      const activeIds = new Set(sprints.map((s) => s.id));

      for (const issue of filteredIssues) {
        const sid = issueSprintId(issue, assignments);
        if (sid && activeIds.has(sid)) {
          grouped.get(sid)!.push(issue);
        } else {
          backlog.push(issue);
        }
      }

      const openSprints = sprints.filter((s) => s.status !== "closed");
      const closed = sprints.filter((s) => s.status === "closed");
      return {
        visibleSprints: openSprints,
        closedSprints: closed,
        issuesBySprint: grouped,
        backlogIssues: backlog,
      };
    }, [sprints, filteredIssues, assignments]);

  useEffect(() => {
    if (!peek) return;
    const allIds = [
      ...visibleSprints.flatMap((s) =>
        (issuesBySprint.get(s.id) ?? []).map((i) => i.id),
      ),
      ...backlogIssues.map((i) => i.id),
    ];
    peek.publishColumns([allIds]);
  }, [peek, visibleSprints, issuesBySprint, backlogIssues]);

  const handleMoveSprint = async (issueId: string, sprintId: string | null) => {
    try {
      await assignIssueSprint.mutateAsync({
        issue_id: issueId,
        sprint_id: sprintId,
      });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "移动迭代失败");
    }
  };

  const handleDragStart = (event: DragStartEvent) => {
    const iss = event.active.data.current?.issue as Issue | undefined;
    if (iss) setActiveDragIssue(iss);
  };

  const handleDragEnd = (event: DragEndEvent) => {
    setActiveDragIssue(null);
    const { active, over } = event;
    if (!over) return;
    const targetRaw = String(over.id);
    if (!targetRaw.startsWith("bucket:")) return;
    const targetVal = targetRaw.slice("bucket:".length);
    const nextSprintId = targetVal === "backlog" ? null : targetVal;
    const currentSid = issueSprintId(
      filteredIssues.find((i) => i.id === active.id) ?? null,
      assignments,
    );
    if (currentSid === nextSprintId) return;
    void handleMoveSprint(String(active.id), nextSprintId);
  };

  const toggleCollapse = (id: string) =>
    setCollapsedIds((prev) => ({ ...prev, [id]: !prev[id] }));

  const handleDeleteSprint = async (sp: Sprint) => {
    if (sp.status === "active") {
      toast.error("进行中的迭代无法直接删除，请先完成迭代");
      return;
    }
    try {
      await deleteSprint.mutateAsync(sp.id);
      toast.success(`已删除迭代「${sp.name}」`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "删除失败");
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-page-canvas">
      {/* Toolbar: Project Filter, Search, Actions */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 bg-background px-4 py-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => setSelectedProjectId("all")}
              className={cn(
                "h-6 rounded-md px-2 text-xs font-medium transition-colors",
                selectedProjectId === "all"
                  ? "bg-muted text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              全部项目
            </button>
            {projects.map((proj) => {
              const code = projectCodeMap.get(proj.id);
              return (
                <button
                  key={proj.id}
                  type="button"
                  onClick={() => setSelectedProjectId(proj.id)}
                  className={cn(
                    "inline-flex h-6 items-center gap-1.5 rounded-md px-2 text-xs font-medium transition-colors",
                    selectedProjectId === proj.id
                      ? "bg-muted text-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  <span>{proj.title}</span>
                  {code && (
                    <span className="font-mono text-[10px] text-muted-foreground/80">
                      {code}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索编号或标题..."
              className="h-7 w-48 rounded-md border border-border bg-background pr-2.5 pl-8 text-xs text-foreground outline-none focus:border-ring"
            />
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setExternalOnly((v) => !v)}
            className={cn(
              "inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-xs font-medium transition-colors",
              externalOnly
                ? "bg-muted text-foreground"
                : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
            )}
          >
            {runningOrPendingCount > 0 && (
              <span className="size-1.5 rounded-full bg-amber-500" />
            )}
            <span>运行 / 待审批</span>
            {runningOrPendingCount > 0 && (
              <span className="font-mono text-[11px] tabular-nums">
                {runningOrPendingCount}
              </span>
            )}
          </button>

          {closedSprints.length > 0 && (
            <button
              type="button"
              onClick={() => setShowClosed((v) => !v)}
              className="h-7 rounded-md px-2 text-xs text-muted-foreground hover:bg-muted/60 hover:text-foreground"
            >
              {showClosed ? "隐藏已完成" : `已归档 (${closedSprints.length})`}
            </button>
          )}

          <Button
            size="sm"
            variant="outline"
            onClick={() => setCreateSprintOpen(true)}
            className="h-7 px-2.5 text-xs"
          >
            <Plus className="size-3.5" />
            <span>新建迭代</span>
          </Button>

          <Button
            size="sm"
            onClick={() =>
              openModal("create-issue", {
                ...(projectIdFilter ? { project_id: projectIdFilter } : {}),
              })
            }
            className="h-7 px-2.5 text-xs"
          >
            <Plus className="size-3.5" />
            <span>新建工作项</span>
          </Button>
        </div>
      </div>

      {/* Main Planning List + Backlog */}
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragStart={handleDragStart}
          onDragEnd={handleDragEnd}
        >
          <div className="mx-auto max-w-6xl space-y-4">
            {visibleSprints.map((sprint) => {
              const items = issuesBySprint.get(sprint.id) ?? [];
              const collapsed = Boolean(collapsedIds[sprint.id]);
              const remainingDays = computeSprintRemainingDays(sprint);
              const totalSP = items.reduce(
                (acc, i) => acc + (issueStoryPoints(i) ?? 0),
                0,
              );
              const doneItems = items.filter(
                (i) => i.status === "done" || i.status === "cancelled",
              );
              const doneSP = doneItems.reduce(
                (acc, i) => acc + (issueStoryPoints(i) ?? 0),
                0,
              );
              const pct =
                items.length > 0
                  ? Math.round((doneItems.length / items.length) * 100)
                  : 0;

              return (
                <DroppableBucket key={sprint.id} id={`bucket:${sprint.id}`}>
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 bg-muted/20 px-3.5 py-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <button
                        type="button"
                        onClick={() => toggleCollapse(sprint.id)}
                        className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                      >
                        {collapsed ? (
                          <ChevronRight className="size-4" />
                        ) : (
                          <ChevronDown className="size-4" />
                        )}
                      </button>

                      <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                        <span
                          className={cn(
                            "size-1.5 rounded-full",
                            sprint.status === "active"
                              ? "bg-emerald-500"
                              : "bg-muted-foreground/50",
                          )}
                        />
                        <span>{sprint.status === "active" ? "进行中" : "规划中"}</span>
                      </span>

                      <span className="truncate text-sm font-semibold text-foreground">
                        {sprint.name}
                      </span>

                      <span className="font-mono text-xs text-muted-foreground tabular-nums">
                        {items.length} 项 · {doneSP}/{totalSP} SP
                      </span>

                      {sprint.status === "active" && remainingDays !== null && (
                        <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground tabular-nums">
                          <Clock className="size-3" />
                          剩余 {remainingDays} 天
                        </span>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      <div className="hidden items-center gap-1.5 sm:flex">
                        <div className="h-1.5 w-20 overflow-hidden rounded-full bg-muted">
                          <div
                            className="h-full bg-foreground/60 transition-all"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                        <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                          {pct}%
                        </span>
                      </div>

                      {onSwitchToBoard ? (
                        <button
                          type="button"
                          onClick={() => onSwitchToBoard(sprint.id)}
                          className="inline-flex h-7 items-center rounded-md border border-border bg-background px-2 text-xs font-medium text-foreground transition-colors hover:bg-accent"
                        >
                          看板视图
                        </button>
                      ) : (
                        <AppLink
                          href={`${p.issues()}?sprint=${encodeURIComponent(sprint.id)}`}
                          className="inline-flex h-7 items-center rounded-md border border-border bg-background px-2 text-xs font-medium text-foreground transition-colors hover:bg-accent"
                        >
                          看板视图
                        </AppLink>
                      )}

                      {sprint.status === "future" ? (
                        <Button
                          size="xs"
                          onClick={() => setStartTarget(sprint)}
                        >
                          <Play className="size-3" />
                          开启迭代
                        </Button>
                      ) : (
                        <Button
                          size="xs"
                          variant="outline"
                          onClick={() => setCompleteTarget(sprint)}
                        >
                          完成迭代
                        </Button>
                      )}

                      {sprint.status !== "active" && (
                        <button
                          type="button"
                          onClick={() => handleDeleteSprint(sprint)}
                          className="rounded p-1 text-muted-foreground hover:bg-rose-50 hover:text-rose-600"
                          title="删除迭代"
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {sprint.goal && !collapsed && (
                    <div className="border-b border-border/50 px-4 py-1.5 text-xs text-muted-foreground">
                      目标：{sprint.goal}
                    </div>
                  )}

                  {!collapsed && (
                    <div className="divide-y divide-border/60">
                      {items.length === 0 ? (
                        <div className="px-4 py-6 text-center text-xs text-muted-foreground">
                          将下方 Backlog 中的任务拖拽或选择移动到「{sprint.name}」
                        </div>
                      ) : (
                        items.map((iss) => (
                          <DraggableBacklogRow
                            key={iss.id}
                            issue={iss}
                            sprints={sprints}
                            currentSprintId={sprint.id}
                            externalLink={forIssue(iss)}
                            onMoveSprint={handleMoveSprint}
                          />
                        ))
                      )}
                    </div>
                  )}
                </DroppableBucket>
              );
            })}

            {/* Backlog Bucket */}
            <DroppableBucket id="bucket:backlog">
              <div className="flex items-center justify-between gap-2 border-b border-border/70 bg-muted/20 px-3.5 py-2">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-semibold text-foreground">
                    待办池 Backlog
                  </span>
                  <span className="font-mono text-xs text-muted-foreground tabular-nums">
                    {backlogIssues.length} 项未排期
                  </span>
                </div>
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() =>
                    openModal("create-issue", {
                      status: "backlog",
                      ...(projectIdFilter ? { project_id: projectIdFilter } : {}),
                    })
                  }
                >
                  <Plus className="size-3" />
                  创建待办
                </Button>
              </div>
              <div className="divide-y divide-border/60">
                {backlogIssues.length === 0 ? (
                  <div className="px-4 py-6 text-center text-xs text-muted-foreground">
                    当前筛选条件下没有未排期的待办工作项
                  </div>
                ) : (
                  backlogIssues.map((iss) => (
                    <DraggableBacklogRow
                      key={iss.id}
                      issue={iss}
                      sprints={sprints}
                      currentSprintId={null}
                      externalLink={forIssue(iss)}
                      onMoveSprint={handleMoveSprint}
                    />
                  ))
                )}
              </div>
            </DroppableBucket>

            {/* Closed Sprints History */}
            {showClosed && closedSprints.length > 0 && (
              <div className="space-y-2.5 pt-2">
                <h2 className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
                  已完成的历史迭代
                </h2>
                {closedSprints.map((sp) => (
                  <div
                    key={sp.id}
                    className="flex items-center justify-between rounded-lg border border-border/70 bg-background px-4 py-2.5 text-xs"
                  >
                    <div className="flex items-center gap-2">
                      <span className="size-1.5 rounded-full bg-emerald-500" />
                      <span className="font-medium text-foreground">{sp.name}</span>
                      {sp.goal && (
                        <span className="text-muted-foreground">· {sp.goal}</span>
                      )}
                    </div>
                    <span className="font-mono text-muted-foreground tabular-nums">
                      {sp.done_count}/{sp.issue_count} 项 · {sp.completed_story_points} SP
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <DragOverlay>
            {activeDragIssue ? (
              <div className="rounded-lg border border-foreground/20 bg-background px-3 py-2 text-xs font-medium shadow-lg">
                <span className="mr-2 font-mono text-muted-foreground">
                  {displayIssueKey(activeDragIssue, projectCodeMap)}
                </span>
                {activeDragIssue.title}
              </div>
            ) : null}
          </DragOverlay>
        </DndContext>
      </div>

      <CreateSprintDialog
        open={createSprintOpen}
        onOpenChange={setCreateSprintOpen}
        wsId={wsId}
        projects={projects}
        defaultProjectId={projectIdFilter}
      />
      <StartSprintDialog
        sprint={startTarget}
        open={!!startTarget}
        onOpenChange={(open) => !open && setStartTarget(null)}
        wsId={wsId}
      />
      <CompleteSprintDialog
        sprint={completeTarget}
        futureSprints={sprints.filter(
          (s) =>
            s.status === "future" &&
            (!completeTarget?.project_id ||
              s.project_id === completeTarget.project_id),
        )}
        open={!!completeTarget}
        onOpenChange={(open) => !open && setCompleteTarget(null)}
        wsId={wsId}
      />
    </div>
  );
}

export function SprintPlanningWorkspace({
  initialPeekIssueId,
  onSwitchToBoard,
}: {
  initialPeekIssueId?: string | null;
  onSwitchToBoard?: (sprintId: string) => void;
}) {
  return (
    <IssuePeekHost initialPeekIssueId={initialPeekIssueId}>
      <SprintPlanningContent onSwitchToBoard={onSwitchToBoard} />
    </IssuePeekHost>
  );
}

export function SprintsBacklogPage() {
  return (
    <IssuePeekHost>
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-page-canvas">
        <PageHeader>
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <Layers className="size-4 shrink-0 text-muted-foreground" />
            <h1 className="truncate text-body font-semibold text-foreground">
              迭代规划与 Backlog
            </h1>
          </div>
        </PageHeader>
        <SprintPlanningContent />
      </div>
    </IssuePeekHost>
  );
}
