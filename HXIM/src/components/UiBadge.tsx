import React from 'react';
import { User } from '../types/im';

export type UiBadgeTone = 'blue' | 'neutral' | 'green' | 'amber' | 'purple' | 'custom';

export const UI_BADGE_BASE_CLASS =
  'inline-flex h-[18px] items-center gap-[3px] rounded-[5px] px-[5px] text-[10.5px] font-medium leading-none whitespace-nowrap shrink-0';

export const UI_REACTION_CHIP_BASE_CLASS =
  'inline-flex h-[22px] items-center gap-1 rounded-[5px] border px-1.5 text-[11.5px] leading-none tabular-nums cursor-pointer transition';

const TONE_CLASS_MAP: Record<Exclude<UiBadgeTone, 'custom'>, string> = {
  blue: 'bg-[#eef3ff] text-[#3370ff] border border-[#3370ff]/20',
  neutral: 'bg-[#f2f3f5] text-[#646a73] border border-black/[0.05]',
  green: 'bg-[#ecfdf5] text-[#059669] border border-[#a7f3d0]',
  amber: 'bg-[#fff5e6] text-[#b25000] border border-[#ffd8a8]',
  purple: 'bg-[#f4efff] text-[#7f3bf5] border border-[#e3d4ff]',
};

interface UiBadgeProps {
  tone?: UiBadgeTone;
  className?: string;
  children: React.ReactNode;
}

/**
 * Shared inline metadata tag calibrated to Feishu desktop compact density (18px height, 5px radius).
 */
export const UiBadge: React.FC<UiBadgeProps> = ({
  tone = 'neutral',
  className = '',
  children,
}) => {
  const toneCls = tone === 'custom' ? '' : TONE_CLASS_MAP[tone];
  return (
    <span className={`${UI_BADGE_BASE_CLASS} ${toneCls} ${className}`.trim()}>
      {children}
    </span>
  );
};

interface BotRoleBadgeProps {
  user: Pick<User, 'isBot' | 'agentProfile' | 'userType'>;
  webhookLabel?: string;
}

/**
 * Standardized Digital Employee or Webhook role badge across chats, contacts, and profiles.
 */
export const BotRoleBadge: React.FC<BotRoleBadgeProps> = ({
  user,
  webhookLabel = 'Webhook',
}) => {
  if (!user.isBot) return null;
  const isAgent =
    Boolean(user.agentProfile) || user.userType === 'digital_employee';

  return (
    <UiBadge tone={isAgent ? 'blue' : 'neutral'}>
      <span>{isAgent ? '数字员工' : webhookLabel}</span>
    </UiBadge>
  );
};
