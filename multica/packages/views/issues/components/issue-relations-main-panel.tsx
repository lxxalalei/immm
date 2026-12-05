"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ChevronDown,
  ExternalLink,
  GitBranch,
  Link2,
  Plus,
  Search,
  X,
} from "@multica/ui/icons";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { Button } from "@multica/ui/components/ui/button";
import { cn } from "@multica/ui/lib/utils";
import { api, type IssueGitRefDTO } from "@multica/core/api";
import { useWorkspaceId } from "@multica/core/hooks";
import { useIssueStatuses } from "@multica/core/issue-statuses/hooks";
import { useUpdateIssueBlockers, useUpdateIssueBlocking, useAddIssueRelatedLink, useDeleteIssueGitRef, useRemoveIssueRelatedLink } from "@multica/core/issues/blockers";
import { issueDuplicatesOptions, issueLinksOptions } from "@multica/core/issues/queries";
import { useModalStore } from "@multica/core/modals";
import { issueRouteRef, useWorkspacePaths } from "@multica/core/paths";
import { searchIssues } from "@multica/core/search-index";
import type { Issue } from "@multica/core/types";
import { toast } from "sonner";
import { ActorAvatar } from "../../common/actor-avatar";
import { AppLink } from "../../navigation";
import { issueRelations } from "../utils/relations";
import { StatusIcon } from "./status-icon";

export type RelationCreateKind = "related" | "blocking" | "blocked_by" | "duplicate";
type LinkableRelationKind = Exclude<RelationCreateKind, "duplicate">;

interface UnifiedRelationItem {
  key: string;
  issueId: string;
  identifier: string;
  title: string;
  status: string;
  assigneeType?: string | null;
  assigneeId?: string | null;
  kind: "blocked_by" | "blocking" | "related" | "duplicate";
  relationLabel: string;
  viaStage?: boolean;
  onRemove?: () => void;
}

const RELATION_KIND_OPTIONS: { value: RelationCreateKind; label: string }[] = [
  { value: "related", label: "相关联 (relates to)" },
  { value: "blocking", label: "阻塞下游 (blocks)" },
  { value: "blocked_by", label: "被阻塞 (blocked by)" },
  { value: "duplicate", label: "标记重复 (duplicates)" },
];

