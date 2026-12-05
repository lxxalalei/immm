"use client";

import { useCallback, memo } from "react";
import { AppLink } from "../../navigation";
import { useSortable, defaultAnimateLayoutChanges } from "@dnd-kit/sortable";
import type { AnimateLayoutChanges } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { Issue, IssueProperty, Project, UpdateIssueRequest } from "@multica/core/types";
import { useQuery } from "@tanstack/react-query";
import { useWorkspaceId } from "@multica/core/hooks";
import { useIssueStatuses } from "@multica/core/issue-statuses/hooks";
import { useModalStore } from "@multica/core/modals";
import { propertyListOptions } from "@multica/core/properties";
import { CustomPropertyValueDisplay } from "./pickers/custom-property-picker";
import { descriptionPreview } from "./description-preview";
import { formatDateOnly, isPastDateOnly } from "@multica/core/issues/date";
import { CalendarClock, CalendarDays, UserRound } from "@multica/ui/icons";
import { ActorAvatar } from "../../common/actor-avatar";
import { CardControl } from "../../common/card-control";
import { PropertyIcon } from "../../common/property-icon";
import { useWorkspacePaths, issueRouteRef } from "@multica/core/paths";
import { useLocale, useT } from "../../i18n";
import { ProjectIcon } from "../../projects/components/project-icon";
import { PriorityIcon } from "./priority-icon";
import { TaskTypeIcon } from "./task-type-icon";
import { resolveIssueTaskType } from "@multica/core/issues/config";
import { PriorityPicker, AssigneePicker, StartDatePicker, DueDatePicker, TaskTypePicker } from "./pickers";
import { useViewStore } from "@multica/core/issues/stores/view-store-context";
import { propertyIdFromViewKey } from "@multica/core/issues/stores/view-store";
import { ProgressRing } from "./progress-ring";
import type { ChildProgress } from "./list-row";
import { IssueActionsContextMenu } from "../actions";
import { runConfirmIntent } from "../actions/run-confirm-gate";
import { LabelChip } from "../../labels/label-chip";
import { IssueAgentActivityIndicator } from "./issue-agent-activity-indicator";
import { IssueBlockedMarker } from "./issue-blockers";
import { IssueDuplicateOfMarker } from "./issue-duplicates";
import { IssuePullRequestChips, useIssuePullRequestSummaries } from "./pull-request-chips";
import {
  issueJiraAssigneeName,
  issueStoryPoints,
  useExternalTaskLinksMap,
  useMonitorOverview,
  useProjectCodeMap,
} from "@multica/core/sprints";
import {
  UnifiedCardAgileChips,
  displayIssueKey,
} from "../../sprints";
import { useIssueSurfaceActionsOptional } from "../surface/actions-context";
import {
  PEEK_TARGET_ATTR,
  useIsIssuePeeked,
  useIssuePeekActions,
  useIssuePeekLinkProps,
} from "../surface/peek-context";
import { useIsIssueCursor } from "../surface/issue-cursor";
function formatDate(date: string, locale: string): string {
  return formatDateOnly(date, { month: "short", day: "numeric" }, locale);
}

const BOARD_CARD_PILL_CLASS =
  "inline-flex items-center gap-1 rounded-full border border-border/70 bg-muted/25 px-2 py-0.5 text-[11px] leading-tight text-muted-foreground";

