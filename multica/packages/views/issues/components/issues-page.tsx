"use client";

import { useCallback, useContext, useEffect, useMemo, useState } from "react";
import { Layers, ListTodo, MessageSquare, Plus } from "@multica/ui/icons";
import { Button } from "@multica/ui/components/ui/button";
import { api } from "@multica/core/api";
import { useWorkspaceId } from "@multica/core/hooks";
import { issueListOptions } from "@multica/core/issues/queries";
import { useIssueOpeningStore } from "@multica/core/issues/stores/issue-opening-store";
import { useIssuesScope } from "@multica/core/issues/stores/issues-scope-store";
import { useWorkspacePaths, useWorkspaceSlug } from "@multica/core/paths";
import { projectListOptions } from "@multica/core/projects/queries";
import {
  formatProjectIssueKey,
  issueJiraKey,
  issueSprintId,
  useExternalTaskLinksMap,
  useProjectCodeMap,
  useSprintsData,
} from "@multica/core/sprints";
import type { Issue, Project } from "@multica/core/types";
import { QueryClientContext, useQuery } from "@tanstack/react-query";
import { useStartChatWithDraft } from "../../chat/use-start-chat-with-draft";
import { useT } from "../../i18n";
import { IssueViewHeader } from "../../issue-views/view-header";
import { CollectionPageState } from "../../layout/collection-page";
import { PageHeader } from "../../layout/page-header";
import { useOptionalNavigation } from "../../navigation";
import {
  SprintHeaderActions,
  SprintPlanningWorkspace,
  SprintScopeTabs,
  type SprintScopeValue,
} from "../../sprints";
import { IssueSurface } from "../surface/issue-surface";

const WORKSPACE_BASE = { kind: "workspace" } as const;
const EMPTY_PROJECTS: Project[] = [];
const EMPTY_ISSUES: Issue[] = [];
const PEEK_DEFAULT_MIGRATION_KEY = "multica_unified_peek_v1";

function IssuesEmptyState({
  canCreate,
  onOpenCreate,
  startChat,
}: {
  canCreate: boolean;
  onOpenCreate: () => void;
  startChat: ((prompt: string) => void) | null;
}) {
  const { t } = useT("issues");
  return (
    <CollectionPageState
      icon={ListTodo}
      title={t(($) => $.page.empty_title)}
      description={t(($) => $.page.empty_description)}
      actions={
        canCreate && (
          <>
            <Button size="sm" onClick={onOpenCreate}>
              <Plus aria-hidden="true" />
              {t(($) => $.views.new_issue)}
            </Button>
            {startChat ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => startChat(t(($) => $.page.break_down_prompt))}
              >
                <MessageSquare aria-hidden="true" />
                {t(($) => $.page.break_down_with_chat)}
              </Button>
            ) : null}
          </>
        )
      }
    />
  );
}

