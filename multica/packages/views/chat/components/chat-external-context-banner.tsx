"use client";

import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  ExternalLink,
  FolderKanban,
  MessageSquare,
  XCircle,
} from "@multica/ui/icons";
import { api, type ExternalTaskLink } from "@multica/core/api";
import { getExternalHximUrl } from "@multica/core/config";
import { useWorkspacePaths } from "@multica/core/paths";
import { useT } from "../../i18n";
import { useNavigation } from "../../navigation";

function ApprovalStatusChip({
  link,
  hximHref,
}: {
  link: ExternalTaskLink;
  hximHref: string;
}) {
  const { t } = useT("chat");

  if (link.execution_status === "running") {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2 py-0.5 text-[11px] font-medium text-blue-700 dark:border-blue-900/50 dark:bg-blue-950/40 dark:text-blue-300">
        <Clock className="size-3" />
        <span>{t(($) => $.external_link.running)}</span>
      </span>
    );
  }

  if (link.approval_status === "pending_approval") {
    return (
      <div className="flex items-center gap-1.5">
        <span className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-300">
          <AlertCircle className="size-3" />
          <span>
            {t(($) => $.external_link.pending_approval, {
              count: link.proposed_actions.length,
            })}
          </span>
        </span>
        {hximHref && (
          <a
            href={hximHref}
            target="_blank"
            rel="noreferrer"
            className="inline-flex h-6 items-center gap-1 rounded-md bg-amber-600 px-2 text-[11px] font-medium text-white transition-colors hover:bg-amber-700"
          >
            <span>{t(($) => $.external_link.go_approve)}</span>
            <ExternalLink className="size-3" />
          </a>
        )}
      </div>
    );
  }

  if (link.approval_status === "approved") {
    return (
      <div className="flex items-center gap-1.5">
        <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-300">
          <CheckCircle2 className="size-3" />
          <span>{t(($) => $.external_link.approved)}</span>
        </span>
        {link.resolved_by && (
          <span className="text-[11px] text-muted-foreground">
            {t(($) => $.external_link.resolved_by, { actor: link.resolved_by })}
          </span>
        )}
      </div>
    );
  }

  if (link.approval_status === "rejected") {
    return (
      <div className="flex items-center gap-1.5">
        <span className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-2 py-0.5 text-[11px] font-medium text-rose-700 dark:border-rose-900/50 dark:bg-rose-950/40 dark:text-rose-300">
          <XCircle className="size-3" />
          <span>{t(($) => $.external_link.rejected)}</span>
        </span>
        {link.resolved_by && (
          <span className="text-[11px] text-muted-foreground">
            {t(($) => $.external_link.resolved_by, { actor: link.resolved_by })}
          </span>
        )}
      </div>
    );
  }

  return null;
}

/**
 * Displays live Jira issue & HXIM group binding context at the top of any
 * external collaboration ChatSession, keeping human-in-the-loop approvals
 * synchronized across Multica, HXIM, and Jira.
 */
export function ChatExternalContextBanner({
  sessionId,
  workspaceId,
  isTaskRunning,
}: {
  sessionId: string | null | undefined;
  workspaceId?: string | null;
  isTaskRunning?: boolean;
}) {
  const { t } = useT("chat");
  const { push } = useNavigation();
  const wsPaths = useWorkspacePaths();
  const defaultHximUrl = getExternalHximUrl();

  const canQuery =
    typeof sessionId === "string" &&
    sessionId.length > 0 &&
    typeof workspaceId === "string" &&
    workspaceId.length > 0 &&
    typeof api?.listExternalTaskLinks === "function";

  const { data, refetch } = useQuery({
    queryKey: ["external-links", workspaceId ?? "", "session", sessionId ?? ""],
    queryFn: () => api.listExternalTaskLinks({ sessionId: sessionId ?? "" }),
    enabled: canQuery,
    refetchInterval: (query) => {
      const latest = query.state.data?.links?.[0];
      if (
        isTaskRunning ||
        latest?.execution_status === "running" ||
        latest?.approval_status === "pending_approval"
      ) {
        return 2500;
      }
      return 15000;
    },
  });

  useEffect(() => {
    if (canQuery) {
      void refetch();
    }
  }, [canQuery, isTaskRunning, refetch]);

  const latest = data?.links?.[0];
  if (!latest) return null;

  const hximHref = latest.hxim_url || defaultHximUrl;

  return (
    <div
      data-testid="chat-external-context-banner"
      className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/30 px-4 py-2 text-xs"
    >
      <div className="flex flex-wrap items-center gap-2 min-w-0">
        <span className="inline-flex items-center gap-1 rounded-md border border-border bg-background px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
          {latest.source_system === "jira"
            ? t(($) => $.external_link.jira_source)
            : t(($) => $.external_link.hxim_source)}
        </span>

        {latest.jira_issue_key && (
          <button
            type="button"
            onClick={() =>
              push(`${wsPaths.issues()}?issue=${encodeURIComponent(latest.jira_issue_key ?? "")}`)
            }
            className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-border bg-background px-2 py-0.5 text-xs font-medium text-foreground transition-colors hover:bg-accent"
          >
            <FolderKanban className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="font-mono font-semibold">{latest.jira_issue_key}</span>
            {latest.jira_issue_title && (
              <span className="max-w-56 truncate font-normal">
                {latest.jira_issue_title}
              </span>
            )}
            {latest.jira_status_name && (
              <span className="rounded-sm bg-muted px-1 py-0 text-[10px] text-muted-foreground">
                {latest.jira_status_name}
              </span>
            )}
          </button>
        )}

        {latest.hxim_channel_name && (
          hximHref ? (
            <a
              href={hximHref}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 rounded-md border border-border bg-background px-2 py-0.5 text-[11px] font-medium text-foreground transition-colors hover:bg-accent"
            >
              <MessageSquare className="size-3 text-muted-foreground" />
              <span>
                {t(($) => $.external_link.group_label, {
                  channel: latest.hxim_channel_name,
                })}
              </span>
              <ExternalLink className="size-3 opacity-70" />
            </a>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-md border border-border bg-background px-2 py-0.5 text-[11px] text-muted-foreground">
              <MessageSquare className="size-3" />
              <span>
                {t(($) => $.external_link.group_label, {
                  channel: latest.hxim_channel_name,
                })}
              </span>
            </span>
          )
        )}
      </div>

      <ApprovalStatusChip link={latest} hximHref={hximHref} />
    </div>
  );
}