export const BoardCardContent = memo(function BoardCardContent({
  issue,
  editable = false,
  childProgress,
  project,
}: {
  issue: Issue;
  editable?: boolean;
  childProgress?: ChildProgress;
  project?: Project;
}) {
  const { t } = useT("issues");
  const locale = useLocale();
  const storeProperties = useViewStore((s) => s.cardProperties);
  const cardPropertyIds = useViewStore((s) => s.cardPropertyIds);
  const viewMode = useViewStore((s) => s.viewMode);
  const grouping = useViewStore((s) => s.grouping);
  const swimlaneGrouping = useViewStore((s) => s.swimlaneGrouping);
  const cardGrouping =
    viewMode === "board"
      ? grouping
      : viewMode === "swimlane"
        ? swimlaneGrouping
        : null;
  const groupedPropertyId = cardGrouping
    ? propertyIdFromViewKey(cardGrouping)
    : null;
  const cardWsId = useWorkspaceId();
  const { data: workspaceProperties = [] } = useQuery(propertyListOptions(cardWsId));
  // Custom properties toggled on in Display options, in toggle order, only
  // when this issue actually carries a value.
  const cardCustomProperties = cardPropertyIds
    .filter((id) => id !== groupedPropertyId)
    .map((id) => workspaceProperties.find((p) => p.id === id))
    .filter((p): p is IssueProperty => !!p && issue.properties?.[p.id] !== undefined);
  const labels = issue.labels ?? [];

  const surfaceActions = useIssueSurfaceActionsOptional();
  const { entryOf } = useIssueStatuses(cardWsId);
  const openModal = useModalStore((s) => s.open);
  // Card pickers are single-issue writes like the right-click menu on this same
  // card, so handing the issue to an agent confirms first (MUL-6463).
  const handleUpdate = useCallback(
    (updates: Partial<UpdateIssueRequest>) => {
      const intent = runConfirmIntent(issue, updates, { entryOf });
      if (intent) {
        openModal("issue-run-confirm", intent);
        return;
      }
      surfaceActions?.updateIssue(issue.id, updates, {
        errorMessage: t(($) => $.card.update_failed),
      });
    },
    [issue, entryOf, openModal, surfaceActions, t],
  );
  const canEdit = editable && !!surfaceActions;

  const hasAssignee = !!issue.assignee_type && !!issue.assignee_id;
  const jiraAssignee = issueJiraAssigneeName(issue);
  const extLinks = useExternalTaskLinksMap(cardWsId);
  const extLink = extLinks.forIssue(issue);
  const { data: monitorOverview } = useMonitorOverview(cardWsId);
  const rdState = monitorOverview?.pipeline_issues?.find(
    (s) => s.issue_id === issue.id,
  );
  const projectCodeMap = useProjectCodeMap(cardWsId);
  const displayKey = displayIssueKey(issue, projectCodeMap);
  const storyPoints = issueStoryPoints(issue);
  const hasRdGate =
    rdState?.plan_gate_status === "pending_approval" ||
    rdState?.pipeline_stage === "awaiting_dev_gate" ||
    rdState?.qa_gate_status === "ready_for_release" ||
    rdState?.qa_gate_status === "pending_verification" ||
    rdState?.pipeline_stage === "awaiting_qa_gate" ||
    rdState?.plan_gate_status === "rejected" ||
    rdState?.qa_gate_status === "rejected";
  const hasAgileChips = storyPoints !== null || !!extLink || hasRdGate;

  const showPriority = storeProperties.priority && issue.priority !== "none";
  const showDescription = storeProperties.description && issue.description;
  const showAssigneeSection = storeProperties.assignee && cardGrouping !== "assignee";
  const showStartDate = storeProperties.startDate && issue.start_date;
  const showDueDate = storeProperties.dueDate && issue.due_date;
  const showProject =
    storeProperties.project && cardGrouping !== "project" && project;
  const showChildProgress = storeProperties.childProgress && childProgress;
  const showLabels = storeProperties.labels && labels.length > 0;
  const pullRequests = useIssuePullRequestSummaries(issue.id, storeProperties.pullRequests);
  const showPullRequests = storeProperties.pullRequests && pullRequests.length > 0;

  const priorityLabel = t(($) => $.priority[issue.priority]);
  const priorityNode = showPriority ? (
    canEdit ? (
      <CardControl className="mt-[1px] flex shrink-0">
        <PriorityPicker
          priority={issue.priority}
          onUpdate={handleUpdate}
          tooltip={priorityLabel}
          triggerRender={
            <button
              type="button"
              aria-label={priorityLabel}
              className="inline-flex size-4 shrink-0 items-center justify-center rounded-xs hover:bg-muted/60"
            >
              <PriorityIcon priority={issue.priority} />
            </button>
          }
        />
      </CardControl>
    ) : (
      <span
        aria-label={priorityLabel}
        className="mt-[1px] inline-flex size-4 shrink-0 items-center justify-center"
      >
        <PriorityIcon priority={issue.priority} />
      </span>
    )
  ) : null;

  const taskType = resolveIssueTaskType(issue);
  const taskTypeNode = canEdit ? (
    <CardControl className="mt-[2px] flex shrink-0">
      <TaskTypePicker
        taskType={taskType}
        onUpdate={handleUpdate}
        align="start"
        trigger={<TaskTypeIcon type={taskType} />}
      />
    </CardControl>
  ) : (
    <span className="mt-[2px] flex shrink-0">
      <TaskTypeIcon type={taskType} />
    </span>
  );

  const assigneeInner = hasAssignee ? (
    <ActorAvatar
      actorType={issue.assignee_type!}
      actorId={issue.assignee_id!}
      size="sm"
      enableHoverCard
      profileLink={false}
      className="shrink-0"
    />
  ) : jiraAssignee ? (
    <span className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-muted text-[10px] font-semibold uppercase text-muted-foreground">
      {jiraAssignee.slice(0, 1)}
    </span>
  ) : (
    <span className="inline-flex size-5.5 shrink-0 items-center justify-center rounded-full border border-dashed border-muted-foreground/45 text-muted-foreground/70 transition-colors hover:border-foreground/50 hover:text-foreground">
      <UserRound className="size-3" aria-hidden />
    </span>
  );

  const assigneeNode = showAssigneeSection ? (
    canEdit ? (
      <CardControl className="flex shrink-0 items-center">
        <AssigneePicker
          assigneeType={issue.assignee_type}
          assigneeId={issue.assignee_id}
          onUpdate={handleUpdate}
          trigger={assigneeInner}
        />
      </CardControl>
    ) : hasAssignee || jiraAssignee ? (
      <span className="flex shrink-0 items-center">{assigneeInner}</span>
    ) : null
  ) : null;

  const hasPills =
    showLabels ||
    showChildProgress ||
    showStartDate ||
    showDueDate ||
    showProject ||
    showPullRequests ||
    cardCustomProperties.length > 0 ||
    hasAgileChips;

  return (
    <div
      data-mc="board-card"
      data-status={issue.status}
      data-priority={issue.priority}
      data-assignee-type={issue.assignee_type ?? "none"}
      className="rounded-board-card border-[0.5px] border-board-card-border bg-board-card py-[var(--board-card-padding-y,var(--space-sm,0.75rem))] px-[var(--board-card-padding-x,0.75rem)] shadow-[var(--board-card-shadow,var(--surface-shadow))] transition-colors group-hover/card:border-foreground/15 group-hover/card:bg-board-card-hover group-data-[popup-open]/card:border-foreground/15 group-data-[popup-open]/card:bg-board-card-hover group-data-[peeked]/card:ring-2 group-data-[peeked]/card:ring-brand/50 group-data-[cursor]/card:border-foreground/15 group-data-[cursor]/card:bg-board-card-hover group-data-[cursor]/card:ring-1 group-data-[cursor]/card:ring-ring/60">
      {/* Row 1: identifier + markers (left), activity + avatar (right) */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <p className="truncate text-caption font-medium text-muted-foreground tabular-nums">
            {displayKey}
          </p>
          <IssueBlockedMarker issue={issue} />
          <IssueDuplicateOfMarker issue={issue} insideLink />
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <IssueAgentActivityIndicator issueId={issue.id} />
          {assigneeNode}
        </div>
      </div>

      {/* Row 2: Priority badge + Task type icon + Title */}
      <div className="mt-1.5 flex items-start gap-1.5">
        {priorityNode}
        {taskTypeNode}
        <div className="min-w-0 flex-1">
          <p className="text-body font-medium leading-snug cjk:leading-normal line-clamp-2">
            {issue.title}
          </p>
          {showDescription && (() => {
            const preview = descriptionPreview(issue.description!);
            if (!preview) return null;
            return (
              <p className="mt-0.5 text-caption text-muted-foreground line-clamp-1">
                {preview}
              </p>
            );
          })()}
        </div>
      </div>

      {/* Row 3: Unified HiFox-style pill strip (labels, progress, dates, project, custom props) */}
      {hasPills && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <UnifiedCardAgileChips issue={issue} link={extLink} rdState={rdState} />
          {showLabels && labels.slice(0, 2).map((label) => (
            <LabelChip key={label.id} label={label} />
          ))}
          {showLabels && labels.length > 2 && (
            <span className="text-micro text-muted-foreground">
              +{labels.length - 2}
            </span>
          )}
          {showChildProgress && (
            <span className={cnPill(BOARD_CARD_PILL_CLASS, "tabular-nums font-medium")}>
              <ProgressRing done={childProgress!.done} total={childProgress!.total} size={12} />
              <span>
                {childProgress!.done}/{childProgress!.total}
              </span>
            </span>
          )}
          {showStartDate && (
            canEdit ? (
              <CardControl className="inline-flex shrink-0">
                <StartDatePicker
                  startDate={issue.start_date}
                  onUpdate={handleUpdate}
                  tooltip={t(($) => $.detail.prop_start_date)}
                  trigger={
                    <span className={cnPill(BOARD_CARD_PILL_CLASS, "hover:bg-muted/50 transition-colors")}>
                      <CalendarClock className="size-3 shrink-0" />
                      <span className="tabular-nums">{formatDate(issue.start_date!, locale)}</span>
                    </span>
                  }
                />
              </CardControl>
            ) : (
              <span className={BOARD_CARD_PILL_CLASS}>
                <CalendarClock className="size-3 shrink-0" />
                <span className="tabular-nums">{formatDate(issue.start_date!, locale)}</span>
              </span>
            )
          )}
          {showDueDate && (() => {
            const overdue = isPastDateOnly(issue.due_date);
            const dueClass = cnPill(
              BOARD_CARD_PILL_CLASS,
              overdue && "border-destructive/35 bg-destructive/5 text-destructive",
            );
            const dueContent = (
              <>
                <CalendarDays className="size-3 shrink-0" />
                <span className="tabular-nums">{formatDate(issue.due_date!, locale)}</span>
              </>
            );
            return canEdit ? (
              <CardControl className="inline-flex shrink-0">
                <DueDatePicker
                  dueDate={issue.due_date}
                  onUpdate={handleUpdate}
                  tooltip={t(($) => $.detail.prop_due_date)}
                  trigger={
                    <span className={cnPill(dueClass, "hover:bg-muted/50 transition-colors")}>
                      {dueContent}
                    </span>
                  }
                />
              </CardControl>
            ) : (
              <span className={dueClass}>{dueContent}</span>
            );
          })()}
          {showProject && (
            <span className={cnPill(BOARD_CARD_PILL_CLASS, "max-w-[150px]")}>
              <ProjectIcon project={project} size="sm" />
              <span className="truncate">{project!.title}</span>
            </span>
          )}
          {showPullRequests && (
            <IssuePullRequestChips pullRequests={pullRequests} max={2} insideLink />
          )}
          {cardCustomProperties.map((property) => (
            <span
              key={property.id}
              className={cnPill(BOARD_CARD_PILL_CLASS, "max-w-[150px]")}
            >
              <PropertyIcon property={property} className="size-3 text-micro" />
              <CustomPropertyValueDisplay property={property} value={issue.properties?.[property.id]} />
            </span>
          ))}
        </div>
      )}
    </div>
  );
});