function AgileIssuesPage() {
  const wsId = useWorkspaceId();
  const p = useWorkspacePaths();
  const nav = useOptionalNavigation();
  const scope = useIssuesScope("issues");
  const startChat = useStartChatWithDraft();

  useEffect(() => {
    try {
      if (window.localStorage.getItem(PEEK_DEFAULT_MIGRATION_KEY) !== "1") {
        useIssueOpeningStore.getState().setOpenMode("peek");
        window.localStorage.setItem(PEEK_DEFAULT_MIGRATION_KEY, "1");
      }
    } catch {
      // Ignore storage access restrictions
    }
  }, []);

  const urlTab = nav?.searchParams.get("tab");
  const urlSprintParam = nav?.searchParams.get("sprint");
  const urlIssueParam = nav?.searchParams.get("issue");
  const selectedSprint: SprintScopeValue =
    urlTab === "planning"
      ? "planning"
      : urlSprintParam === "active" || urlSprintParam === "backlog" || urlSprintParam
        ? urlSprintParam
        : "all";
  const [externalOnly, setExternalOnly] = useState(false);

  const { data: projects = EMPTY_PROJECTS } = useQuery({
    ...projectListOptions(wsId),
    enabled: Boolean(wsId),
  });
  const { data: allIssues = EMPTY_ISSUES } = useQuery({
    ...issueListOptions(wsId),
    enabled: Boolean(wsId) && Boolean(urlIssueParam),
  });

  const projectCodeMap = useProjectCodeMap(wsId);

  const resolvedPeekIssueId = useMemo(() => {
    const raw = (urlIssueParam ?? "").trim();
    if (!raw) return null;
    const upper = raw.toUpperCase();
    const hit = allIssues.find(
      (i) =>
        i.id === raw ||
        i.identifier.toUpperCase() === upper ||
        formatProjectIssueKey(i, projectCodeMap).toUpperCase() === upper ||
        issueJiraKey(i) === upper,
    );
    return hit?.id ?? null;
  }, [allIssues, urlIssueParam, projectCodeMap]);

  const { activeSprint, assignments } = useSprintsData(wsId);
  const { isActiveOrPendingIssue } = useExternalTaskLinksMap(wsId);

  const handleSelectSprint = useCallback(
    (next: SprintScopeValue) => {
      if (!nav) return;
      const qs = new URLSearchParams(nav.searchParams.toString());
      qs.delete("issue");
      if (next === "planning") {
        qs.set("tab", "planning");
        qs.delete("sprint");
      } else {
        qs.delete("tab");
        if (next === "all") qs.delete("sprint");
        else qs.set("sprint", next);
      }
      const suffix = qs.toString();
      nav.push(suffix ? `${p.issues()}?${suffix}` : p.issues());
    },
    [nav, p],
  );

  const resolvedTargetSprintId =
    selectedSprint === "active"
      ? activeSprint?.id ?? null
      : selectedSprint !== "all" &&
          selectedSprint !== "backlog" &&
          selectedSprint !== "planning"
        ? selectedSprint
        : null;

  const clientFilter = useMemo(() => {
    const needsSprintFilter =
      selectedSprint !== "all" && selectedSprint !== "planning";
    if (!needsSprintFilter && !externalOnly) return undefined;
    return (issue: Issue) => {
      if (externalOnly && !isActiveOrPendingIssue(issue)) return false;
      if (!needsSprintFilter) return true;
      const sid = issueSprintId(issue, assignments);
      if (selectedSprint === "backlog") return !sid;
      if (selectedSprint === "active") {
        if (!activeSprint) return true;
        return sid === activeSprint.id;
      }
      return sid === resolvedTargetSprintId;
    };
  }, [
    selectedSprint,
    externalOnly,
    isActiveOrPendingIssue,
    assignments,
    activeSprint,
    resolvedTargetSprintId,
  ]);

  if (selectedSprint === "planning") {
    return (
      <div className="flex flex-1 min-h-0 flex-col">
        <PageHeader>
          <div className="flex min-w-0 flex-1 items-center gap-2 overflow-x-clip">
            <Layers className="size-4 shrink-0 text-muted-foreground" />
            <h1 className="shrink-0 text-body font-medium text-foreground">
              工作任务
            </h1>
            <SprintScopeTabs
              selectedSprint="planning"
              onSelectSprint={handleSelectSprint}
            />
          </div>
          <SprintHeaderActions
            selectedSprint="planning"
            externalOnly={externalOnly}
            onToggleExternalOnly={() => setExternalOnly((v) => !v)}
            projects={projects}
          />
        </PageHeader>
        <SprintPlanningWorkspace
          initialPeekIssueId={resolvedPeekIssueId}
          onSwitchToBoard={(sprintId) => handleSelectSprint(sprintId)}
        />
      </div>
    );
  }

  return (
    <div className="flex flex-1 min-h-0 flex-col">
      <IssueSurface
        scope={{ type: "workspace", actorKind: scope }}
        modes={["board", "list", "table", "swimlane"]}
        batchToolbar="list"
        createDefaults={selectedSprint === "backlog" ? { status: "backlog" } : undefined}
        clientFilter={clientFilter}
        showClientEmpty={clientFilter ? () => true : undefined}
        initialPeekIssueId={resolvedPeekIssueId}
        renderHeader={({ controller }) => (
          <IssueViewHeader
            controller={controller}
            base={WORKSPACE_BASE}
            afterTitle={
              <SprintScopeTabs
                selectedSprint={selectedSprint}
                onSelectSprint={handleSelectSprint}
              />
            }
            trailing={
              <SprintHeaderActions
                selectedSprint={selectedSprint}
                externalOnly={externalOnly}
                onToggleExternalOnly={() => setExternalOnly((v) => !v)}
                projects={projects}
              />
            }
          />
        )}
        renderEmpty={({ controller, canCreate }) => (
          <IssuesEmptyState
            canCreate={canCreate}
            onOpenCreate={() => controller.openCreateIssue()}
            startChat={startChat}
          />
        )}
      />
    </div>
  );
}

export function IssuesPage() {
  const queryClient = useContext(QueryClientContext);
  const wsSlug = useWorkspaceSlug();
  const scope = useIssuesScope("issues");
  const startChat = useStartChatWithDraft();

  const canUseAgileSurface =
    Boolean(queryClient) &&
    Boolean(wsSlug) &&
    typeof api?.listSprints === "function";

  if (canUseAgileSurface) {
    return <AgileIssuesPage />;
  }

  return (
    <div className="flex flex-1 min-h-0 flex-col">
      <IssueSurface
        scope={{ type: "workspace", actorKind: scope }}
        modes={["board", "list", "table", "swimlane"]}
        batchToolbar="list"
        renderHeader={({ controller }) => (
          <IssueViewHeader controller={controller} base={WORKSPACE_BASE} />
        )}
        renderEmpty={({ controller, canCreate }) => (
          <IssuesEmptyState
            canCreate={canCreate}
            onOpenCreate={() => controller.openCreateIssue()}
            startChat={startChat}
          />
        )}
      />
    </div>
  );
}
