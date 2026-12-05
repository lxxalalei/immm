import React, { useEffect, useMemo, useState } from 'react';
import { Chat, Message, User } from '../types/im';
import { ChatAvatarBadge } from './AvatarBadge';
import { stripTicketKeyPrefix } from '../lib/ticketUtils';
import { Search, Send, X } from 'lucide-react';

export const QUICK_REACTION_EMOJIS = ['👍', '❤️', '🎉', '👀', '✅', '😂'] as const;

export const COMPOSER_EMOJI_LIST = [
  '👍', '👏', '❤️', '🎉', '🔥', '👀', '✅', '🚀',
  '😄', '😅', '🤔', '🙏', '💡', '🐛', '⚡', '📌',
  '📝', '✨', '👌', '💪', '😢', '😮', '🤝', '🎯',
] as const;

interface ForwardMessageModalProps {
  message: Message | null;
  chats: Chat[];
  users: Record<string, User>;
  currentUserId: string;
  currentChatId: string;
  onClose: () => void;
  onForward: (msg: Message, targetChat: Chat) => Promise<void>;
}

export const ForwardMessageModal: React.FC<ForwardMessageModalProps> = ({
  message,
  chats,
  users,
  currentUserId,
  currentChatId,
  onClose,
  onForward,
}) => {
  const [keyword, setKeyword] = useState('');
  const [sendingId, setSendingId] = useState<string | null>(null);

  useEffect(() => {
    if (!message) return;
    setKeyword('');
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [message, onClose]);

  const filteredChats = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    return chats.filter((c) => {
      if (!kw) return true;
      return (
        c.name.toLowerCase().includes(kw) ||
        (c.issueKey || '').toLowerCase().includes(kw)
      );
    });
  }, [chats, keyword]);

  if (!message) return null;

  const previewText = message.card
    ? `[卡片] ${message.card.header.title}`
    : message.content;

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4 select-none"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[380px] rounded-[10px] border border-[#dee0e3] bg-white shadow-xl overflow-hidden text-xs"
      >
        <div className="flex items-center justify-between border-b border-[#eff0f1] px-4 py-3">
          <span className="text-[13.5px] font-semibold text-[#1f2329]">
            转发消息到会话
          </span>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-[5px] text-[#8f959e] hover:bg-black/[0.05] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-3 space-y-2.5">
          <div className="rounded-[6px] bg-[#f7f8fa] border border-black/[0.05] px-2.5 py-2 text-[11.5px] text-[#4e5969] line-clamp-2">
            {previewText}
          </div>

          <div className="relative">
            <Search className="h-3.5 w-3.5 text-[#8f959e] absolute left-2.5 top-2" />
            <input
              type="text"
              autoFocus
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder="搜索群聊、工单或联系人..."
              className="w-full h-[30px] rounded-[6px] border border-[#dee0e3] pl-8 pr-2.5 text-xs text-[#1f2329] placeholder-[#8f959e] focus:border-[#3370ff] focus:outline-none"
            />
          </div>

          <div className="max-h-60 overflow-y-auto space-y-0.5">
            {filteredChats.length === 0 ? (
              <div className="py-6 text-center text-[#8f959e]">
                暂无匹配的会话
              </div>
            ) : (
              filteredChats.map((c) => {
                const peerId =
                  c.type === 'direct'
                    ? c.memberIds.find((id) => id !== currentUserId)
                    : undefined;
                const peerUser = peerId ? users[peerId] : undefined;
                const displayTitle =
                  c.category === 'temporary_ticket'
                    ? stripTicketKeyPrefix(c.name, c.issueKey)
                    : c.name;
                const isSending = sendingId === c.id;
                return (
                  <button
                    key={c.id}
                    type="button"
                    disabled={Boolean(sendingId)}
                    onClick={async () => {
                      setSendingId(c.id);
                      try {
                        await onForward(message, c);
                        onClose();
                      } finally {
                        setSendingId(null);
                      }
                    }}
                    className="w-full flex items-center justify-between gap-2 rounded-[6px] px-2 py-1.5 text-left hover:bg-[#eef4ff] cursor-pointer transition disabled:opacity-60"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <ChatAvatarBadge chat={c} peerUser={peerUser} size="sm" />
                      <div className="min-w-0">
                        <div className="truncate font-medium text-[#1f2329]">
                          {c.issueKey ? `${c.issueKey} · ${displayTitle}` : displayTitle}
                        </div>
                        {c.id === currentChatId && (
                          <span className="text-[10px] text-[#8f959e]">
                            当前会话
                          </span>
                        )}
                      </div>
                    </div>
                    <span className="inline-flex items-center gap-1 rounded-[5px] bg-[#f4f5f7] px-2 py-1 text-[11px] font-medium text-[#3370ff] shrink-0">
                      <Send className="h-3 w-3" />
                      <span>{isSending ? '发送中' : '发送'}</span>
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
