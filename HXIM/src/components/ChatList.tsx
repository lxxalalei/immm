import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Chat, User } from '../types/im';
import { ChatAvatarBadge } from './AvatarBadge';
import { FileContextMenu, type ContextMenuAction } from './FileContextMenu';
import {
  getTicketPriorityMeta,
  stripTicketKeyPrefix,
} from '../lib/ticketUtils';
import {
  Bell,
  BellOff,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  Copy,
  LogOut,
  Pin,
  Plus,
  Search,
} from 'lucide-react';

interface ChatListProps {
  chats: Chat[];
  users: Record<string, User>;
  currentUserId: string;
  currentChatId: string;
  drafts?: Record<string, string>;
  onSelectChat: (chatId: string) => void;
  onCreateChat?: () => void;
  onTogglePinChat?: (chatId: string, nextPinned: boolean) => void;
  onToggleMuteChat?: (chatId: string, nextMuted: boolean) => void;
  onToggleReadState?: (chatId: string, unread: boolean) => void;
  onLeaveGroup?: (chatId: string) => void;
}

export const ChatList: React.FC<ChatListProps> = ({
  chats,
  users,
  currentUserId,
  currentChatId,
  drafts = {},
  onSelectChat,
  onCreateChat,
  onTogglePinChat,
  onToggleMuteChat,
  onToggleReadState,
  onLeaveGroup,
}) => {
  const [filter, setFilter] = useState<'all' | 'group' | 'ticket' | 'direct' | 'unread'>('all');
  const [keyword, setKeyword] = useState('');
  const [showResolvedTickets, setShowResolvedTickets] = useState(false);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    chat: Chat;
  } | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const activeTicketCount = useMemo(
    () =>
      chats.filter(
        (c) => c.category === 'temporary_ticket' && c.sessionStatus !== 'resolved'
      ).length,
    [chats]
  );

  const filteredChats = useMemo(() => {
    const kw = keyword.trim().toLowerCase();
    return chats.filter((chat) => {
      if (kw) {
        const matchName = chat.name.toLowerCase().includes(kw);
        const matchKey = (chat.issueKey || '').toLowerCase().includes(kw);
        const matchTitle = (chat.issueTitle || '').toLowerCase().includes(kw);
        if (!matchName && !matchKey && !matchTitle) return false;
      }
      if (filter === 'unread') return (chat.unreadCount || 0) > 0;
      if (filter === 'ticket') return chat.category === 'temporary_ticket';
      if (filter === 'group') {
        return chat.type === 'group' && chat.category !== 'temporary_ticket';
      }
      if (filter === 'direct') return chat.type === 'direct';
      return true;
    });
  }, [chats, filter, keyword]);

  const { primaryChats, resolvedTicketChats } = useMemo(() => {
    if (keyword.trim() || filter === 'unread') {
      return { primaryChats: filteredChats, resolvedTicketChats: [] as Chat[] };
    }
    const primary: Chat[] = [];
    const resolved: Chat[] = [];
    for (const ch of filteredChats) {
      if (
        ch.category === 'temporary_ticket' &&
        ch.sessionStatus === 'resolved' &&
        ch.id !== currentChatId
      ) {
        resolved.push(ch);
      } else {
        primary.push(ch);
      }
    }
    return { primaryChats: primary, resolvedTicketChats: resolved };
  }, [filteredChats, keyword, filter, currentChatId]);

  const renderChatRow = (chat: Chat) => {
    const isSelected = chat.id === currentChatId;
    const peerId =
      chat.type === 'direct'
        ? chat.memberIds.find((id) => id !== currentUserId)
        : undefined;
    const peerUser = peerId ? users[peerId] : undefined;
    const isTicket = chat.category === 'temporary_ticket';
    const isResolved = isTicket && chat.sessionStatus === 'resolved';
    const priorityMeta = getTicketPriorityMeta(chat.issuePriority);
    const draft = (drafts[chat.id] || '').trim();
    const showDraft = Boolean(draft) && chat.id !== currentChatId;

    // Keep row 1 title cleanly aligned across every chat item
    const cleanTicketTitle = isTicket
      ? stripTicketKeyPrefix(chat.name, chat.issueKey)
      : chat.name;

    return (
      <div
        key={chat.id}
        onClick={() => onSelectChat(chat.id)}
        onContextMenu={(e) => {
          e.preventDefault();
          setContextMenu({ x: e.clientX, y: e.clientY, chat });
        }}
        className={`relative flex items-center gap-2.5 px-2.5 py-2 rounded-[6px] cursor-pointer transition-colors select-none ${
          isSelected ? 'bg-[#e8f1ff]' : 'hover:bg-black/[0.04]'
        } ${isResolved && !isSelected ? 'opacity-65' : ''}`}
      >
        <div className="relative shrink-0">
          <ChatAvatarBadge chat={chat} peerUser={peerUser} size="md" />
          {chat.isPinned && (
            <span className="absolute -top-1 -left-1 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-[#8f959e] text-white ring-1 ring-white">
              <Pin className="h-2 w-2" />
            </span>
          )}
        </div>

        <div className="flex-1 min-w-0">
          <div className="flex items-center justify-between gap-1.5 min-h-[18px]">
            <div className="flex items-center gap-1.5 min-w-0 flex-1">
              {isTicket && chat.issueKey && (
                <span
                  title={`${chat.issueKey} · ${priorityMeta.label}优先级 (${priorityMeta.normalized})`}
                  className={`inline-flex shrink-0 items-center gap-1 text-[12px] font-semibold leading-[18px] tabular-nums tracking-tight ${priorityMeta.textClass}`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full shrink-0 ${priorityMeta.dotClass}`}
                  />
                  <span>{chat.issueKey}</span>
                </span>
              )}
              <span
                className={`text-[13px] leading-[18px] truncate ${
                  isSelected
                    ? 'font-semibold text-[#1f2329]'
                    : 'font-medium text-[#1f2329]'
                }`}
              >
                {cleanTicketTitle}
              </span>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              {chat.isMuted && (
                <BellOff
                  className="h-3 w-3 text-[#bbbfc4]"
                  aria-label="消息免打扰"
                />
              )}
              <span className="text-[11px] leading-[18px] text-[#8f959e] tabular-nums">
                {chat.lastMessage?.time}
              </span>
            </div>
          </div>

          <div className="flex items-center justify-between gap-1.5 mt-0.5 min-h-[16px]">
            <p className="text-[12px] leading-[16px] text-[#8f959e] truncate flex-1 min-w-0">
              {showDraft ? (
                <>
                  <span className="text-[#d83931] font-medium mr-1">[草稿]</span>
                  <span className="text-[#646a73]">{draft}</span>
                </>
              ) : chat.lastMessage ? (
                <>
                  <span className="text-[#646a73]">
                    {chat.lastMessage.senderName}:{' '}
                  </span>
                  <span>{chat.lastMessage.content}</span>
                </>
              ) : (
                '暂无消息'
              )}
            </p>

            {Boolean(chat.unreadCount && chat.unreadCount > 0) && (
              <span
                className={`shrink-0 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-semibold text-white ${
                  chat.isMuted ? 'bg-[#bbbfc4]' : 'bg-[#f54a45]'
                }`}
              >
                {chat.unreadCount! > 99 ? '99+' : chat.unreadCount}
              </span>
            )}
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="w-[260px] shrink-0 bg-[#f8f9fa] border-r border-black/[0.08] flex flex-col h-full select-none">
      {/* 52px Top Search Bar matching Chat Header height */}
      <div className="h-13 shrink-0 px-3 border-b border-black/[0.06] flex items-center gap-1.5 app-drag-region">
        <div className="relative flex-1 app-no-drag">
          <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-[#8f959e]" />
          <input
            ref={searchInputRef}
            type="text"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder="搜索会话或任务号 (⌘K)"
            className="w-full h-[30px] rounded-[6px] bg-[#eff0f1] hover:bg-[#e7e9eb] focus:bg-white pl-8 pr-2 text-xs text-[#1f2329] placeholder-[#8f959e] focus:outline-none focus:ring-1 focus:ring-[#3370ff] transition"
          />
        </div>

        <button
          type="button"
          onClick={onCreateChat}
          title="发起会话或绑定任务工单会话"
          className="app-no-drag flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-[6px] bg-[#eff0f1] text-[#646a73] hover:bg-[#e5e7ea] hover:text-[#1f2329] transition cursor-pointer"
        >
          <Plus className="h-4 w-4" />
        </button>
      </div>

      {/* Compact Feishu Filter Strip */}
      <div className="flex items-center gap-0.5 px-2.5 py-1.5 border-b border-black/[0.05] text-[11.5px] overflow-x-auto">
        {[
          { key: 'all', label: '全部' },
          { key: 'group', label: '群聊' },
          {
            key: 'ticket',
            label: activeTicketCount > 0 ? `工单 (${activeTicketCount})` : '工单',
          },
          { key: 'direct', label: '单聊' },
          { key: 'unread', label: '未读' },
        ].map((tab) => {
          const active = filter === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => setFilter(tab.key as typeof filter)}
              className={`px-2 py-0.5 rounded-[5px] transition cursor-pointer shrink-0 ${
                active
                  ? 'bg-[#e8f1ff] text-[#3370ff] font-medium'
                  : 'text-[#646a73] hover:bg-black/[0.04]'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Flat High-Density Session List */}
      <div className="flex-1 overflow-y-auto px-1.5 py-1.5 space-y-0.5">
        {primaryChats.length === 0 && resolvedTicketChats.length === 0 ? (
          <div className="py-10 text-center text-xs text-[#8f959e] space-y-2">
            <div>
              {filter === 'ticket' ? '暂无进行中的工单会话' : '暂无匹配的会话'}
            </div>
            {filter === 'ticket' && onCreateChat && (
              <button
                type="button"
                onClick={onCreateChat}
                className="text-[#3370ff] hover:underline cursor-pointer"
              >
                + 绑定任务发起工单会话
              </button>
            )}
          </div>
        ) : (
          <>
            {primaryChats.map((chat) => renderChatRow(chat))}

            {resolvedTicketChats.length > 0 && (
              <div className="pt-2">
                <button
                  type="button"
                  onClick={() => setShowResolvedTickets((prev) => !prev)}
                  className="w-full flex items-center justify-between px-2 py-1 text-[11px] font-medium text-[#8f959e] hover:text-[#4e5969] cursor-pointer"
                >
                  <span className="inline-flex items-center gap-1">
                    {showResolvedTickets ? (
                      <ChevronDown className="h-3 w-3" />
                    ) : (
                      <ChevronRight className="h-3 w-3" />
                    )}
                    <span>已完结工单会话</span>
                  </span>
                  <span className="tabular-nums">{resolvedTicketChats.length}</span>
                </button>
                {showResolvedTickets && (
                  <div className="mt-0.5 space-y-0.5">
                    {resolvedTicketChats.map((chat) => renderChatRow(chat))}
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>

      <FileContextMenu
        position={
          contextMenu ? { x: contextMenu.x, y: contextMenu.y } : null
        }
        actions={
          contextMenu
            ? (() => {
                const target = contextMenu.chat;
                const actions: ContextMenuAction[] = [];
                if (onTogglePinChat) {
                  actions.push({
                    id: 'pin',
                    label: target.isPinned ? '取消置顶' : '置顶会话',
                    icon: <Pin className="h-3.5 w-3.5" />,
                    onClick: () =>
                      onTogglePinChat(target.id, !Boolean(target.isPinned)),
                  });
                }
                if (onToggleMuteChat) {
                  actions.push({
                    id: 'mute',
                    label: target.isMuted ? '开启消息提醒' : '消息免打扰',
                    icon: target.isMuted ? (
                      <Bell className="h-3.5 w-3.5" />
                    ) : (
                      <BellOff className="h-3.5 w-3.5" />
                    ),
                    onClick: () =>
                      onToggleMuteChat(target.id, !Boolean(target.isMuted)),
                  });
                }
                if (onToggleReadState) {
                  const hasUnread = Boolean(
                    target.unreadCount && target.unreadCount > 0
                  );
                  actions.push({
                    id: 'read',
                    label: hasUnread ? '标为已读' : '标为未读',
                    icon: <CheckCheck className="h-3.5 w-3.5" />,
                    onClick: () => onToggleReadState(target.id, !hasUnread),
                  });
                }
                if (target.issueKey) {
                  actions.push({
                    id: 'copy-key',
                    label: `复制任务号 ${target.issueKey}`,
                    icon: <Copy className="h-3.5 w-3.5" />,
                    dividerBefore: actions.length > 0,
                    onClick: () =>
                      void navigator.clipboard?.writeText(target.issueKey!),
                  });
                }
                if (onLeaveGroup && target.type === 'group') {
                  actions.push({
                    id: 'leave',
                    label: '退出群聊',
                    icon: <LogOut className="h-3.5 w-3.5 text-[#d83931]" />,
                    dividerBefore: true,
                    onClick: () => {
                      if (window.confirm(`确定退出「${target.name}」吗？`)) {
                        onLeaveGroup(target.id);
                      }
                    },
                  });
                }
                return actions;
              })()
            : []
        }
        onClose={() => setContextMenu(null)}
      />
    </div>
  );
};
