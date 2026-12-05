"use client";

import { useEffect, useMemo, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  AlertCircle,
  ArrowLeft,
  Bot,
  CheckCircle2,
  Clock,
  ExternalLink,
  FolderKanban,
  MessageSquare,
  XCircle,
} from "@multica/ui/icons";
import { cn } from "@multica/ui/lib/utils";
import { api, type ExternalTaskLink } from "@multica/core/api";
import { getExternalHximUrl, getExternalJiraUrl } from "@multica/core/config";
import { useCurrentWorkspace, useWorkspacePaths } from "@multica/core/paths";
import { useT } from "../i18n";
import { useNavigation } from "../navigation";

type WorkbenchTab = "jira" | "runs" | "native";

function buildExternalJiraIframeSrc(jiraUrl: string, issueKey: string): string {
  if (!jiraUrl) return "";
  if (issueKey) {
    return `${jiraUrl}/browse/${encodeURIComponent(issueKey)}?embed=1`;
  }
  return `${jiraUrl}/projects/CORE/board?embed=1`;
}

function renderLinkStatusBadge(
  link: ExternalTaskLink,
  t: ReturnType<typeof useT<"layout">>["t"],
) {
  if (link.execution_status === "running") {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2 py-0.5 text-xs font-medium text-blue-700 dark:border-blue-900/60 dark:bg-blue-950/40 dark:text-blue-300">
        <Clock className="size-3" />
        {t(($) => $.jira_workbench.status_running)}
      </span>
    );
  }
  if (link.approval_status === "pending_approval") {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-700 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300">
        <AlertCircle className="size-3" />
        {t(($) => $.jira_workbench.status_pending)}
      </span>
    );
  }
  if (link.approval_status === "approved") {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300">
        <CheckCircle2 className="size-3" />
        {t(($) => $.jira_workbench.status_approved)}
      </span>
    );
  }
  if (link.approval_status === "rejected") {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-2 py-0.5 text-xs font-medium text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300">
        <XCircle className="size-3" />
        {t(($) => $.jira_workbench.status_rejected)}
      </span>
    );
  }
  if (link.execution_status === "failed") {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-2 py-0.5 text-xs font-medium text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300">
        <XCircle className="size-3" />
        {t(($) => $.jira_workbench.status_failed)}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-md border border-border bg-muted/40 px-2 py-0.5 text-xs font-medium text-muted-foreground">
      <CheckCircle2 className="size-3" />
      {t(($) => $.jira_workbench.status_succeeded)}
    </span>
  );
}

/**
 * Unified Jira + Agent Execution Workbench hosted inside Multica's Work space.
 * Eliminates duplicate Kanban sidebars by embedding the real Jira app (`?embed=1`)
 * alongside a live execution & HXIM approval cockpit backed by `/api/external/links`.
 */
