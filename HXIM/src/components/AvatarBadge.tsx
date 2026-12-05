import React from 'react';
import { Bot, Hash, Ticket, Users, Webhook } from 'lucide-react';
import { Chat, User } from '../types/im';

const AVATAR_PALETTE = [
  '#3370ff',
  '#5a4fcf',
  '#00875a',
  '#d46b08',
  '#00809d',
  '#c43b5a',
];

function pickStableColor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return AVATAR_PALETTE[Math.abs(hash) % AVATAR_PALETTE.length];
}

function getInitials(name: string, explicit?: string): string {
  if (explicit) return explicit.slice(0, 2);
  const trimmed = name.trim();
  if (!trimmed) return '?';
  if (/^[a-zA-Z0-9\s]+$/.test(trimmed)) {
    const parts = trimmed.split(/\s+/);
    if (parts.length >= 2) {
      return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
    }
    return trimmed.slice(0, 2).toUpperCase();
  }
  return trimmed.slice(-2);
}

const SIZE_MAP = {
  xs: { box: 'h-5 w-5 text-[9px]', icon: 'h-3 w-3' },
  sm: { box: 'h-7 w-7 text-[11px]', icon: 'h-3.5 w-3.5' },
  md: { box: 'h-9 w-9 text-[12px]', icon: 'h-4 w-4' },
  lg: { box: 'h-12 w-12 text-[15px]', icon: 'h-5 w-5' },
} as const;

export const UserAvatarBadge: React.FC<{
  user: Pick<User, 'id' | 'name' | 'avatarColor' | 'initials' | 'isBot' | 'userType'>;
  size?: keyof typeof SIZE_MAP;
  showOnline?: boolean;
}> = ({ user, size = 'md', showOnline = false }) => {
  const s = SIZE_MAP[size];

  if (user.isBot) {
    const isWebhook = user.userType === 'webhook_bot' || user.id === 'bot-log';
    return (
      <div
        className={`relative inline-flex shrink-0 items-center justify-center rounded-full ${s.box} ${
          isWebhook
            ? 'bg-[#f2f3f5] text-[#646a73] border border-black/[0.08]'
            : 'bg-[#ebf2ff] text-[#3370ff] border border-[#3370ff]/20'
        }`}
      >
        {isWebhook ? (
          <Webhook className={s.icon} />
        ) : (
          <Bot className={s.icon} />
        )}
      </div>
    );
  }

  const bg = user.avatarColor || pickStableColor(user.id || user.name);
  const label = getInitials(user.name, user.initials);

  return (
    <div
      style={{ backgroundColor: bg }}
      className={`relative inline-flex shrink-0 items-center justify-center rounded-full font-semibold text-white tracking-tight ${s.box}`}
    >
      <span>{label}</span>
      {showOnline && (
        <span className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full bg-[#00b42a] ring-2 ring-[#eff0f1]" />
      )}
    </div>
  );
};

export const ChatAvatarBadge: React.FC<{
  chat: Pick<Chat, 'type' | 'category' | 'name' | 'sessionStatus'>;
  peerUser?: User;
  size?: 'sm' | 'md';
}> = ({ chat, peerUser, size = 'md' }) => {
  if (chat.type === 'direct' && peerUser) {
    return <UserAvatarBadge user={peerUser} size={size} />;
  }

  const boxSize = size === 'sm' ? 'h-7 w-7 rounded-[6px]' : 'h-9 w-9 rounded-[8px]';
  const iconSize = size === 'sm' ? 'h-3.5 w-3.5' : 'h-4 w-4';

  let bgClass = 'bg-[#3370ff] text-white';
  let Icon = Users;
  if (chat.category === 'temporary_ticket') {
    bgClass =
      chat.sessionStatus === 'resolved'
        ? 'bg-[#e5e6eb] text-[#8f959e]'
        : 'bg-[#3b4963] text-white';
    Icon = Ticket;
  } else if (chat.category === 'temporary_consult') {
    bgClass = 'bg-[#6b5ce7] text-white';
    Icon = Hash;
  }

  return (
    <div
      className={`inline-flex shrink-0 items-center justify-center ${boxSize} ${bgClass}`}
    >
      <Icon className={iconSize} />
    </div>
  );
};
