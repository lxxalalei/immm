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
  Settings2,
  X,
} from "@multica/ui/icons";
import { IconButton } from "@multica/ui/components/common/icon-button";
import { Button } from "@multica/ui/components/ui/button";
import { cn } from "@multica/ui/lib/utils";
import {
  api,
  type IssueGitRefDTO,
  type IssueLinkTypeDTO,
} from "@multica/core/api";
import { useWorkspaceId } from "@multica/core/hooks";
import { useIssueStatuses } from "@multica/core/issue-statuses/hooks";
import {
  useAddIssueRelatedLink,
  useAddIssueTypedLink,
  useDeleteIssueGitRef,
  useRemoveIssueRelatedLink,
  useUpdateIssueBlockers,
  useUpdateIssueBlocking,
} from "@multica/core/issues/blockers";
import {
  issueDuplicatesOptions,
  issueLinksOptions,
  issueLinkTypeListOptions,
} from "@multica/core/issues/queries";
import { useModalStore } from "@multica/core/modals";
import { issueRouteRef, useWorkspacePaths } from "@multica/core/paths";
import { searchIssues } from "@multica/core/search-index";
import type { Issue } from "@multica/core/types";
import { toast } from "sonner";
import { ActorAvatar } from "../../common/actor-avatar";
import { AppLink } from "../../navigation";
import { issueRelations } from "../utils/relations";
import { StatusIcon } from "./status-icon";

export type RelationCreateKind = string;

interface UnifiedRelationItem {
  key: string;
  issueId: string;
  identifier: string;
  title: string;
  status: string;
  assigneeType?: string | null;
  assigneeId?: string | null;
  groupKey: string;
  relationLabel: string;
  viaStage?: boolean;
  onRemove?: () => void;
}

interface RelationSelectOption {
  value: string;
  label: string;
  kind: "related" | "blocking" | "blocked_by" | "typed";
  linkTypeId?: string;
  direction?: "outward" | "inward";
}

const FALLBACK_LINK_TYPES: Pick<
  IssueLinkTypeDTO,
  "id" | "key" | "name" | "outward_label" | "inward_label" | "is_system"