export function JiraEmbeddedWorkbench({
  nativeFallback,
  jiraUrlOverride,
  hximUrlOverride,
}: {
  nativeFallback: ReactNode;
  jiraUrlOverride?: string;
  hximUrlOverride?: string;
}) {
  const { t } = useT("layout");
  const { searchParams, push } = useNavigation();
  const ws = useCurrentWorkspace();
  const p = useWorkspacePaths();
  const jiraUrl = (jiraUrlOverride ?? getExternalJiraUrl()).trim().replace(/\/+$/, "");
  const hximUrl = (hximUrlOverride ?? getExternalHximUrl()).trim().replace(/\/+$/, "");

  const rawTab = searchParams.get("tab");
  const activeTab: WorkbenchTab =
    rawTab === "runs" || rawTab === "native" ? rawTab : "jira";
  const focusedIssue = (searchParams.get("issue") ?? "").trim().toUpperCase();

  const canQueryLinks =
    typeof ws?.id === "string" &&
    ws.id.length > 0 &&
    typeof api.listExternalTaskLinks === "function";

  const { data } = useQuery({
    queryKey: ["external-links", ws?.id ?? "", "workbench"],
    queryFn: () => api.listExternalTaskLinks(),
    enabled: canQueryLinks,
    refetchInterval: 4000,
  });

  const links = useMemo(() => data?.links ?? [], [data?.links]);
  const pendingCount = useMemo(
    () =>
      links.filter(
        (item) =>
          item.execution_status === "running" ||
          item.approval_status === "pending_approval",
      ).length,
    [links],
  );

  // Seamless iframe -> Multica SPA navigation (clicking "在 Multica 查看会话" inside Jira comments switches directly inside this shell)
  useEffect(() => {
    if (!jiraUrl) return;
    let allowedOrigin = "";
    try {
      allowedOrigin = new URL(jiraUrl).origin;
    } catch {
      return;
    }
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== allowedOrigin) return;
      const payload = event.data as { type?: unknown; path?: unknown } | null;
      if (
        payload &&
        payload.type === "MULTICA_NAVIGATE" &&
        typeof payload.path === "string" &&
        payload.path.startsWith("/")
      ) {
        push(payload.path);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [jiraUrl, push]);

  if (!jiraUrl) {
    return <>{nativeFallback}</>;
  }

  const iframeSrc = buildExternalJiraIframeSrc(jiraUrl, focusedIssue);
  const directJiraUrl = focusedIssue
    ? `${jiraUrl}/browse/${encodeURIComponent(focusedIssue)}`
    : `${jiraUrl}/projects/CORE/board`;

  const switchTab = (next: WorkbenchTab, issueKey?: string) => {
    const qs = new URLSearchParams();
    if (next !== "jira") qs.set("tab", next);
    if (issueKey) qs.set("issue", issueKey);
    const suffix = qs.toString();
    push(suffix ? `${p.issues()}?${suffix}` : p.issues());
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-page-canvas">
      <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b bg-background/80 px-3 backdrop-blur-sm">
        <div className="flex min-w-0 flex-1 items-center gap-2 overflow-x-auto [scrollbar-width:none]">
          <div className="flex shrink-0 items-center gap-1 rounded-lg bg-muted/60 p-0.5">
            <button
              type="button"
              onClick={() => switchTab("jira", focusedIssue || undefined)}
              className={cn(
                "inline-flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 text-xs font-medium transition-colors",
                activeTab === "jira"
                  ? "bg-background text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <FolderKanban className="size-3.5 shrink-0" />
              <span>{t(($) => $.jira_workbench.tab_jira)}</span>
            </button>

            <button
              type="button"
              onClick={() => switchTab("runs")}
              className={cn(
                "inline-flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 text-xs font-medium transition-colors",
                activeTab === "runs"
                  ? "bg-background text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Bot className="size-3.5 shrink-0" />
              <span>{t(($) => $.jira_workbench.tab_runs)}</span>
              {pendingCount > 0 && (
                <span className="inline-flex min-w-4 shrink-0 items-center justify-center rounded-sm bg-amber-500/15 px-1 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                  {pendingCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => switchTab("native")}
              className={cn(
                "inline-flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 text-xs font-medium transition-colors",
                activeTab === "native"
                  ? "bg-background text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <span>{t(($) => $.jira_workbench.tab_native)}</span>
            </button>
          </div>

          {focusedIssue && activeTab === "jira" && (
            <button
              type="button"
              onClick={() => switchTab("jira")}
              className="inline-flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border border-border bg-muted/40 px-2.5 text-xs text-foreground transition-colors hover:bg-accent"
            >
              <ArrowLeft className="size-3 shrink-0 text-muted-foreground" />
              <span className="font-mono font-semibold">{focusedIssue}</span>
              <span className="text-muted-foreground">
                {t(($) => $.jira_workbench.back_to_board)}
              </span>
            </button>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {hximUrl && (
            <a
              href={hximUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border border-border bg-background px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <MessageSquare className="size-3.5 shrink-0" />
              <span>{t(($) => $.jira_workbench.open_hxim)}</span>
              <ExternalLink className="size-3 shrink-0 opacity-70" />
            </a>
          )}

          <a
            href={directJiraUrl}
            target="_blank"
            rel="noreferrer"
            aria-label={t(($) => $.jira_workbench.open_jira)}
            title={t(($) => $.jira_workbench.open_jira)}
            className="inline-flex size-7 shrink-0 items-center justify-center rounded-md border border-border bg-background text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <ExternalLink className="size-3.5 shrink-0" />
          </a>
        </div>
      </div>

      {activeTab === "jira" && (
        <iframe
          key={iframeSrc}
          src={iframeSrc}
          title={t(($) => $.jira_workbench.iframe_title)}
          className="min-h-0 w-full flex-1 border-0 bg-white"
        />
      )}

      {activeTab === "runs" && (
        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          {links.length === 0 ? (
            <div className="mx-auto mt-12 max-w-md rounded-xl border border-dashed p-6 text-center">
              <Bot className="mx-auto size-8 text-muted-foreground/60" />
              <div className="mt-3 text-sm font-medium text-foreground">
                {t(($) => $.jira_workbench.empty_title)}
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                {t(($) => $.jira_workbench.empty_desc)}
              </p>
            </div>
          ) : (
            <div className="overflow-hidden rounded-xl border bg-background">
              <div className="grid grid-cols-[minmax(180px,1.5fr)_1fr_1fr_1.4fr_auto] gap-3 border-b bg-muted/40 px-4 py-2.5 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                <div>{t(($) => $.jira_workbench.col_issue)}</div>
                <div>{t(($) => $.jira_workbench.col_source)}</div>
                <div>{t(($) => $.jira_workbench.col_agent)}</div>
                <div>{t(($) => $.jira_workbench.col_status)}</div>
                <div className="text-right">{t(($) => $.jira_workbench.col_actions)}</div>
              </div>
              <div className="divide-y">
                {links.map((item) => (
                  <div
                    key={item.id}
                    className="grid grid-cols-[minmax(180px,1.5fr)_1fr_1fr_1.4fr_auto] items-center gap-3 px-4 py-3 text-xs transition-colors hover:bg-muted/20"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        {item.jira_issue_key ? (
                          <span className="shrink-0 whitespace-nowrap rounded-sm bg-blue-50 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-blue-700 dark:bg-blue-950/50 dark:text-blue-300">
                            {item.jira_issue_key}
                          </span>
                        ) : (
                          <span className="shrink-0 whitespace-nowrap rounded-sm bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                            IM
                          </span>
                        )}
                        <span className="truncate font-medium text-foreground">
                          {item.jira_issue_title || item.session_title}
                        </span>
                      </div>
                      {item.summary && (
                        <div className="mt-1 truncate text-[11px] text-muted-foreground">
                          {item.summary}
                        </div>
                      )}
                    </div>

                    <div className="min-w-0 text-muted-foreground">
                      <div className="truncate font-medium text-foreground/85">
                        {item.hxim_channel_name || item.source_system.toUpperCase()}
                      </div>
                      {item.jira_status_name && (
                        <div className="mt-0.5 truncate text-[11px] text-muted-foreground">
                          {item.jira_status_name}
                        </div>
                      )}
                    </div>

                    <div className="truncate font-medium text-foreground">
                      {item.agent_name}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {renderLinkStatusBadge(item, t)}
                      {item.proposed_actions.length > 0 && (
                        <span className="rounded-md bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
                          {t(($) => $.jira_workbench.proposed_count, {
                            count: item.proposed_actions.length,
                          })}
                        </span>
                      )}
                      {item.resolved_by && (
                        <span className="text-[11px] text-muted-foreground">
                          {t(($) => $.jira_workbench.resolved_by, {
                            actor: item.resolved_by,
                          })}
                        </span>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center justify-end gap-1.5">
                      {item.jira_issue_key && (
                        <button
                          type="button"
                          onClick={() => switchTab("jira", item.jira_issue_key)}
                          className="inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-border bg-background px-2 text-xs font-medium text-foreground transition-colors hover:bg-accent"
                        >
                          {t(($) => $.jira_workbench.open_in_jira_tab)}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          push(`${p.chat()}?session=${encodeURIComponent(item.session_id)}`)
                        }
                        className="inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-border bg-background px-2 text-xs font-medium text-foreground transition-colors hover:bg-accent"
                      >
                        {t(($) => $.jira_workbench.open_chat_session)}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {activeTab === "native" && <div className="flex min-h-0 flex-1 flex-col overflow-hidden">{nativeFallback}</div>}
    </div>
  );
}
