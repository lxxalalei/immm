import type { IssuePriority, NumericIssuePriority } from "../../types";

/**
 * Severity order, high to low. This is the **sort rank** — `sortIssues` turns
 * the array index into the comparison weight — so "none" must stay last.
 * Legacy string keys ("urgent".."low") share ranks with their numeric equivalents
 * so historical test fixtures and external payloads continue to sort predictably.
 */
export const PRIORITY_ORDER: IssuePriority[] = [
  "9",
  "urgent",
  "8",
  "7",
  "high",
  "6",
  "5",
  "medium",
  "4",
  "3",
  "low",
  "2",
  "1",
  "none",
];

/**
 * Order every user-facing priority list renders in: the empty value first,
 * then severity descending (9 -> 1).
 */
export const PRIORITY_DISPLAY_ORDER: IssuePriority[] = [
  "none",
  "9",
  "8",
  "7",
  "6",
  "5",
  "4",
  "3",
  "2",
  "1",
];

export const NUMERIC_PRIORITIES: readonly NumericIssuePriority[] = [
  "9",
  "8",
  "7",
  "6",
  "5",
  "4",
  "3",
  "2",
  "1",
];

export function isNumericIssuePriority(priority: string): priority is NumericIssuePriority {
  return priority.length === 1 && priority >= "1" && priority <= "9";
}

export const PRIORITY_CONFIG: Record<
  IssuePriority,
  { label: string; bars: number; color: string; badgeBg: string; badgeText: string }
> = {
  "9": { label: "9", bars: 4, color: "text-red-600 dark:text-red-400", badgeBg: "bg-red-500/12", badgeText: "text-red-600 dark:text-red-400" },
  "8": { label: "8", bars: 4, color: "text-red-600 dark:text-red-400", badgeBg: "bg-red-500/12", badgeText: "text-red-600 dark:text-red-400" },
  "7": { label: "7", bars: 3, color: "text-orange-600 dark:text-orange-400", badgeBg: "bg-orange-500/12", badgeText: "text-orange-600 dark:text-orange-400" },
  "6": { label: "6", bars: 3, color: "text-amber-600 dark:text-amber-400", badgeBg: "bg-amber-500/15", badgeText: "text-amber-700 dark:text-amber-400" },
  "5": { label: "5", bars: 2, color: "text-blue-600 dark:text-blue-400", badgeBg: "bg-blue-500/12", badgeText: "text-blue-600 dark:text-blue-400" },
  "4": { label: "4", bars: 2, color: "text-emerald-600 dark:text-emerald-400", badgeBg: "bg-emerald-500/12", badgeText: "text-emerald-600 dark:text-emerald-400" },
  "3": { label: "3", bars: 1, color: "text-teal-600 dark:text-teal-400", badgeBg: "bg-teal-500/12", badgeText: "text-teal-600 dark:text-teal-400" },
  "2": { label: "2", bars: 1, color: "text-slate-600 dark:text-slate-400", badgeBg: "bg-slate-500/12", badgeText: "text-slate-600 dark:text-slate-400" },
  "1": { label: "1", bars: 1, color: "text-zinc-500 dark:text-zinc-400", badgeBg: "bg-zinc-500/10", badgeText: "text-zinc-500 dark:text-zinc-400" },
  urgent: { label: "Urgent", bars: 4, color: "text-priority-urgent", badgeBg: "bg-priority-urgent/10", badgeText: "text-priority-urgent" },
  high: { label: "High", bars: 3, color: "text-priority-high", badgeBg: "bg-priority-high/10", badgeText: "text-priority-high" },
  medium: { label: "Medium", bars: 2, color: "text-priority-medium", badgeBg: "bg-priority-medium/10", badgeText: "text-priority-medium" },
  low: { label: "Low", bars: 1, color: "text-priority-low", badgeBg: "bg-priority-low/10", badgeText: "text-priority-low" },
  none: { label: "No priority", bars: 0, color: "text-priority-none", badgeBg: "bg-muted", badgeText: "text-priority-none" },
};
