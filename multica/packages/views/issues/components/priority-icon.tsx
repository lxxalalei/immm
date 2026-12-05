import type { IssuePriority } from "@multica/core/types";
import { PRIORITY_CONFIG, isNumericIssuePriority } from "@multica/core/issues/config";

/**
 * Priority glyphs:
 * - numeric 1-9: tinted rounded badge displaying the numeric level;
 * - legacy low / medium / high / urgent (kept for projects & legacy tests);
 * - none / unknown: quiet horizontal dash.
 */
export function PriorityIcon({
  priority,
  className = "",
  inheritColor = false,
}: {
  priority: IssuePriority | string;
  className?: string;
  inheritColor?: boolean;
}) {
  const cfg = priority in PRIORITY_CONFIG ? PRIORITY_CONFIG[priority as IssuePriority] : null;

  // "none" — simple horizontal dash
  if (!cfg || priority === "none") {
    return (
      <svg
        data-mc="priority-icon"
        viewBox="0 0 16 16"
        className={`h-3.5 w-3.5 ${inheritColor ? "" : "text-priority-none"} shrink-0 ${className}`}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      >
        <line x1="3" y1="8" x2="13" y2="8" />
      </svg>
    );
  }

  if (isNumericIssuePriority(priority)) {
    return (
      <svg
        data-mc="priority-icon"
        viewBox="0 0 16 16"
        className={`h-4 w-4 ${inheritColor ? "" : cfg.color} shrink-0 ${className}`}
        fill="none"
      >
        <rect
          x="1"
          y="1"
          width="14"
          height="14"
          rx="4"
          fill="currentColor"
          fillOpacity="0.14"
          stroke="currentColor"
          strokeOpacity="0.35"
          strokeWidth="1"
        />
        <text
          x="8"
          y="8.4"
          textAnchor="middle"
          dominantBaseline="central"
          fill="currentColor"
          fontSize="10"
          fontWeight="700"
          fontFamily="ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace"
        >
          {priority}
        </text>
      </svg>
    );
  }

  if (priority === "urgent") {
    return (
      <svg
        data-mc="priority-icon"
        viewBox="0 0 16 16"
        className={`h-3.5 w-3.5 ${inheritColor ? "" : cfg.color} shrink-0 ${className}`}
        fill="none"
      >
        <rect x="2" y="2" width="12" height="12" rx="3" fill="currentColor" />
        <line
          x1="8"
          y1="5"
          x2="8"
          y2="8.6"
          stroke="var(--background, #fff)"
          strokeWidth="1.7"
          strokeLinecap="round"
        />
        <circle cx="8" cy="11" r="0.95" fill="var(--background, #fff)" />
      </svg>
    );
  }

  // low / medium / high — a constant three-bar frame; severity = fill count.
  const filled = Math.min(cfg.bars, 3);
  const BAR_HEIGHTS = [6, 9, 12];
  return (
    <svg
      data-mc="priority-icon"
      viewBox="0 0 16 16"
      className={`h-3.5 w-3.5 ${inheritColor ? "" : cfg.color} shrink-0 ${className}`}
      fill="currentColor"
    >
      {BAR_HEIGHTS.map((height, i) => (
        <rect
          key={i}
          x={2 + i * 4.25}
          y={14 - height}
          width="3.5"
          height={height}
          rx="1"
          opacity={i < filled ? 1 : 0.35}
        />
      ))}
    </svg>
  );
}
