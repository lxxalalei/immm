import type { IssueTaskType } from "@multica/core/types";
import { TASK_TYPE_CONFIG } from "@multica/core/issues/config";

/**
 * Compact 15x15 badge glyph representing an issue's task type (HiFox style).
 */
export function TaskTypeIcon({
  type,
  className = "",
}: {
  type: IssueTaskType;
  className?: string;
}) {
  const cfg = TASK_TYPE_CONFIG[type] ?? TASK_TYPE_CONFIG.task;

  if (type === "bug") {
    return (
      <svg
        data-mc="task-type-icon"
        data-task-type={type}
        viewBox="0 0 16 16"
        className={`h-[15px] w-[15px] shrink-0 ${cfg.color} ${className}`}
        fill="none"
      >
        <rect x="1.25" y="1.25" width="13.5" height="13.5" rx="4" fill="currentColor" fillOpacity="0.14" stroke="currentColor" strokeWidth="1.2" />
        <circle cx="8" cy="8" r="2.6" fill="currentColor" />
      </svg>
    );
  }

  if (type === "requirement") {
    return (
      <svg
        data-mc="task-type-icon"
        data-task-type={type}
        viewBox="0 0 16 16"
        className={`h-[15px] w-[15px] shrink-0 ${cfg.color} ${className}`}
        fill="none"
      >
        <rect x="1.25" y="1.25" width="13.5" height="13.5" rx="4" fill="currentColor" fillOpacity="0.14" stroke="currentColor" strokeWidth="1.2" />
        <path d="M5.5 4.25h5v7.5L8 10l-2.5 1.75v-7.5Z" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
      </svg>
    );
  }

  if (type === "subtask") {
    return (
      <svg
        data-mc="task-type-icon"
        data-task-type={type}
        viewBox="0 0 16 16"
        className={`h-[15px] w-[15px] shrink-0 ${cfg.color} ${className}`}
        fill="none"
      >
        <rect x="1.25" y="1.25" width="13.5" height="13.5" rx="4" fill="currentColor" fillOpacity="0.14" stroke="currentColor" strokeWidth="1.2" />
        <path d="M5.25 4.75v4.25a1.5 1.5 0 0 0 1.5 1.5h4" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
        <circle cx="10.75" cy="10.5" r="1.1" fill="currentColor" />
      </svg>
    );
  }

  if (type === "ops") {
    return (
      <svg
        data-mc="task-type-icon"
        data-task-type={type}
        viewBox="0 0 16 16"
        className={`h-[15px] w-[15px] shrink-0 ${cfg.color} ${className}`}
        fill="none"
      >
        <rect x="1.25" y="1.25" width="13.5" height="13.5" rx="4" fill="currentColor" fillOpacity="0.14" stroke="currentColor" strokeWidth="1.2" />
        <path d="M5.25 6h5.5M5.25 8.5h5.5M5.25 11h3.25" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
      </svg>
    );
  }

  // Default: "task" — blue rounded badge with check mark
  return (
    <svg
      data-mc="task-type-icon"
      data-task-type={type}
      viewBox="0 0 16 16"
      className={`h-[15px] w-[15px] shrink-0 ${cfg.color} ${className}`}
      fill="none"
    >
      <rect x="1.25" y="1.25" width="13.5" height="13.5" rx="4" fill="currentColor" fillOpacity="0.14" stroke="currentColor" strokeWidth="1.2" />
      <path d="M5 8.2 7 10.2 11 6" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