export function IssueRelationsMainPanel({
  issue,
  readOnly = false,
  addingOpen,
  onAddingOpenChange,
  sectionRef,
}: {
  issue: Issue;
  readOnly?: boolean;
  addingOpen?: boolean;
  onAddingOpenChange?: (open: boolean) => void;
  sectionRef?: React.RefObject<HTMLDivElement | null>;
}) {
  const wsId = useWorkspaceId();
  const paths = useWorkspacePaths();
  const { categoryOf, colorOf, iconOf } = useIssueStatuses(wsId);
  const openModal = useModalStore((s) => s.open);

  const [collapsed, setCollapsed] = useState(false);
  const [localLinking, setLocalLinking] = useState(false);
  const isLinking = addingOpen ?? localLinking;
  const setLinking = (next: boolean) => {
    setLocalLinking(next);
    onAddingOpenChange?.(next);
    if (next) setCollapsed(false);
  };

  const [kind, setKind] = useState<RelationCreateKind>("related");
  const [queryText, setQueryText] = useState("");
  const [searchResults, setSearchResults] = useState<Issue[]>([]);
  const [searching, setSearching] = useState(false);
  const abortRef = useRef<AbortController | undefined>(undefined);

  const blockedByMutation = useUpdateIssueBlockers(wsId, issue.id);
  const blockingMutation = useUpdateIssueBlocking(wsId, issue.id);
  const addRelated = useAddIssueRelatedLink(wsId, issue.id);
  const removeRelated = useRemoveIssueRelatedLink(wsId, issue.id);
  const deleteGitRef = useDeleteIssueGitRef(wsId, issue.id);

  const linksEnabled = Boolean(wsId && issue.id && typeof api?.listIssueLinks === "function");
  const duplicatesEnabled = Boolean(wsId && issue.id && typeof api?.listIssueDuplicates === "function");

  const { data: linksData } = useQuery({
    ...issueLinksOptions(wsId, issue.id),
    enabled: linksEnabled,
  });
  const { data: dupData } = useQuery({
    ...issueDuplicatesOptions(wsId, issue.id),
    enabled: duplicatesEnabled,
  });

  const blockerRelations = issueRelations(issue, dupData?.duplicates);
  const relatedLinks = linksData?.related ?? [];
  const gitRefs: IssueGitRefDTO[] = linksData?.git_refs ?? [];

  const unifiedRows = useMemo<UnifiedRelationItem[]>(() => {
    const list: UnifiedRelationItem[] = [];
    for (const b of blockerRelations.blockedBy) {
      list.push({
        key: `blocked_by:${b.id}`,
        issueId: b.id,
        identifier: b.identifier,
        title: b.title,
        status: b.status,
        kind: "blocked_by",
        relationLabel: "被阻塞",
        viaStage: b.via === "stage",
        onRemove:
          !readOnly && b.via === "manual"
            ? () => {
                blockedByMutation.mutate(
                  { remove_blocked_by: [b.id] },
                  {
                    onSuccess: () => toast.success(`已移除前置阻塞 ${b.identifier}`),
                    onError: (e) => toast.error(e instanceof Error ? e.message : "移除失败"),
                  },
                );
              }
            : undefined,
      });
    }
    for (const d of blockerRelations.blocking) {
      list.push({
        key: `blocking:${d.id}`,
        issueId: d.id,
        identifier: d.identifier,
        title: d.title,
        status: d.status,
        kind: "blocking",
        relationLabel: "阻塞下游",
        viaStage: d.via === "stage",
        onRemove:
          !readOnly && d.via === "manual"
            ? () => {
                blockingMutation.mutate(
                  { dependentId: d.id, remove: true },
                  {
                    onSuccess: () => toast.success(`已移除下游阻塞 ${d.identifier}`),
                    onError: (e) => toast.error(e instanceof Error ? e.message : "移除失败"),
                  },
                );
              }
            : undefined,
      });
    }
    for (const rel of relatedLinks) {
      list.push({
        key: `related:${rel.issue_id}`,
        issueId: rel.issue_id,
        identifier: rel.identifier,
        title: rel.title,
        status: rel.status,
        assigneeType: rel.assignee_type,
        assigneeId: rel.assignee_id,
        kind: "related",
        relationLabel: "相关联",
        onRemove: !readOnly
          ? () => {
              removeRelated.mutate(rel.issue_id, {
                onSuccess: () => toast.success(`已解除与 ${rel.identifier} 的关联`),
                onError: (e) => toast.error(e instanceof Error ? e.message : "解除失败"),
              });
            }
          : undefined,
      });
    }
    for (const dup of blockerRelations.duplicates) {
      list.push({
        key: `duplicate:${dup.id}`,
        issueId: dup.id,
        identifier: dup.identifier,
        title: dup.title,
        status: dup.status,
        kind: "duplicate",
        relationLabel: "重复工单",
      });
    }
    return list;
  }, [
    blockerRelations.blockedBy,
    blockerRelations.blocking,
    blockerRelations.duplicates,
    relatedLinks,
    readOnly,
    blockedByMutation,
    blockingMutation,
    removeRelated,
  ]);

  const excludeIds = useMemo(() => {
    const ids = new Set<string>([issue.id]);
    for (const row of unifiedRows) {
      ids.add(row.issueId);
    }
    return ids;
  }, [issue.id, unifiedRows]);

  useEffect(() => {
    if (!isLinking) {
      abortRef.current?.abort();
      return;
    }
    const timer = setTimeout(async () => {
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      setSearching(true);
      try {
        const trimmed = queryText.trim();
        const items = trimmed
          ? (
              await searchIssues({
                q: trimmed,
                limit: 12,
                include_closed: true,
                signal: ctrl.signal,
              })
            ).issues
          : typeof api?.listIssues === "function"
            ? (await api.listIssues({ limit: 12 })).issues
            : [];
        if (!ctrl.signal.aborted) {
          setSearchResults(items.filter((cand) => !excludeIds.has(cand.id)));
        }
      } catch {
        if (!ctrl.signal.aborted) setSearchResults([]);
      } finally {
        if (!ctrl.signal.aborted) setSearching(false);
      }
    }, queryText.trim() ? 220 : 0);

    return () => {
      clearTimeout(timer);
      abortRef.current?.abort();
    };
  }, [isLinking, queryText, excludeIds]);

  const mutationPending =
    blockedByMutation.isPending ||
    blockingMutation.isPending ||
    addRelated.isPending ||
    removeRelated.isPending ||
    deleteGitRef.isPending;

  const attachRelation = async (
    targetId: string,
    targetIdentifier: string,
    relKind: LinkableRelationKind,
    toastVerb: string,
  ) => {
    if (relKind === "related") {
      await addRelated.mutateAsync(targetId);
    } else if (relKind === "blocked_by") {
      await blockedByMutation.mutateAsync({ blocked_by: [targetId] });
    } else {
      await blockingMutation.mutateAsync({ dependentId: targetId });
    }
    toast.success(`${toastVerb} ${targetIdentifier}`);
  };

  const handleLinkTarget = async (target: Issue) => {
    if (mutationPending) return;
    if (kind === "duplicate") {
      setLinking(false);
      setQueryText("");
      openModal("issue-mark-duplicate", { issueId: issue.id });
      return;
    }
    try {
      await attachRelation(target.id, target.identifier, kind, "已关联");
      setQueryText("");
      setLinking(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "添加关联失败");
    }
  };

  const handleOpenCreateLinkedModal = () => {
    openModal("create-issue", {
      ...(issue.project_id ? { project_id: issue.project_id } : {}),
      link_relation: {
        source_issue_id: issue.id,
        source_issue_identifier: issue.identifier,
        kind: "related",
      },
    });
  };

  const totalRelations = unifiedRows.length + blockerRelations.restricted;

  return (
    <div ref={sectionRef} className="mt-7 group/relations">
      <div className="mb-2 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setCollapsed((v) => !v)}
          className="inline-flex items-center gap-1.5 text-body font-medium text-foreground hover:text-foreground/80 transition-colors"
        >
          <ChevronDown
            className={cn(
              "h-3.5 w-3.5 text-muted-foreground transition-transform duration-150",
              collapsed && "-rotate-90",
            )}
          />
          <span>关联工单</span>
          <span className="inline-flex items-center rounded-full bg-muted/60 px-2 py-0.5 text-micro font-medium tabular-nums text-muted-foreground">
            {totalRelations}
          </span>
        </button>

        {!readOnly && (
          <div className="flex items-center gap-0.5">
            <IconButton
              label="关联已有工单"
              tooltipSide="bottom"
              size="icon-xs"
              variant={isLinking ? "secondary" : "ghost"}
              onClick={() => setLinking(!isLinking)}
              className="h-7 w-7 text-muted-foreground hover:text-foreground"
            >
              <Link2 className="h-3.5 w-3.5" />
            </IconButton>
            <IconButton
              label="新建并关联工单"
              tooltipSide="bottom"
              size="icon-xs"
              variant="ghost"
              onClick={handleOpenCreateLinkedModal}
              className="h-7 w-7 text-muted-foreground hover:text-foreground"
            >
              <Plus className="h-4 w-4" />
            </IconButton>
          </div>
        )}
      </div>

      {!collapsed && (
        <div className="space-y-2.5">
          {isLinking && !readOnly && (
            <div className="rounded-lg border border-border bg-card p-2.5 space-y-2 shadow-2xs">
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="关联类型"
                  value={kind}
                  onChange={(e) => {
                    const nextKind = e.target.value as RelationCreateKind;
                    setKind(nextKind);
                    if (nextKind === "duplicate") {
                      setLinking(false);
                      openModal("issue-mark-duplicate", { issueId: issue.id });
                    }
                  }}
                  className="h-7 rounded-md border border-border bg-background px-2 text-xs font-medium text-foreground outline-none focus:border-ring"
                >
                  {RELATION_KIND_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>

                <div className="relative flex-1 min-w-[200px]">
                  <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                  <input
                    type="text"
                    autoFocus
                    value={queryText}
                    onChange={(e) => setQueryText(e.target.value)}
                    placeholder="搜索工单编号或标题关键词..."
                    className="h-7 w-full rounded-md border border-border bg-background pl-7 pr-2 text-xs text-foreground outline-none focus:border-ring"
                  />
                </div>

                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  onClick={() => {
                    setLinking(false);
                    setQueryText("");
                  }}
                  className="h-7 px-2 text-xs text-muted-foreground"
                >
                  取消
                </Button>
              </div>

              <div className="max-h-44 overflow-y-auto divide-y divide-border/50 rounded-md border border-border/70 bg-background/70">
                {searching ? (
                  <div className="px-3 py-2 text-xs text-muted-foreground">
                    正在检索工作区工单...
                  </div>
                ) : searchResults.length === 0 ? (
                  <div className="px-3 py-2 text-xs text-muted-foreground">
                    未找到可关联的其他工单
                  </div>
                ) : (
                  searchResults.map((cand) => (
                    <button
                      key={cand.id}
                      type="button"
                      disabled={mutationPending}
                      onClick={() => void handleLinkTarget(cand)}
                      className="flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-accent/60 disabled:opacity-50"
                    >
                      <span className="flex min-w-0 flex-1 items-center gap-2">
                        <StatusIcon
                          status={cand.status}
                          category={categoryOf(cand.status)}
                          color={colorOf(cand.status)}
                          icon={iconOf(cand.status)}
                          className="size-3.5 shrink-0"
                        />
                        <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                          {cand.identifier}
                        </span>
                        <span className="truncate text-foreground">{cand.title}</span>
                      </span>
                      <span className="shrink-0 text-[11px] text-muted-foreground">
                        选择关联
                      </span>
                    </button>
                  ))
                )}
              </div>
            </div>
          )}

          {unifiedRows.length > 0 && (
            <div className="overflow-hidden rounded-lg border bg-card/30 divide-y divide-border/60">
              {unifiedRows.map((row) => (
                <div
                  key={row.key}
                  className="group/linkrow flex items-center justify-between gap-2 px-3 py-2 transition-colors hover:bg-accent/40"
                >
                  <AppLink
                    href={paths.issueDetail(issueRouteRef({ id: row.issueId, identifier: row.identifier }))}
                    title={`${row.relationLabel} · ${row.title}`}
                    className="flex min-w-0 flex-1 items-center gap-2"
                  >
                    <StatusIcon
                      status={row.status}
                      category={categoryOf(row.status)}
                      color={colorOf(row.status)}
                      icon={iconOf(row.status)}
                      className="size-3.5 shrink-0"
                    />
                    <span className="shrink-0 font-mono text-caption text-muted-foreground tabular-nums">
                      {row.identifier}
                    </span>
                    <span className="truncate text-body text-foreground group-hover/linkrow:underline">
                      {row.title}
                    </span>
                  </AppLink>

                  <div className="flex shrink-0 items-center gap-1.5">
                    {row.viaStage && (
                      <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                        阶段自动
                      </span>
                    )}
                    {row.assigneeType && row.assigneeId && (
                      <ActorAvatar
                        actorType={row.assigneeType}
                        actorId={row.assigneeId}
                        size="xs"
                      />
                    )}
                    {row.onRemove && (
                      <Button
                        type="button"
                        size="icon-xs"
                        variant="ghost"
                        disabled={mutationPending}
                        aria-label={`移除关联 ${row.identifier}`}
                        onClick={row.onRemove}
                        className="size-6 text-muted-foreground opacity-0 transition-opacity hover:text-destructive group-hover/linkrow:opacity-100 focus-visible:opacity-100"
                      >
                        <X className="size-3.5" />
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          {blockerRelations.restricted > 0 && (
            <div className="rounded-md border border-dashed border-border/70 px-3 py-1.5 text-xs text-muted-foreground">
              另有 {blockerRelations.restricted} 条受权限限制的关联前置任务未展示
            </div>
          )}

          {gitRefs.length > 0 && (
            <div className="space-y-1.5 pt-1">
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
                <GitBranch className="size-3" />
                <span>代码仓库与提交关联 ({gitRefs.length})</span>
              </div>
              <div className="overflow-hidden rounded-lg border bg-card/30 divide-y divide-border/60">
                {gitRefs.map((ref) => (
                  <div
                    key={ref.id}
                    className="group/gitref flex items-center justify-between gap-2 px-3 py-1.5 text-xs"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-2">
                      <span className="shrink-0 rounded border border-border bg-muted/50 px-1.5 py-0.5 font-mono text-[10px] text-foreground">
                        {ref.repoName}
                      </span>
                      <span className="truncate font-mono text-foreground" title={ref.refPath}>
                        {ref.refPath}
                      </span>
                      {ref.branch && (
                        <span className="shrink-0 rounded bg-muted/60 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                          {ref.branch}
                        </span>
                      )}
                      {ref.commitSha && (
                        <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                          @{ref.commitSha.slice(0, 7)}
                        </span>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      {ref.webUrl && (
                        <a
                          href={ref.webUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex size-6 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
                          title="查看代码链接"
                        >
                          <ExternalLink className="size-3" />
                        </a>
                      )}
                      {!readOnly && (
                        <Button
                          type="button"
                          size="icon-xs"
                          variant="ghost"
                          disabled={mutationPending}
                          aria-label={`移除代码引用 ${ref.refPath}`}
                          onClick={() =>
                            deleteGitRef.mutate(ref.id, {
                              onSuccess: () => toast.success("已移除代码引用"),
                              onError: (e) => toast.error(e instanceof Error ? e.message : "移除失败"),
                            })
                          }
                          className="size-6 text-muted-foreground opacity-0 transition-opacity hover:text-destructive group-hover/gitref:opacity-100 focus-visible:opacity-100"
                        >
                          <X className="size-3.5" />
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