function cnPill(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

const animateLayoutChanges: AnimateLayoutChanges = (args) => {
  const { isSorting, wasDragging } = args;
  if (isSorting || wasDragging) return false;
  return defaultAnimateLayoutChanges(args);
};

export const DraggableBoardCard = memo(function DraggableBoardCard({
  issue,
  childProgress,
  project,
  disableSorting,
}: {
  issue: Issue;
  childProgress?: ChildProgress;
  project?: Project;
  disableSorting?: boolean;
}) {
  const p = useWorkspacePaths();
  const peek = useIssuePeekActions();
  const peeked = useIsIssuePeeked(issue.id);
  const cursor = useIsIssueCursor(issue.id);
  const peekLinkProps = useIssuePeekLinkProps(issue);
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: issue.id,
    data: { status: issue.status },
    animateLayoutChanges,
    disabled: disableSorting ? { droppable: true } : undefined,
  });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  return (
    <IssueActionsContextMenu issue={issue}>
      <div
        ref={setNodeRef}
        style={style}
        data-board-card=""
        {...{ [PEEK_TARGET_ATTR]: issue.id }}
        data-peeked={peeked ? "" : undefined}
        data-cursor={cursor ? "" : undefined}
        {...attributes}
        {...listeners}
        className={`group/card transition-opacity duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-none ${isDragging ? "opacity-30" : ""}`}
        onKeyDown={
          peek
            ? (e) => {
                // Space peeks the focused card (the card itself or its link,
                // never a picker button inside it). The board registers no
                // keyboard drag sensor, so Space is free here.
                if (e.key !== " " || e.repeat) return;
                if (e.target !== e.currentTarget && (e.target as HTMLElement).tagName !== "A") return;
                e.preventDefault();
                peek.toggle(issue.id);
              }
            : undefined
        }
      >
        <AppLink
          href={p.issueDetail(issueRouteRef(issue))}
          newTabTitle={issue.identifier}
          className={`group block transition-colors ${isDragging ? "pointer-events-none" : ""}`}
          {...peekLinkProps}
        >
          <BoardCardContent
            issue={issue}
            editable
            childProgress={childProgress}
            project={project}
          />
        </AppLink>
      </div>
    </IssueActionsContextMenu>
  );
});
