import type { IssueStatus } from "@multica/core/types";
import { StatusIcon } from "./status-icon";
import { useWorkspaceId } from "@multica/core/hooks";
import { useIssueStatuses } from "@multica/core/issue-statuses/hooks";
import { useSprintsData } from "@multica/core/sprints";
import { cn } from "@multica/ui/lib/utils";
import { useStatusLabel } from "../utils/status-label";

export function StatusHeading({
  status,
  count,
}: {
  status: IssueStatus;
  count: number;
}) {
  const wsId = useWorkspaceId();
  const labelOf = useStatusLabel(wsId);
  const { categoryOf, colorOf, iconOf } = useIssueStatuses(wsId);
  const { wipLimits } = useSprintsData(wsId);
  const wipLimit = wipLimits[status];
  const hasWip = typeof wipLimit === "number" && wipLimit > 0;
  const overWip = hasWip && count > wipLimit;
  const atWip = hasWip && count === wipLimit;

  return (
    <div className="flex items-center gap-2">
      <span className="inline-flex items-center gap-1.5 text-caption font-semibold">
        <StatusIcon category={categoryOf(status)} color={colorOf(status)} icon={iconOf(status)} status={status} className="h-3 w-3" />
        {labelOf(status)}
      </span>
      {hasWip ? (
        <span
          className={cn(
            "rounded-full px-1.5 py-0.5 text-caption tabular-nums",
            overWip
              ? "bg-rose-500/15 font-semibold text-rose-600 dark:text-rose-400"
              : atWip
                ? "bg-amber-500/15 font-semibold text-amber-600 dark:text-amber-400"
                : "text-muted-foreground",
          )}
          title={overWip ? `WIP 超限 (${count}/${wipLimit})` : `WIP 上限：${wipLimit}`}
        >
          {count} / {wipLimit}
        </span>
      ) : (
        <span className="text-caption text-muted-foreground">{count}</span>
      )}
    </div>
  );
}
