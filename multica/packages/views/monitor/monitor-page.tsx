"use client";

import { useEffect, useMemo, useState } from "react";
import type {
  IssueRdStateDTO,
  IssueRdTaskSummary,
  MonitorRuntimeStat,
} from "@multica/core/api";
import { useWorkspaceId } from "@multica/core/hooks";
import { useWorkspacePaths } from "@multica/core/paths";
import {
  useMonitorOverview,
  useRdLoopMutations,
} from "@multica/core/sprints";
import { Button } from "@multica/ui/components/ui/button";
import { cn } from "@multica/ui/lib/utils";
import {
  Activity,
  AlertCircle,
  Bot,
  CheckCircle2,
  Clock,
  Cpu,
  GitBranch,
  Layers,
  Lock,
  PanelRight,
  RefreshCw,
  Settings,
  Workflow,
} from "@multica/ui/icons";
import { toast } from "sonner";
import { IssuePeekHost } from "../issues/components/issue-peek";
import { useIssuePeekActions } from "../issues/surface/peek-context";
import { PageHeader } from "../layout/page-header";
import { AppLink } from "../navigation";

type MonitorTab = "gates" | "pipeline" | "runs";

function formatElapsed(sec: number): string {
  if (!sec || sec < 1) return "<1s";
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}m${s > 0 ? ` ${s}s` : ""}`;
}

function stageText(stage: string): string {
  switch (stage) {
    case "triage":
      return "待分诊";
    case "planning":
      return "方案准备";
    case "awaiting_dev_gate":
      return "待确认前置门禁";
    case "developing":
      return "执行推进中";
    case "code_review":
      return "细节审阅中";
    case "qa_verifying":
      return "结果核验中";
    case "awaiting_qa_gate":
      return "待确认放行";
    case "released":
      return "已放行";
    case "failed":
      return "异常阻塞";
    default:
      return stage;
  }
}

function actionLabel(action: string): string {
  switch (action) {
    case "submit_plan":
      return "提交前置说明";
    case "approve_dev":
      return "批准进入下一阶段";
    case "reject_dev":
      return "打回方案";
    case "run_qa":
      return "发起核验清单";
    case "approve_release":
      return "通过放行确认";
    case "reject_release":
      return "打回返工";
    case "switch_runtime":
      return "切换 Runtime";
    case "ci_triage":
      return "外部事件自动建单";
    default:
      return action;
  }
}

function MonitorContent() {
  const wsId = useWorkspaceId();
  const p = useWorkspacePaths();
  const peek = useIssuePeekActions();
  const { data: overview, isLoading, isFetching, refetch } = useMonitorOverview(wsId);
  const {
    decidePlanGate,
    decideQaGate,
    updateRdConfig,
  } = useRdLoopMutations(wsId);

  const [tab, setTab] = useState<MonitorTab>("gates");
  const [projectFilter, setProjectFilter] = useState<string>("all");

  // Publish ordered issues to PeekHost so J/K keyboard stepping works seamlessly.
  const displayedGateIssues = useMemo(() => {
    const items = overview?.gate_queue ?? [];
    if (projectFilter === "all") return items;
    return items.filter(
      (i) => (i.project_key ?? "").toUpperCase() === projectFilter,
    );
  }, [overview?.gate_queue, projectFilter]);

  const displayedPipelineIssues = useMemo(() => {
    const items = overview?.pipeline_issues ?? [];
    if (projectFilter === "all") return items;
    return items.filter(
      (i) => (i.project_key ?? "").toUpperCase() === projectFilter,
    );
  }, [overview?.pipeline_issues, projectFilter]);

  useEffect(() => {
    const list =
      tab === "gates" ? displayedGateIssues : displayedPipelineIssues;
    if (list.length === 0) return;
    peek?.publishColumns([list.map((item) => item.issue_id)]);
  }, [tab, displayedGateIssues, displayedPipelineIssues, peek]);

  const handleQuickPlanDecision = async (
    item: IssueRdStateDTO,
    decision: "approved" | "rejected",
  ) => {
    try {
      await decidePlanGate.mutateAsync({
        issueId: item.issue_id,
        decision,
        note: decision === "rejected" ? "审批打回补充" : undefined,
        source_system: "multica",
      });
      toast.success(
        decision === "approved"
          ? `${item.issue_key} 已批准继续`
          : `${item.issue_key} 已打回修改`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "操作失败");
    }
  };

  const handleQuickQaDecision = async (
    item: IssueRdStateDTO,
    decision: "approved" | "rejected",
  ) => {
    try {
      await decideQaGate.mutateAsync({
        issueId: item.issue_id,
        decision,
        note: decision === "rejected" ? "监控台验收打回返工" : undefined,
        source_system: "multica",
      });
      toast.success(
        decision === "approved"
          ? `${item.issue_key} 已通过放行确认并完成`
          : `${item.issue_key} 已打回返工`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "操作失败");
    }
  };

  const handleSwitchIssueRuntime = async (issueId: string, runtimeId: string) => {
    if (!runtimeId) return;
    try {
      await updateRdConfig.mutateAsync({
        issueId,
        preferred_runtime_id: runtimeId,
        apply_to_agent: true,
      });
      toast.success("已切换工单执行 Runtime");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "切换失败");
    }
  };

  const runtimes: MonitorRuntimeStat[] = overview?.runtimes ?? [];
  const runningTasks: IssueRdTaskSummary[] = overview?.running_tasks ?? [];
  const recentRuns: IssueRdTaskSummary[] = overview?.recent_runs ?? [];
  const totalPendingGates =
    (overview?.summary.pending_plan_gates ?? 0) +
    (overview?.summary.pending_qa_gates ?? 0);

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-page-canvas">
      <PageHeader>
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <Activity className="size-4 shrink-0 text-muted-foreground" />
          <h1 className="shrink-0 text-body font-semibold text-foreground">
            运行与审批中心
          </h1>
          <span className="hidden truncate text-xs text-muted-foreground xl:inline">
            流程审批排队 · 智能体运行队列 · 节点实时状态
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <AppLink
            href={`${p.settings?.() ?? "/hxim-lab/settings"}?tab=workflows`}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-background px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-muted"
          >
            <Workflow className="size-3.5 text-muted-foreground" />
            <span>工作流配置</span>
          </AppLink>
          <AppLink
            href={`${p.settings?.() ?? "/hxim-lab/settings"}?tab=hxim-connectors`}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-background px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-muted"
          >
            <Settings className="size-3.5 text-muted-foreground" />
            <span>HXIM 接入</span>
          </AppLink>
          <AppLink
            href={p.issues()}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-background px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-muted"
          >
            <Layers className="size-3.5 text-muted-foreground" />
            <span>任务看板</span>
          </AppLink>
          <Button
            size="icon-xs"
            variant="ghost"
            onClick={() => void refetch()}
            title="刷新监控数据"
            className="size-7 text-muted-foreground"
          >
            <RefreshCw className={cn("size-3.5", isFetching && "animate-spin")} />
          </Button>
        </div>
      </PageHeader>

      <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
        {/* Top KPI Cards */}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div className="rounded-lg border border-border bg-card p-3">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>待人工审批</span>
              <Lock className="size-3.5" />
            </div>
            <div className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-foreground">
              {totalPendingGates}
            </div>
            <div className="mt-1 text-[11px] text-muted-foreground">
              进入前确认 {overview?.summary.pending_plan_gates ?? 0} · 离开前放行{" "}
              {overview?.summary.pending_qa_gates ?? 0}
            </div>
          </div>

          <div className="rounded-lg border border-border bg-card p-3">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>运行中 Agent 队列</span>
              <Bot className="size-3.5" />
            </div>
            <div className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-foreground">
              {overview?.summary.active_tasks ?? 0}
            </div>
            <div className="mt-1 text-[11px] text-muted-foreground">
              实时执行与排队任务
            </div>
          </div>

          <div className="rounded-lg border border-border bg-card p-3">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>审阅 / 核验中</span>
              <CheckCircle2 className="size-3.5" />
            </div>
            <div className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-foreground">
              {overview?.summary.in_review_issues ?? 0}
            </div>
            <div className="mt-1 text-[11px] text-muted-foreground">
              阻塞 / 异常 {overview?.summary.blocked_or_failed ?? 0} 项
            </div>
          </div>

          <div className="rounded-lg border border-border bg-card p-3">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>本地在线 Runtime</span>
              <Cpu className="size-3.5" />
            </div>
            <div className="mt-1.5 font-mono text-2xl font-semibold tabular-nums text-foreground">
              {overview?.summary.online_runtimes ?? 0}
              <span className="text-sm font-normal text-muted-foreground">
                /{overview?.summary.total_runtimes ?? 0}
              </span>
            </div>
            <div className="mt-1 text-[11px] text-muted-foreground">
              工作区智能体执行节点状态
            </div>
          </div>
        </div>

        {/* Project Funnel Cards (HXIM / BGPT / HXWEB) */}
        {(overview?.projects ?? []).length > 0 && (
          <div className="grid gap-3 md:grid-cols-3">
            {overview!.projects.map((proj) => {
              const code = (proj.project_key ?? "").toUpperCase();
              const selected = projectFilter === code && code !== "";
              return (
                <button
                  key={proj.project_id}
                  type="button"
                  onClick={() =>
                    setProjectFilter(selected || !code ? "all" : code)
                  }
                  className={cn(
                    "rounded-lg border bg-card p-3 text-left transition-colors hover:border-foreground/25",
                    selected
                      ? "border-foreground/50 ring-1 ring-foreground/20"
                      : "border-border",
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      {code && (
                        <span className="rounded border border-border bg-muted/40 px-1.5 py-0.5 font-mono text-[10px] font-medium text-foreground">
                          {code}
                        </span>
                      )}
                      <span className="truncate text-sm font-medium text-foreground">
                        {proj.project_title}
                      </span>
                    </div>
                    <span className="font-mono text-xs text-muted-foreground tabular-nums">
                      共 {proj.total_issues}
                    </span>
                  </div>
                  <div className="mt-2 grid grid-cols-4 gap-1 text-[11px] text-muted-foreground">
                    <span>进行 {proj.in_progress}</span>
                    <span>审阅 {proj.in_review}</span>
                    <span
                      className={cn(
                        proj.pending_gates > 0 &&
                          "font-medium text-amber-600 dark:text-amber-400",
                      )}
                    >
                      待审批 {proj.pending_gates}
                    </span>
                    <span>完成 {proj.done_count}</span>
                  </div>
                </button>
              );
            })}
          </div>
        )}

        {/* Main Operations Grid */}
        <div className="grid gap-4 lg:grid-cols-3">
          {/* Primary 2/3 Pane: Queues & Pipelines */}
          <div className="space-y-3 lg:col-span-2">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2">
              <div className="flex items-center gap-1 rounded-md bg-muted/60 p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setTab("gates")}
                  className={cn(
                    "h-6 rounded-sm px-2.5 font-medium transition-colors",
                    tab === "gates"
                      ? "bg-background text-foreground shadow-2xs"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  待我审批 ({displayedGateIssues.length})
                </button>
                <button
                  type="button"
                  onClick={() => setTab("pipeline")}
                  className={cn(
                    "h-6 rounded-sm px-2.5 font-medium transition-colors",
                    tab === "pipeline"
                      ? "bg-background text-foreground shadow-2xs"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  全部任务 ({displayedPipelineIssues.length})
                </button>
                <button
                  type="button"
                  onClick={() => setTab("runs")}
                  className={cn(
                    "h-6 rounded-sm px-2.5 font-medium transition-colors",
                    tab === "runs"
                      ? "bg-background text-foreground shadow-2xs"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  执行任务与队列 ({runningTasks.length})
                </button>
              </div>

              {projectFilter !== "all" && (
                <button
                  type="button"
                  onClick={() => setProjectFilter("all")}
                  className="text-xs text-muted-foreground hover:text-foreground"
                >
                  筛选：{projectFilter}（点击清除）
                </button>
              )}
            </div>

            {isLoading ? (
              <div className="rounded-lg border border-border bg-card p-6 text-center text-xs text-muted-foreground">
                正在加载监控状态...
              </div>
            ) : tab === "gates" ? (
              displayedGateIssues.length === 0 ? (
                <div className="rounded-lg border border-dashed border-border bg-card/40 p-8 text-center text-xs text-muted-foreground">
                  当前没有等待人工确认的任务。仅当项目绑定了含「人工确认门禁」的步骤并流转至审批节点时，任务才会出现在这里。
                </div>
              ) : (
                <div className="space-y-2">
                  {displayedGateIssues.map((item) => {
                    const isPlanGate =
                      item.plan_gate_status === "pending_approval" ||
                      item.pipeline_stage === "awaiting_dev_gate";
                    const passCount = item.qa_checks.filter(
                      (c) => c.status === "passed",
                    ).length;

                    return (
                      <div
                        key={item.issue_id}
                        className="rounded-lg border border-border bg-card p-3 transition-colors hover:border-foreground/20"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex flex-wrap items-center gap-2 text-xs">
                              <span className="font-mono font-medium text-foreground">
                                {item.issue_key}
                              </span>
                              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-600 dark:text-amber-400">
                                <Lock className="size-3" />
                                {item.gate_label || (isPlanGate ? "前置确认门" : "阶段放行门")}
                              </span>
                              {item.worktree_branch && item.pull_request_count > 0 && (
                                <span className="inline-flex items-center gap-1 font-mono text-[11px] text-muted-foreground">
                                  <GitBranch className="size-3" />
                                  {item.worktree_branch}
                                </span>
                              )}
                              {item.qa_checks.length > 0 && (
                                <span className="font-mono text-[11px] text-muted-foreground">
                                  检查 {passCount}/{item.qa_checks.length}
                                </span>
                              )}
                              {item.deliverables_count > 0 && (
                                <span className="font-mono text-[11px] text-muted-foreground">
                                  证据 {item.image_deliverables_count}图·{item.deliverables_count}件
                                </span>
                              )}
                            </div>

                            <button
                              type="button"
                              onClick={() => peek?.open(item.issue_id)}
                              className="block text-left text-sm font-medium text-foreground hover:underline"
                            >
                              {item.issue_title}
                            </button>

                            {(isPlanGate ? item.plan_summary : item.qa_summary) && (
                              <p className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                                {isPlanGate ? item.plan_summary : item.qa_summary}
                              </p>
                            )}
                          </div>

                          <div className="flex shrink-0 items-center gap-1.5">
                            <Button
                              size="xs"
                              variant="ghost"
                              onClick={() => peek?.open(item.issue_id)}
                              className="h-7 gap-1 px-2 text-xs text-muted-foreground"
                            >
                              <PanelRight className="size-3.5" />
                              <span>详情</span>
                            </Button>
                            <Button
                              size="xs"
                              variant="outline"
                              onClick={() =>
                                void (isPlanGate
                                  ? handleQuickPlanDecision(item, "rejected")
                                  : handleQuickQaDecision(item, "rejected"))
                              }
                              className="h-7 px-2 text-xs"
                            >
                              打回
                            </Button>
                            <Button
                              size="xs"
                              onClick={() =>
                                void (isPlanGate
                                  ? handleQuickPlanDecision(item, "approved")
                                  : handleQuickQaDecision(item, "approved"))
                              }
                              className="h-7 px-2.5 text-xs"
                            >
                              {isPlanGate ? "批准继续" : "通过放行"}
                            </Button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )
            ) : tab === "pipeline" ? (
              <div className="overflow-hidden rounded-lg border border-border bg-card">
                <div className="divide-y divide-border/70">
                  {displayedPipelineIssues.map((item) => (
                    <div
                      key={item.issue_id}
                      className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs hover:bg-muted/30"
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-2.5">
                        <button
                          type="button"
                          onClick={() => peek?.open(item.issue_id)}
                          className="shrink-0 font-mono text-[11px] font-medium text-muted-foreground hover:text-foreground"
                        >
                          {item.issue_key}
                        </button>
                        <button
                          type="button"
                          onClick={() => peek?.open(item.issue_id)}
                          className="min-w-0 flex-1 truncate text-left font-medium text-foreground hover:underline"
                        >
                          {item.issue_title}
                        </button>
                      </div>

                      <div className="flex shrink-0 items-center gap-2">
                        <span className="rounded border border-border px-1.5 py-0.5 text-[10px] text-muted-foreground">
                          {stageText(item.pipeline_stage)}
                        </span>
                        {runtimes.length > 0 && (
                          <select
                            aria-label={`切换 ${item.issue_key} Runtime`}
                            value={item.preferred_runtime_id ?? ""}
                            onChange={(e) =>
                              void handleSwitchIssueRuntime(item.issue_id, e.target.value)
                            }
                            className="h-6 w-[112px] shrink-0 truncate rounded border border-border bg-background px-1.5 text-[11px] text-foreground outline-none"
                          >
                            <option value="">自动 Runtime</option>
                            {runtimes.map((rt) => (
                              <option key={rt.id} value={rt.id}>
                                {rt.name.replace(/\s*\([^)]+\)\s*$/, "")}
                              </option>
                            ))}
                          </select>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="rounded-lg border border-border bg-card">
                  <div className="border-b border-border/70 px-3 py-2 text-xs font-medium text-foreground">
                    正在执行 / 排队 ({runningTasks.length})
                  </div>
                  {runningTasks.length === 0 ? (
                    <div className="p-5 text-center text-xs text-muted-foreground">
                      暂无正在运行的 Agent 任务
                    </div>
                  ) : (
                    <div className="divide-y divide-border/70">
                      {runningTasks.map((t) => (
                        <div
                          key={t.task_id}
                          className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
                        >
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="flex items-center gap-2">
                              <span className="size-1.5 animate-pulse rounded-full bg-sky-500" />
                              <span className="font-medium text-foreground">
                                {t.agent_name}
                              </span>
                              {t.issue_key && (
                                <button
                                  type="button"
                                  onClick={() => t.issue_id && peek?.open(t.issue_id)}
                                  className="font-mono text-muted-foreground hover:text-foreground"
                                >
                                  {t.issue_key}
                                </button>
                              )}
                              {t.runtime_name && (
                                <span className="text-[11px] text-muted-foreground">
                                  · {t.runtime_name.replace(/\s*\([^)]+\)\s*$/, "")}
                                </span>
                              )}
                              {t.worktree_branch && (
                                <span className="font-mono text-[11px] text-muted-foreground">
                                  · {t.worktree_branch}
                                </span>
                              )}
                            </div>
                            {t.issue_title && (
                              <div className="truncate text-muted-foreground">
                                {t.issue_title}
                              </div>
                            )}
                          </div>
                          <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                            {formatElapsed(t.duration_sec)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {recentRuns.length > 0 && (
                  <div className="rounded-lg border border-border bg-card">
                    <div className="border-b border-border/70 px-3 py-2 text-xs font-medium text-foreground">
                      最近执行记录
                    </div>
                    <div className="divide-y divide-border/70">
                      {recentRuns.map((t) => (
                        <div
                          key={t.task_id}
                          className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
                        >
                          <div className="flex min-w-0 flex-1 items-center gap-2">
                            {t.status === "completed" ? (
                              <CheckCircle2 className="size-3.5 shrink-0 text-emerald-600" />
                            ) : t.status === "failed" ? (
                              <AlertCircle className="size-3.5 shrink-0 text-rose-600" />
                            ) : (
                              <Clock className="size-3.5 shrink-0 text-muted-foreground" />
                            )}
                            <span className="font-medium text-foreground">
                              {t.agent_name}
                            </span>
                            {t.issue_key && t.issue_id && (
                              <button
                                type="button"
                                onClick={() => peek?.open(t.issue_id!)}
                                className="font-mono text-muted-foreground hover:text-foreground"
                              >
                                {t.issue_key}
                              </button>
                            )}
                            <span className="truncate text-muted-foreground">
                              {t.error_message || t.issue_title || t.status}
                            </span>
                          </div>
                          <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                            {formatElapsed(t.duration_sec)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Right Rail: Runtimes & Audit Trail */}
          <div className="space-y-4">
            <div className="rounded-lg border border-border bg-card p-3">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs font-medium text-foreground">
                  运行节点 (Runtime)
                </span>
                <AppLink
                  href={p.runtimes()}
                  className="text-[11px] text-muted-foreground hover:text-foreground"
                >
                  管理
                </AppLink>
              </div>
              <div className="space-y-1.5">
                {runtimes.map((rt) => (
                  <div
                    key={rt.id}
                    className="flex items-center justify-between gap-2 rounded border border-border/60 bg-background/60 px-2.5 py-1.5 text-xs"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className={cn(
                          "size-1.5 shrink-0 rounded-full",
                          rt.status === "online"
                            ? "bg-emerald-500"
                            : "bg-muted-foreground/40",
                        )}
                      />
                      <span className="truncate font-medium text-foreground">
                        {rt.name.replace(/\s*\([^)]+\)\s*$/, "")}
                      </span>
                    </div>
                    <span className="shrink-0 font-mono text-[10px] text-muted-foreground tabular-nums">
                      运行 {rt.active_task_count} · 24h {rt.completed_24h}✓
                      {rt.failed_24h > 0 ? ` ${rt.failed_24h}✕` : ""}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-lg border border-border bg-card p-3">
              <div className="mb-2 text-xs font-medium text-foreground">
                审批与流转动态
              </div>
              {(overview?.recent_events ?? []).length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  暂无审批或状态流转记录
                </p>
              ) : (
                <ul className="space-y-2 text-xs">
                  {overview!.recent_events.slice(0, 12).map((ev) => (
                    <li
                      key={ev.id}
                      className="flex items-start justify-between gap-2 border-b border-border/50 pb-1.5 last:border-b-0 last:pb-0"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => peek?.open(ev.issue_id)}
                            className="font-mono text-[11px] font-medium text-foreground hover:underline"
                          >
                            {ev.issue_key}
                          </button>
                          <span className="text-[11px] text-muted-foreground">
                            {actionLabel(ev.action)}
                          </span>
                        </div>
                        <div className="truncate text-[11px] text-muted-foreground">
                          {ev.actor_name} ·{" "}
                          {ev.source_system === "hxim"
                            ? "HXIM 群聊"
                            : ev.source_system === "ci"
                              ? "CI 自动预诊"
                              : "Multica"}
                        </div>
                      </div>
                      <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                        {new Date(ev.created_at).toLocaleTimeString("zh-CN", {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export function MonitorPage() {
  return (
    <IssuePeekHost>
      <MonitorContent />
    </IssuePeekHost>
  );
}
