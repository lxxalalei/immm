import type { Chat } from '../types/im';

export type TicketPriorityTier = 'highest' | 'high' | 'medium' | 'low';

export interface TicketPriorityMeta {
  tier: TicketPriorityTier;
  normalized: string;
  label: string;
  /** Crisp typographic key ink color (Red / Warning Yellow / Blue / Green) */
  textClass: string;
  /** Solid priority indicator dot */
  dotClass: string;
  /** Quiet borderless surface class for interactive header chips */
  badgeClass: string;
}

const PRIORITY_STYLE_MAP: Record<TicketPriorityTier, Omit<TicketPriorityMeta, 'normalized'>> = {
  highest: {
    tier: 'highest',
    label: '紧急',
    textClass: 'text-[#d83931]',
    dotClass: 'bg-[#f54a45]',
    badgeClass: 'text-[#d83931] hover:bg-black/[0.04]',
  },
  high: {
    tier: 'high',
    label: '高',
    textClass: 'text-[#c26e00]',
    dotClass: 'bg-[#f59e0b]',
    badgeClass: 'text-[#c26e00] hover:bg-black/[0.04]',
  },
  medium: {
    tier: 'medium',
    label: '中',
    textClass: 'text-[#245bdb]',
    dotClass: 'bg-[#3370ff]',
    badgeClass: 'text-[#245bdb] hover:bg-black/[0.04]',
  },
  low: {
    tier: 'low',
    label: '低',
    textClass: 'text-[#00875a]',
    dotClass: 'bg-[#00a870]',
    badgeClass: 'text-[#00875a] hover:bg-black/[0.04]',
  },
};

export function normalizePriorityTier(
  priority?: string | null
): { tier: TicketPriorityTier; normalized: string } {
  const raw = (priority || 'MEDIUM').trim().toUpperCase();
  if (raw === 'HIGHEST' || raw === 'CRITICAL' || raw === 'P0') {
    return { tier: 'highest', normalized: raw };
  }
  if (raw === 'HIGH' || raw === 'P1') {
    return { tier: 'high', normalized: raw };
  }
  if (raw === 'LOW' || raw === 'LOWEST' || raw === 'P3' || raw === 'P4') {
    return { tier: 'low', normalized: raw };
  }
  return { tier: 'medium', normalized: raw || 'MEDIUM' };
}

export function getTicketPriorityMeta(
  priority?: string | null
): TicketPriorityMeta {
  const { tier, normalized } = normalizePriorityTier(priority);
  return {
    ...PRIORITY_STYLE_MAP[tier],
    normalized,
  };
}

/**
 * Strips leading redundant "<ISSUE_KEY> · " prefix from channel display names
 * so the title aligns cleanly while the key badge carries the ID and priority.
 */
export function stripTicketKeyPrefix(
  name: string,
  issueKey?: string | null
): string {
  const trimmed = (name || '').trim();
  if (!trimmed) return '';
  if (issueKey) {
    const escaped = issueKey.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const exactMatch = new RegExp(`^${escaped}\\s*[·\\-|:]\\s*`, 'i');
    if (exactMatch.test(trimmed)) {
      return trimmed.replace(exactMatch, '').trim() || trimmed;
    }
  }
  const generic = trimmed.replace(/^[A-Z][A-Z0-9]{1,11}-\d+\s*·\s*/i, '').trim();
  return generic || trimmed;
}

/**
 * Filters out auto-generated "临时工单会话 · 绑定任务 ..." boilerplate notices
 * while preserving real user-authored channel notices.
 */
export function sanitizeChannelNotice(
  chat: Pick<Chat, 'category' | 'notice'>
): string | null {
  const notice = chat.notice?.trim();
  if (!notice) return null;
  if (
    chat.category === 'temporary_ticket' &&
    /^临时工单会话(?:\s*·|\s|$)/.test(notice)
  ) {
    return null;
  }
  return notice;
}

export function detectProjectKey(
  issues: Array<{ key?: string | null }>,
  fallback = 'HXIM'
): string {
  for (const item of issues) {
    const m = /^([A-Z][A-Z0-9]{1,11})-\d+$/i.exec((item.key || '').trim());
    if (m) {
      return m[1].toUpperCase();
    }
  }
  return fallback;
}

export function stripProjectPrefix(label: string): string {
  return (label || '').replace(/^(?:HXIM|CORE)\s+/i, '');
}