>[] = [
  { id: "builtin:blocks", key: "blocks", name: "阻塞", outward_label: "阻塞", inward_label: "被阻塞", is_system: true },
  { id: "builtin:clones", key: "clones", name: "克隆", outward_label: "克隆", inward_label: "被克隆", is_system: true },
  { id: "builtin:duplicates", key: "duplicates", name: "重复", outward_label: "重复", inward_label: "被重复", is_system: true },
  { id: "builtin:relates", key: "relates", name: "相关", outward_label: "相关", inward_label: "相关", is_system: true },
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

  const [selectedOptionValue, setSelectedOptionValue] = useState<string>("related");
  const [queryText, setQueryText] = useState("");
  const [searchResults, setSearchResults] = useState<Issue[]>([]);
  const [searching, setSearching] = useState(false);
  const abortRef = useRef<AbortController | undefined>(undefined);

  const blockedByMutation = useUpdateIssueBlockers(wsId, issue.id);
  const blockingMutation = useUpdateIssueBlocking(wsId, issue.id);
  const addRelated = useAddIssueRelatedLink(wsId, issue.id);
  const addTyped = useAddIssueTypedLink(wsId, issue.id);
  const removeRelated = useRemoveIssueRelatedLink(wsId, issue.id);
  const deleteGitRef = useDeleteIssueGitRef(wsId, issue.id);

  const linksEnabled = Boolean(wsId && issue.id && typeof api?.listIssueLinks === "function");
  const duplicatesEnabled = Boolean(wsId && issue.id && typeof api?.listIssueDuplicates === "function");
  const linkTypesEnabled = Boolean(wsId && typeof api?.listIssueLinkTypes === "function");

  const { data: linksData } = useQuery({
    ...issueLinksOptions(wsId, issue.id),
    enabled: linksEnabled,
  });
  const { data: dupData } = useQuery({
    ...issueDuplicatesOptions(wsId, issue.id),
    enabled: duplicatesEnabled,
  });
  const { data: fetchedLinkTypes } = useQuery({
    ...issueLinkTypeListOptions(wsId),
    enabled: linkTypesEnabled,
  });

  const linkTypes = fetchedLinkTypes && fetchedLinkTypes.length > 0 ? fetchedLinkTypes : FALLBACK_LINK_TYPES;

  const relationOptions = useMemo<RelationSelectOption[]>(() => {
    const opts: RelationSelectOption[] = [];
    for (const lt of linkTypes) {
      if (lt.key === "relates") {
        opts.push({
          value: "related",
          label: lt.outward_label || lt.name,
          kind: "related",
        });
        continue;
      }
      if (lt.key === "blocks") {
        opts.push({
          value: "blocking",
          label: lt.outward_label || "阻塞",
          kind: "blocking",
        });
        opts.push({
          value: "blocked_by",
          label: lt.inward_label || "被阻塞",
          kind: "blocked_by",
        });
        continue;
      }
      const isPersistedType = !lt.id.startsWith("builtin:");
      if (!isPersistedType) {
        if (lt.key === "duplicates") {
          opts.push({ value: "duplicate", label: lt.outward_label, kind: "typed", linkTypeId: lt.id, direction: "outward" });
        }
        continue;
      }
      opts.push({
        value: `typed:${lt.id}:outward`,
        label: lt.outward_label,
        kind: "typed",
        linkTypeId: lt.id,
        direction: "outward",
      });
      if (lt.inward_label && lt.inward_label !== lt.outward_label) {
        opts.push({
          value: `typed:${lt.id}:inward`,
          label: lt.inward_label,
          kind: "typed",
          linkTypeId: lt.id,
          direction: "inward",
        });
      }
    }
    return opts;
  }, [linkTypes]);

  const activeOption = useMemo(() => {
    return (
      relationOptions.find((o) => o.value === selectedOptionValue) ??
      relationOptions[0] ?? { value: "related", label: "相关", kind: "related" as const }
    );
  }, [relationOptions, selectedOptionValue]);

  const blockerRelations = issueRelations(issue, dupData?.duplicates);
  const relatedLinks = linksData?.related ?? [];
  const typedLinks = linksData?.typed_links ?? [];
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
        groupKey: "blocked_by",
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
        groupKey: "blocking",
        relationLabel: "阻塞",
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
    for (const tl of typedLinks) {
      list.push({
        key: `typed:${tl.id}`,
        issueId: tl.issue_id,
        identifier: tl.identifier,
        title: tl.title,
        status: tl.status,
        assigneeType: tl.assignee_type,
        assigneeId: tl.assignee_id,
        groupKey: `typed:${tl.link_type_id}:${tl.direction}`,
        relationLabel: tl.relation_label,
        onRemove: !readOnly
          ? () => {
              removeRelated.mutate(tl.id, {
                onSuccess: () => toast.success(`已移除「${tl.relation_label}」关联 ${tl.identifier}`),
                onError: (e) => toast.error(e instanceof Error ? e.message : "移除失败"),
              });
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
        groupKey: "related",
        relationLabel: "相关",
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
        groupKey: "duplicate_legacy",
        relationLabel: "被重复",
      });
    }
    return list;
  }, [
    blockerRelations.blockedBy,
    blockerRelations.blocking,
    blockerRelations.duplicates,
    typedLinks,
    relatedLinks,
    readOnly,
    blockedByMutation,
    blockingMutation,
    removeRelated,
  ]);

  const groupedRows = useMemo(() => {
    const groups: { key: string; label: string; items: UnifiedRelationItem[] }[] = [];
    const byKey = new Map<string, { key: string; label: string; items: UnifiedRelationItem[] }>();
    for (const row of unifiedRows) {
      let group = byKey.get(row.groupKey);
      if (!group) {
        group = { key: row.groupKey, label: row.relationLabel, items: [] };
        byKey.set(row.groupKey, group);
        groups.push(group);
      }
      group.items.push(row);
    }
    return groups;
  }, [unifiedRows]);

  const excludeIds = useMemo(() => {
    const ids = new Set<string>([issue.id]);
    for (const row of unifiedRows) {
      if (row.groupKey === activeOption.value) {
        ids.add(row.issueId);
      }
    }
    return ids;
  }, [issue.id, unifiedRows, activeOption.value]);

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
    addTyped.isPending ||
    removeRelated.isPending ||
    deleteGitRef.isPending;

  const handleLinkTarget = async (target: Issue) => {
    if (mutationPending) return;
    if (activeOption.value === "duplicate") {
      setLinking(false);
      setQueryText("");
      openModal("issue-mark-duplicate", { issueId: issue.id });
      return;
    }
    try {
      if (activeOption.kind === "related") {
        await addRelated.mutateAsync(target.id);
      } else if (activeOption.kind === "blocked_by") {
        await blockedByMutation.mutateAsync({ blocked_by: [target.id] });
      } else if (activeOption.kind === "blocking") {
        await blockingMutation.mutateAsync({ dependentId: target.id });
      } else if (activeOption.linkTypeId && activeOption.direction) {
        await addTyped.mutateAsync({
          targetIssueId: target.id,
          linkTypeId: activeOption.linkTypeId,
          direction: activeOption.direction,
        });
      }
      toast.success(`已添加「${activeOption.label}」关联 ${target.identifier}`);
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

  const linkTypesSettingsHref =
    typeof paths?.settings === "function" ? `${paths.settings()}?tab=link-types` : null;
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
            {linkTypesSettingsHref && (
              <AppLink
                href={linkTypesSettingsHref}
                title="配置任务关联类型"
                className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground opacity-0 transition-opacity hover:bg-accent hover:text-foreground group-hover/relations:opacity-100 focus-visible:opacity-100"
              >
                <Settings2 className="h-3.5 w-3.5" />
              </AppLink>
            )}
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
        <div className="space-y-3">
          {isLinking && !readOnly && (
            <div className="rounded-lg border border-border bg-card p-2.5 space-y-2 shadow-2xs">
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="关联类型"
                  value={activeOption.value}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    setSelectedOptionValue(nextVal);
                    if (nextVal === "duplicate") {
                      setLinking(false);
                      openModal("issue-mark-duplicate", { issueId: issue.id });
                    }
                  }}
                  className="h-7 rounded-md border border-border bg-background px-2 text-xs font-medium text-foreground outline-none focus:border-ring"
                >
                  {relationOptions.map((opt) => (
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
                        {activeOption.label}
                      </span>
                    </button>
                  ))
                )}
              </div>
            </div>
          )}

          {groupedRows.map((group) => (
            <div key={group.key} className="space-y-1">
              <div className="px-0.5 text-[11px] font-medium text-muted-foreground">
                {group.label}
              </div>
              <div className="overflow-hidden rounded-lg border bg-card/30 divide-y divide-border/60">
                {group.items.map((row) => (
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
            </div>
          ))}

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
