import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CardAction,
  Chat,
  ImAttachment,
  LiveAgentProgress,
  Message,
  User,
} from '../types/im';
import {
  JiraIssueSummary,
  JiraSprintSummary,
  normalizeJiraBaseUrl,
  openJiraExternalUrl,
} from '../services/jiraBridge';
import { ChatAvatarBadge, UserAvatarBadge } from './AvatarBadge';
import { FeishuCardBubble } from './FeishuCardBubble';
import { MarkdownContent } from './MarkdownContent';
import { type PreviewFileTarget } from './FilePreviewPane';
import {
  ImageLightboxModal,
  type LightboxImageTarget,
} from './ImageLightboxModal';
import { FileContextMenu, type ContextMenuAction } from './FileContextMenu';
import {
  COMPOSER_EMOJI_LIST,
  ForwardMessageModal,
  QUICK_REACTION_EMOJIS,
} from './ForwardMessageModal';
import { RightSidebarTab, UnifiedRightSidebar } from './UnifiedRightSidebar';
import {
  BotRoleBadge,
  UI_REACTION_CHIP_BASE_CLASS,
  UiBadge,
} from './UiBadge';
import { FileTypeIcon } from './FileTypeIcon';
import { formatFileSize, isImageFile } from '../utils/filePreview';
import {
  getTicketPriorityMeta,
  sanitizeChannelNotice,
  stripTicketKeyPrefix,
} from '../lib/ticketUtils';
import { RiArrowRightUpLine } from '@remixicon/react';
import {
  AtSign,
  Bell,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Command,
  Copy,
  Download,
  Eye,
  FolderOpen,
  Forward,
  Image as ImageIcon,
  Kanban,
  Loader2,
  MessageSquare,
  MessageSquarePlus,
  Paperclip,
  Pencil,
  Pin,
  Reply,
  RotateCcw,
  Search,
  Send,
  Smile,
  Upload,
  Users,
  Wrench,
  X,
} from 'lucide-react';

interface ChatWindowProps {
  chat: Chat;
  allChats?: Chat[];
  messages: Message[];
  users: Record<string, User>;
  currentUser: User;
  draftText?: string;
  onDraftChange?: (text: string) => void;
  onSendMessage: (
    text: string,
    mentions?: string[],
    replyTo?: { id: string; senderName: string; text: string }
  ) => void;
  onOpenUserProfile: (user: User) => void;
  onSelectChat: (chatId: string) => void;
  onCardAction: (
    messageId: string,
    cardId: string,
    action: CardAction
  ) => Promise<void> | void;
  jiraBaseUrl: string;
  projectKey?: string;
  attachments: ImAttachment[];
  jiraIssues: JiraIssueSummary[];
  jiraSprints: JiraSprintSummary[];
  onRefreshJiraIssues: () => void;
  onUploadFile: (file: File, caption?: string) => Promise<void>;
  onTogglePinMessage: (messageId: string, nextPinned: boolean) => Promise<void>;
  onToggleReaction?: (messageId: string, emoji: string) => Promise<void>;
  onEditMessage?: (messageId: string, content: string) => Promise<void>;
  onRecallMessage?: (messageId: string) => Promise<void>;
  onForwardMessage?: (msg: Message, targetChatId: string) => Promise<void>;
  onUpdateNotice: (notice: string) => Promise<void>;
  onToggleChatPreference: (patch: {
    isPinned?: boolean;
    isMuted?: boolean;
    name?: string;
  }) => Promise<void>;
  onAddMembers: (userIds: string[]) => Promise<void>;
  onRemoveMember?: (userId: string) => Promise<void>;
  onLeaveGroup?: () => Promise<void>;
  ticketSessionsByIssueKey?: Record<string, Chat>;
  onOpenTicketSession?: (
    issueKey: string,
    opts?: { reopenIfResolved?: boolean }
  ) => void;
  onUpdateSessionStatus?: (
    channelId: string,
    sessionStatus: 'active' | 'in_progress' | 'resolved'
  ) => Promise<void>;
  onTransitionIssue?: (
    issueKey: string,
    targetStatusKey: string
  ) => Promise<void>;
  liveAgentRun?: LiveAgentProgress | null;
}

interface SlashCommandItem {
  cmd: string;
  label: string;
  desc: string;
  autoSend?: boolean;
}

function buildSlashCommands(projectKey: string): SlashCommandItem[] {
  return [
    {
      cmd: '/task ',
      label: '/task <标题>',
      desc: `在 ${projectKey} 创建任务`,
    },
    {
      cmd: '/task high ',
      label: '/task high <标题>',
      desc: `在 ${projectKey} 创建高优任务`,
    },
    {
      cmd: '/task list',
      label: '/task list',
      desc: '查询最近任务列表',
      autoSend: true,
    },
  ];
}

function formatDateDivider(iso?: string): string {
  if (!iso) return '最近消息';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '最近消息';
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfMsgDay = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((startOfToday - startOfMsgDay) / (24 * 60 * 60 * 1000));
  if (diffDays === 0) return '今天';
  if (diffDays === 1) return '昨天';
  return d.toLocaleDateString('zh-CN', { month: 'long', day: 'numeric' });
}

export const ChatWindow: React.FC<ChatWindowProps> = ({
  chat,
  allChats = [],
  messages,
  users,
  currentUser,
  draftText = '',
  onDraftChange,
  onSendMessage,
  onOpenUserProfile,
  onSelectChat,
  onCardAction,
  jiraBaseUrl,
  projectKey = 'HXIM',
  attachments,
  jiraIssues,
  jiraSprints,
  onRefreshJiraIssues,
  onUploadFile,
  onTogglePinMessage,
  onToggleReaction,
  onEditMessage,
  onRecallMessage,
  onForwardMessage,
  onUpdateNotice,
  onToggleChatPreference,
  onAddMembers,
  onRemoveMember,
  onLeaveGroup,
  ticketSessionsByIssueKey = {},
  onOpenTicketSession,
  onUpdateSessionStatus,
  onTransitionIssue,
  liveAgentRun,
}) => {
  const [inputText, setInputText] = useState(draftText);
  const [showMentionMenu, setShowMentionMenu] = useState(false);
  const [mentionQuery, setMentionQuery] = useState('');
  const [mentionActiveIdx, setMentionActiveIdx] = useState(0);
  const [showSlashMenu, setShowSlashMenu] = useState(false);
  const [slashActiveIdx, setSlashActiveIdx] = useState(0);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [selectedMentions, setSelectedMentions] = useState<string[]>([]);
  const [replyingTo, setReplyingTo] = useState<{
    id: string;
    senderName: string;
    text: string;
  } | null>(null);
  const [pendingUpload, setPendingUpload] = useState<{
    file: File;
    previewUrl?: string;
    isImage: boolean;
  } | null>(null);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [highlightedMsgId, setHighlightedMsgId] = useState<string | null>(null);
  const [expandedTraces, setExpandedTraces] = useState<Record<string, boolean>>({});
  const [liveElapsedMs, setLiveElapsedMs] = useState(0);
  const [activeSidebarTab, setActiveSidebarTab] =
    useState<RightSidebarTab | null>(null);
  const [activeFilePreview, setActiveFilePreview] =
    useState<PreviewFileTarget | null>(null);
  const [isPreviewExpandedModal, setIsPreviewExpandedModal] = useState(false);
  const [lightboxImage, setLightboxImage] =
    useState<LightboxImageTarget | null>(null);
  const [bubbleFileMenu, setBubbleFileMenu] = useState<{
    x: number;
    y: number;
    attachment: ImAttachment;
    messageId: string;
  } | null>(null);
  const [msgContextMenu, setMsgContextMenu] = useState<{
    x: number;
    y: number;
    msg: Message;
  } | null>(null);
  const [reactionPickerMsgId, setReactionPickerMsgId] = useState<string | null>(null);
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null);
  const [editingMsgText, setEditingMsgText] = useState('');
  const [forwardingMsg, setForwardingMsg] = useState<Message | null>(null);
  const [showMsgSearch, setShowMsgSearch] = useState(false);
  const [msgSearchQuery, setMsgSearchQuery] = useState('');
  const [msgSearchIdx, setMsgSearchIdx] = useState(0);
  const [isScrolledUp, setIsScrolledUp] = useState(false);
  const [newBelowCount, setNewBelowCount] = useState(0);
  const [toastText, setToastText] = useState<string | null>(null);
  const [threadRootMsg, setThreadRootMsg] = useState<Message | null>(null);
  const [threadInputText, setThreadInputText] = useState('');

  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const isNearBottomRef = useRef(true);
  const prevMsgCountRef = useRef(messages.length);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const dragDepthRef = useRef(0);

  const showToast = (text: string) => {
    setToastText(text);
    window.setTimeout(() => {
      setToastText((prev) => (prev === text ? null : prev));
    }, 1800);
  };

  useEffect(() => {
    setInputText(draftText);
    setThreadRootMsg(null);
    setReplyingTo(null);
    setShowMentionMenu(false);
    setMentionQuery('');
    setShowSlashMenu(false);
    setShowEmojiPicker(false);
    setReactionPickerMsgId(null);
    setEditingMsgId(null);
    setShowMsgSearch(false);
    setMsgSearchQuery('');
    setIsScrolledUp(false);
    setNewBelowCount(0);
    isNearBottomRef.current = true;
    prevMsgCountRef.current = messages.length;
    setActiveFilePreview(null);
    setIsPreviewExpandedModal(false);
    setLightboxImage(null);
    setPendingUpload((prev) => {
      if (prev?.previewUrl) URL.revokeObjectURL(prev.previewUrl);
      return null;
    });
  }, [chat.id]);

  // Keep Cmd/Ctrl+F bound to in-chat message search
  useEffect(() => {
    const onWinKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setShowMsgSearch(true);
        window.setTimeout(() => searchInputRef.current?.focus(), 20);
      }
    };
    window.addEventListener('keydown', onWinKeyDown);
    return () => window.removeEventListener('keydown', onWinKeyDown);
  }, []);

  useEffect(() => {
    if (!liveAgentRun) {
      setLiveElapsedMs(0);
      return;
    }
    const origin = liveAgentRun.startedAtMs ?? Date.now() - liveAgentRun.elapsedMs;
    setLiveElapsedMs(Math.max(10, Date.now() - origin));
    const timer = window.setInterval(() => {
      setLiveElapsedMs(Math.max(10, Date.now() - origin));
    }, 100);
    return () => window.clearInterval(timer);
  }, [liveAgentRun?.runId, liveAgentRun?.startedAtMs]);

  useEffect(() => {
    const delta = messages.length - prevMsgCountRef.current;
    prevMsgCountRef.current = messages.length;
    if (isNearBottomRef.current) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
      setNewBelowCount(0);
    } else if (delta > 0) {
      setNewBelowCount((c) => c + delta);
    }
  }, [
    messages.length,
    liveAgentRun?.runId,
    liveAgentRun?.steps.length,
    liveAgentRun?.streamingText?.length,
  ]);

  const groupMembers = useMemo(
    () =>
      chat.memberIds
        .map((id) => users[id])
        .filter((u): u is User => Boolean(u)),
    [chat.memberIds, users]
  );

  const filteredMentionMembers = useMemo(() => {
    const q = mentionQuery.trim().toLowerCase();
    if (!q) return groupMembers;
    return groupMembers.filter(
      (m) =>
        m.name.toLowerCase().includes(q) ||
        (m.role || '').toLowerCase().includes(q)
    );
  }, [groupMembers, mentionQuery]);

  const peerUser = useMemo(() => {
    if (chat.type !== 'direct') return undefined;
    const peerId = chat.memberIds.find((id) => id !== currentUser.id);
    return peerId ? users[peerId] : undefined;
  }, [chat, currentUser.id, users]);

  const slashCommands = useMemo(
    () => buildSlashCommands(projectKey),
    [projectKey]
  );

  const msgSearchMatches = useMemo(() => {
    const kw = msgSearchQuery.trim().toLowerCase();
    if (!kw) return [] as Message[];
    return messages.filter((m) => {
      if (m.recalledAt) return false;
      const senderName = (users[m.senderId]?.name || '').toLowerCase();
      return (
        m.content.toLowerCase().includes(kw) ||
        senderName.includes(kw) ||
        (m.card?.header.title || '').toLowerCase().includes(kw)
      );
    });
  }, [messages, msgSearchQuery, users]);

  const updateComposerText = (next: string) => {
    setInputText(next);
    onDraftChange?.(next);
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const val = e.target.value;
    const caret = e.target.selectionStart ?? val.length;
    updateComposerText(val);

    const beforeCaret = val.slice(0, caret);
    const mentionMatch = /(?:^|\s)@([^\s@]*)$/.exec(beforeCaret);
    if (mentionMatch) {
      setShowMentionMenu(true);
      setMentionQuery(mentionMatch[1] || '');
      setMentionActiveIdx(0);
    } else {
      setShowMentionMenu(false);
      setMentionQuery('');
    }

    const showSlash = val.startsWith('/') && !val.includes(' ');
    setShowSlashMenu(showSlash);
    if (showSlash) setSlashActiveIdx(0);
  };

  const clearPendingUpload = () => {
    setPendingUpload((prev) => {
      if (prev?.previewUrl) URL.revokeObjectURL(prev.previewUrl);
      return null;
    });
  };

  const handleSend = async () => {
    const trimmed = inputText.trim();
    if (pendingUpload) {
      const staged = pendingUpload;
      clearPendingUpload();
      updateComposerText('');
      setSelectedMentions([]);
      setReplyingTo(null);
      setShowMentionMenu(false);
      setShowSlashMenu(false);
      isNearBottomRef.current = true;
      await onUploadFile(staged.file, trimmed || undefined);
      return;
    }
    if (!trimmed) return;
    isNearBottomRef.current = true;
    onSendMessage(trimmed, selectedMentions, replyingTo || undefined);
    updateComposerText('');
    setSelectedMentions([]);
    setReplyingTo(null);
    setShowMentionMenu(false);
    setShowSlashMenu(false);
    setShowEmojiPicker(false);
  };

  const handleSelectMention = (member: User) => {
    const el = inputRef.current;
    const caret = el?.selectionStart ?? inputText.length;
    const beforeCaret = inputText.slice(0, caret);
    const afterCaret = inputText.slice(caret);
    const replacedBefore = beforeCaret.replace(/@([^\s@]*)$/, `@${member.name} `);
    const finalBefore =
      replacedBefore === beforeCaret
        ? `${beforeCaret}@${member.name} `
        : replacedBefore;
    const nextText = `${finalBefore}${afterCaret}`;
    updateComposerText(nextText);
    if (!selectedMentions.includes(member.id)) {
      setSelectedMentions((prev) => [...prev, member.id]);
    }
    setShowMentionMenu(false);
    setMentionQuery('');
    window.setTimeout(() => {
      el?.focus();
      el?.setSelectionRange(finalBefore.length, finalBefore.length);
    }, 0);
  };

  const handleSelectSlash = (item: SlashCommandItem) => {
    setShowSlashMenu(false);
    if (item.autoSend) {
      updateComposerText('');
      isNearBottomRef.current = true;
      onSendMessage(item.cmd, []);
      return;
    }
    updateComposerText(item.cmd);
    inputRef.current?.focus();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (showMentionMenu && filteredMentionMembers.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setMentionActiveIdx((i) => (i + 1) % filteredMentionMembers.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setMentionActiveIdx(
          (i) =>
            (i - 1 + filteredMentionMembers.length) %
            filteredMentionMembers.length
        );
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        const picked =
          filteredMentionMembers[mentionActiveIdx] || filteredMentionMembers[0];
        if (picked) handleSelectMention(picked);
        return;
      }
    }

    if (showSlashMenu && slashCommands.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSlashActiveIdx((i) => (i + 1) % slashCommands.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSlashActiveIdx(
          (i) => (i - 1 + slashCommands.length) % slashCommands.length
        );
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        const picked = slashCommands[slashActiveIdx] || slashCommands[0];
        if (picked) handleSelectSlash(picked);
        return;
      }
    }

    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void handleSend();
    } else if (e.key === 'Escape') {
      setShowMentionMenu(false);
      setShowSlashMenu(false);
      setShowEmojiPicker(false);
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = Array.from(e.clipboardData?.items || []);
    const imgItem = items.find((it) => it.type.startsWith('image/'));
    if (!imgItem) return;
    const rawFile = imgItem.getAsFile();
    if (!rawFile) return;
    e.preventDefault();
    const ext = (rawFile.type.split('/')[1] || 'png').replace(/[^a-z0-9]/gi, '');
    const namedFile =
      rawFile.name && rawFile.name !== 'image.png'
        ? rawFile
        : new File(
            [rawFile],
            `screenshot-${new Date().toISOString().slice(11, 19).replace(/:/g, '')}.${ext || 'png'}`,
            { type: rawFile.type || 'image/png' }
          );
    const previewUrl = URL.createObjectURL(namedFile);
    clearPendingUpload();
    setPendingUpload({ file: namedFile, previewUrl, isImage: true });
  };

  const insertEmojiAtCursor = (emoji: string) => {
    const el = inputRef.current;
    const start = el?.selectionStart ?? inputText.length;
    const end = el?.selectionEnd ?? inputText.length;
    const next = `${inputText.slice(0, start)}${emoji}${inputText.slice(end)}`;
    updateComposerText(next);
    setShowEmojiPicker(false);
    window.setTimeout(() => {
      el?.focus();
      const pos = start + emoji.length;
      el?.setSelectionRange(pos, pos);
    }, 0);
  };

  const handleScrollToMessage = (targetId: string) => {
    const el = document.getElementById(`msg-${targetId}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setHighlightedMsgId(targetId);
      setTimeout(() => {
        setHighlightedMsgId((prev) => (prev === targetId ? null : prev));
      }, 1500);
    }
  };

  const jumpSearchMatch = (idx: number) => {
    if (msgSearchMatches.length === 0) return;
    const wrapped =
      ((idx % msgSearchMatches.length) + msgSearchMatches.length) %
      msgSearchMatches.length;
    setMsgSearchIdx(wrapped);
    handleScrollToMessage(msgSearchMatches[wrapped].id);
  };

  const handleSendThreadReply = () => {
    if (!threadInputText.trim() || !threadRootMsg) return;
    const rootSender = users[threadRootMsg.senderId] || currentUser;
    onSendMessage(threadInputText.trim(), [], {
      id: threadRootMsg.id,
      senderName: rootSender.name,
      text: threadRootMsg.content.slice(0, 70),
    });
    setThreadInputText('');
  };

  const toggleSidebar = (tab: RightSidebarTab) => {
    if (threadRootMsg) setThreadRootMsg(null);
    setActiveSidebarTab((prev) => (prev === tab ? null : tab));
  };

  const headerTitle =
    chat.category === 'temporary_ticket'
      ? stripTicketKeyPrefix(chat.name, chat.issueKey)
      : chat.name;
  const headerPriorityMeta = getTicketPriorityMeta(chat.issuePriority);
  const visibleNotice = sanitizeChannelNotice(chat);

  return (
    <div className="relative flex-1 flex h-full bg-white min-w-0 overflow-hidden">
      {/* Main Chat Column with Drag-and-Drop File Support */}
      <div
        onDragEnter={(e) => {
          if (e.dataTransfer?.types?.includes('Files')) {
            e.preventDefault();
            dragDepthRef.current += 1;
            setIsDraggingOver(true);
          }
        }}
        onDragOver={(e) => {
          if (e.dataTransfer?.types?.includes('Files')) {
            e.preventDefault();
          }
        }}
        onDragLeave={() => {
          dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
          if (dragDepthRef.current === 0) setIsDraggingOver(false);
        }}
        onDrop={async (e) => {
          e.preventDefault();
          dragDepthRef.current = 0;
          setIsDraggingOver(false);
          const dropped = Array.from(e.dataTransfer?.files || []);
          if (dropped.length === 0) return;
          for (const f of dropped) {
            await onUploadFile(f);
          }
          showToast(
            dropped.length === 1
              ? `已上传 ${dropped[0].name}`
              : `已上传 ${dropped.length} 个文件`
          );
        }}
        className="relative flex-1 flex flex-col h-full bg-white min-w-0"
      >
        {isDraggingOver && (
          <div className="absolute inset-3 z-40 rounded-[12px] border-2 border-dashed border-[#3370ff] bg-[#eef4ff]/90 backdrop-blur-[1px] flex flex-col items-center justify-center gap-2 pointer-events-none">
            <Upload className="h-8 w-8 text-[#3370ff]" />
            <div className="text-[13px] font-semibold text-[#1f2329]">
              松开即可上传到「{headerTitle}」
            </div>
            <div className="text-[11.5px] text-[#646a73]">
              支持图片截图与任意文档附件（最大 25MB）
            </div>
          </div>
        )}

        {toastText && (
          <div className="pointer-events-none fixed bottom-24 left-1/2 -translate-x-1/2 z-50 rounded-full bg-[#1f2329]/90 px-3.5 py-1.5 text-[11.5px] font-medium text-white shadow-lg">
            {toastText}
          </div>
        )}

        {/* 52px Single-Line Desktop Header */}
        <header className="h-13 shrink-0 px-5 border-b border-black/[0.08] flex items-center justify-between bg-white app-drag-region">
          <div className="flex items-center gap-2.5 min-w-0 app-no-drag">
            <ChatAvatarBadge chat={chat} peerUser={peerUser} size="sm" />
            <h2 className="text-[14px] font-semibold text-[#1f2329] truncate flex items-center gap-1.5">
              <span className="truncate">{headerTitle}</span>
              {chat.type === 'group' && (
                <span className="text-xs font-normal text-[#8f959e] shrink-0">
                  ({chat.memberIds.length})
                </span>
              )}
            </h2>
            {chat.category === 'temporary_ticket' &&
              chat.sessionStatus === 'resolved' && (
                <UiBadge tone="neutral">已完结</UiBadge>
              )}
            {chat.issueKey && (
              <button
                type="button"
                onClick={() =>
                  openJiraExternalUrl(`${jiraBaseUrl}/browse/${chat.issueKey}`)
                }
                title={`在 Jira 查看任务 ${chat.issueKey} · ${headerPriorityMeta.label}优先级 (${headerPriorityMeta.normalized})${
                  chat.issueStatusName ? ` · ${chat.issueStatusName}` : ''
                }`}
                className={`inline-flex h-[20px] items-center gap-1.5 rounded-[5px] px-1.5 text-[12px] font-semibold tabular-nums cursor-pointer shrink-0 transition ${headerPriorityMeta.badgeClass}`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full shrink-0 ${headerPriorityMeta.dotClass}`}
                />
                <span>{chat.issueKey}</span>
                {chat.issueStatusName && (
                  <span className="text-[11px] font-normal text-[#8f959e]">
                    · {chat.issueStatusName}
                  </span>
                )}
                <RiArrowRightUpLine className="h-3.5 w-3.5 text-[#8f959e] shrink-0" />
              </button>
            )}
          </div>

          {/* 4 Focused Native Feishu Header Actions */}
          <div className="flex items-center gap-1 text-[#646a73] app-no-drag shrink-0">
            {chat.category === 'temporary_ticket' && onUpdateSessionStatus && (
              <button
                type="button"
                onClick={() =>
                  void onUpdateSessionStatus(
                    chat.id,
                    chat.sessionStatus === 'resolved' ? 'in_progress' : 'resolved'
                  )
                }
                title={
                  chat.sessionStatus === 'resolved'
                    ? '重新激活工单会话'
                    : '完结当前工单会话'
                }
                className={`mr-1 inline-flex items-center gap-1 rounded-[5px] border px-2 py-1 text-[11px] font-medium transition cursor-pointer ${
                  chat.sessionStatus === 'resolved'
                    ? 'border-[#3370ff]/30 bg-[#eef4ff] text-[#3370ff] hover:bg-[#dfeaff]'
                    : 'border-[#e5e6eb] bg-white text-[#646a73] hover:border-[#00a870] hover:text-[#00875a]'
                }`}
              >
                <CheckCircle2 className="h-3 w-3" />
                <span>
                  {chat.sessionStatus === 'resolved' ? '重新激活' : '完结会话'}
                </span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setShowMsgSearch((prev) => {
                  const next = !prev;
                  if (next) {
                    window.setTimeout(() => searchInputRef.current?.focus(), 20);
                  }
                  return next;
                });
              }}
              title="搜索聊天记录 (⌘F)"
              className={`p-1.5 rounded-[6px] transition cursor-pointer ${
                showMsgSearch
                  ? 'bg-[#e8f1ff] text-[#3370ff]'
                  : 'hover:bg-black/[0.05] hover:text-[#1f2329]'
              }`}
            >
              <Search className="h-4 w-4 stroke-[1.8]" />
            </button>
            <button
              type="button"
              onClick={() => toggleSidebar('files')}
              title="群文件"
              className={`p-1.5 rounded-[6px] transition cursor-pointer ${
                activeSidebarTab === 'files'
                  ? 'bg-[#e8f1ff] text-[#3370ff]'
                  : 'hover:bg-black/[0.05] hover:text-[#1f2329]'
              }`}
            >
              <FolderOpen className="h-4 w-4 stroke-[1.8]" />
            </button>

            <button
              type="button"
              onClick={() => toggleSidebar('pin')}
              title="置顶与群公告"
              className={`p-1.5 rounded-[6px] transition cursor-pointer ${
                activeSidebarTab === 'pin'
                  ? 'bg-[#e8f1ff] text-[#3370ff]'
                  : 'hover:bg-black/[0.05] hover:text-[#1f2329]'
              }`}
            >
              <Pin className="h-4 w-4 stroke-[1.8]" />
            </button>

            <button
              type="button"
              onClick={() => toggleSidebar('bitable')}
              title="Multica 任务面板"
              className={`p-1.5 rounded-[6px] transition cursor-pointer ${
                activeSidebarTab === 'bitable'
                  ? 'bg-[#e8f1ff] text-[#3370ff]'
                  : 'hover:bg-black/[0.05] hover:text-[#1f2329]'
              }`}
            >
              <Kanban className="h-4 w-4 stroke-[1.8]" />
            </button>

            <button
              type="button"
              onClick={() => toggleSidebar('members')}
              title="群成员与设置"
              className={`p-1.5 rounded-[6px] transition cursor-pointer ${
                activeSidebarTab === 'members'
                  ? 'bg-[#e8f1ff] text-[#3370ff]'
                  : 'hover:bg-black/[0.05] hover:text-[#1f2329]'
              }`}
            >
              <Users className="h-4 w-4 stroke-[1.8]" />
            </button>
          </div>
        </header>

        {/* Subtle Notice Strip */}
        {visibleNotice && (
          <div className="bg-[#f8f9fa] border-b border-black/[0.06] px-5 py-1.5 flex items-center justify-between text-xs text-[#646a73]">
            <div className="flex items-center gap-2 min-w-0">
              <Bell className="h-3.5 w-3.5 text-[#3370ff] shrink-0" />
              <span className="truncate text-[#4e5969]">{visibleNotice}</span>
            </div>
            <button
              type="button"
              onClick={() => setActiveSidebarTab('pin')}
              className="text-[#3370ff] hover:underline text-xs shrink-0 ml-3 cursor-pointer"
            >
              详情
            </button>
          </div>
        )}

        {chat.category === 'temporary_ticket' &&
          chat.sessionStatus === 'resolved' && (
            <div className="bg-[#f5f6f7] border-b border-black/[0.06] px-5 py-1.5 flex items-center justify-between text-xs text-[#646a73]">
              <span className="truncate">
                任务 {chat.issueKey || ''} 的工单会话已完结归档，讨论记录仍可追溯。
              </span>
              {onUpdateSessionStatus && (
                <button
                  type="button"
                  onClick={() => void onUpdateSessionStatus(chat.id, 'in_progress')}
                  className="text-[#3370ff] hover:underline text-xs font-medium shrink-0 ml-3 cursor-pointer"
                >
                  重新激活
                </button>
              )}
            </div>
          )}

        {/* In-Chat Search Bar (⌘F) */}
        {showMsgSearch && (
          <div className="bg-white border-b border-black/[0.06] px-5 py-2 flex items-center gap-2 text-xs">
            <Search className="h-3.5 w-3.5 text-[#8f959e] shrink-0" />
            <input
              ref={searchInputRef}
              type="text"
              value={msgSearchQuery}
              onChange={(e) => {
                setMsgSearchQuery(e.target.value);
                setMsgSearchIdx(0);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  jumpSearchMatch(e.shiftKey ? msgSearchIdx - 1 : msgSearchIdx);
                } else if (e.key === 'Escape') {
                  setShowMsgSearch(false);
                }
              }}
              placeholder="搜索当前会话历史消息（Enter 跳转下一条）..."
              className="flex-1 bg-transparent text-[#1f2329] placeholder-[#8f959e] focus:outline-none"
            />
            {msgSearchQuery.trim() && (
              <span className="text-[11px] text-[#8f959e] tabular-nums shrink-0">
                {msgSearchMatches.length === 0
                  ? '无匹配'
                  : `${(msgSearchIdx % msgSearchMatches.length) + 1} / ${msgSearchMatches.length}`}
              </span>
            )}
            <button
              type="button"
              disabled={msgSearchMatches.length === 0}
              onClick={() => jumpSearchMatch(msgSearchIdx - 1)}
              className="p-1 rounded hover:bg-black/[0.05] disabled:opacity-35 cursor-pointer"
              title="上一条"
            >
              <ChevronUp className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              disabled={msgSearchMatches.length === 0}
              onClick={() => jumpSearchMatch(msgSearchIdx + 1)}
              className="p-1 rounded hover:bg-black/[0.05] disabled:opacity-35 cursor-pointer"
              title="下一条"
            >
              <ChevronDown className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setShowMsgSearch(false)}
              className="p-1 rounded text-[#8f959e] hover:bg-black/[0.05] cursor-pointer"
              title="关闭"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Message Stream */}
        <div
          ref={scrollContainerRef}
          onScroll={() => {
            const el = scrollContainerRef.current;
            if (!el) return;
            const distFromBottom =
              el.scrollHeight - el.scrollTop - el.clientHeight;
            const nearBottom = distFromBottom < 120;
            isNearBottomRef.current = nearBottom;
            setIsScrolledUp(!nearBottom);
            if (nearBottom && newBelowCount > 0) {
              setNewBelowCount(0);
            }
          }}
          className="flex-1 overflow-y-auto px-5 py-4 space-y-3.5 bg-[#f3f4f6] relative"
        >
          {messages.length === 0 ? (
            <div className="py-16 text-center text-xs text-[#8f959e]">
              暂无消息记录，在下方开始对话吧
            </div>
          ) : (
            messages.map((msg, idx) => {
              const prevDate =
                idx > 0 ? formatDateDivider(messages[idx - 1].createdAtIso) : null;
              const curDate = formatDateDivider(msg.createdAtIso);
              const showDateDivider = idx === 0 || curDate !== prevDate;

              if (msg.kind === 'SYSTEM' || msg.isSystem) {
                return (
                  <React.Fragment key={msg.id}>
                    {showDateDivider && (
                      <div className="flex justify-center py-1">
                        <span className="text-[11px] text-[#8f959e]">{curDate}</span>
                      </div>
                    )}
                    <div className="flex justify-center py-1">
                      <span className="rounded-full bg-black/[0.045] px-3 py-0.5 text-[11.5px] text-[#646a73]">
                        {msg.content}
                      </span>
                    </div>
                  </React.Fragment>
                );
              }

              const sender = users[msg.senderId] || currentUser;
              const isSelf = sender.id === currentUser.id;
              const isHighlighted = highlightedMsgId === msg.id;
              const replyCount = messages.filter(
                (m) => m.replyTo?.id === msg.id
              ).length;

              return (
                <React.Fragment key={msg.id}>
                  {showDateDivider && (
                    <div className="flex justify-center py-1">
                      <span className="text-[11px] text-[#8f959e]">{curDate}</span>
                    </div>
                  )}

                  <div
                    id={`msg-${msg.id}`}
                    onContextMenu={(e) => {
                      const target = e.target as HTMLElement;
                      if (target.closest('[data-attachment-menu]')) return;
                      e.preventDefault();
                      setMsgContextMenu({ x: e.clientX, y: e.clientY, msg });
                    }}
                    className={`flex items-start gap-2.5 group relative rounded-[6px] px-1.5 py-1 transition-colors ${
                      isHighlighted ? 'bg-[#eef4ff]' : 'hover:bg-black/[0.015]'
                    }`}
                  >
                    {/* Hover Quick Action Bar */}
                    <div className="absolute right-2 -top-3 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity flex items-center bg-white border border-black/[0.06] rounded-[8px] shadow-[0_2px_8px_rgba(31,35,41,0.08)] px-1 py-0.5 gap-0.5 z-10">
                      {onToggleReaction &&
                        QUICK_REACTION_EMOJIS.slice(0, 4).map((emoji) => (
                          <button
                            key={emoji}
                            type="button"
                            onClick={() => void onToggleReaction(msg.id, emoji)}
                            title={`回应 ${emoji}`}
                            className="px-1 py-0.5 rounded-[4px] hover:bg-black/[0.06] cursor-pointer text-[12px] leading-none"
                          >
                            {emoji}
                          </button>
                        ))}
                      {onToggleReaction && (
                        <div className="relative">
                          <button
                            type="button"
                            onClick={() =>
                              setReactionPickerMsgId((prev) =>
                                prev === msg.id ? null : msg.id
                              )
                            }
                            title="更多表情回应"
                            className="px-1 py-0.5 rounded-[4px] hover:bg-black/[0.05] text-[#646a73] hover:text-[#1f2329] cursor-pointer flex items-center"
                          >
                            <Smile className="h-3.5 w-3.5" />
                          </button>
                          {reactionPickerMsgId === msg.id && (
                            <div className="absolute right-0 top-full mt-1 z-30 flex items-center gap-0.5 rounded-[8px] border border-[#dee0e3] bg-white p-1 shadow-lg">
                              {QUICK_REACTION_EMOJIS.map((em) => (
                                <button
                                  key={em}
                                  type="button"
                                  onClick={() => {
                                    setReactionPickerMsgId(null);
                                    void onToggleReaction(msg.id, em);
                                  }}
                                  className="px-1.5 py-1 rounded-[5px] hover:bg-[#eef4ff] cursor-pointer text-[13px]"
                                >
                                  {em}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                      <div className="h-3.5 w-[1px] bg-[#eff0f1] mx-0.5" />
                      <button
                        type="button"
                        onClick={() => {
                          setReplyingTo({
                            id: msg.id,
                            senderName: sender.name,
                            text: msg.content.slice(0, 70),
                          });
                          inputRef.current?.focus();
                        }}
                        title="引用回复"
                        className="px-1.5 py-0.5 rounded-[4px] hover:bg-black/[0.05] text-[#646a73] hover:text-[#1f2329] cursor-pointer flex items-center gap-1 text-[11px]"
                      >
                        <Reply className="h-3.5 w-3.5" />
                        <span>回复</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard?.writeText(msg.content);
                          showToast('已复制消息内容');
                        }}
                        title="复制"
                        className="px-1.5 py-0.5 rounded-[4px] hover:bg-black/[0.05] text-[#646a73] hover:text-[#1f2329] cursor-pointer flex items-center gap-1 text-[11px]"
                      >
                        <Copy className="h-3 w-3" />
                      </button>
                      {onForwardMessage && allChats.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setForwardingMsg(msg)}
                          title="转发到其他会话"
                          className="px-1.5 py-0.5 rounded-[4px] hover:bg-black/[0.05] text-[#646a73] hover:text-[#1f2329] cursor-pointer flex items-center gap-1 text-[11px]"
                        >
                          <Forward className="h-3 w-3" />
                        </button>
                      )}
                      {isSelf &&
                        msg.kind === 'TEXT' &&
                        !msg.recalledAt &&
                        onEditMessage && (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingMsgId(msg.id);
                              setEditingMsgText(msg.content);
                            }}
                            title="编辑消息"
                            className="px-1.5 py-0.5 rounded-[4px] hover:bg-black/[0.05] text-[#646a73] hover:text-[#1f2329] cursor-pointer flex items-center"
                          >
                            <Pencil className="h-3 w-3" />
                          </button>
                        )}
                      {isSelf && !msg.recalledAt && onRecallMessage && (
                        <button
                          type="button"
                          onClick={() => void onRecallMessage(msg.id)}
                          title="撤回消息"
                          className="px-1.5 py-0.5 rounded-[4px] hover:bg-[#ffece8] text-[#646a73] hover:text-[#d83931] cursor-pointer flex items-center"
                        >
                          <RotateCcw className="h-3 w-3" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void onTogglePinMessage(msg.id, !msg.isPinned)}
                        title={msg.isPinned ? '取消置顶' : '置顶消息'}
                        className={`px-1.5 py-0.5 rounded-[4px] hover:bg-black/[0.05] cursor-pointer flex items-center gap-1 text-[11px] ${
                          msg.isPinned
                            ? 'text-[#3370ff] font-medium'
                            : 'text-[#646a73] hover:text-[#1f2329]'
                        }`}
                      >
                        <Pin className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    {/* Avatar */}
                    <button
                      type="button"
                      onClick={() => onOpenUserProfile(sender)}
                      className="cursor-pointer shrink-0 mt-0.5"
                    >
                      <UserAvatarBadge user={sender} size="md" />
                    </button>

                    {/* Content */}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <span
                          onClick={() => onOpenUserProfile(sender)}
                          className="text-[12.5px] font-medium text-[#646a73] hover:text-[#3370ff] cursor-pointer"
                        >
                          {sender.name}
                        </span>
                        <BotRoleBadge user={sender} />
                        <span className="text-[11px] text-[#8f959e]">
                          {msg.timestamp}
                        </span>
                      </div>

                      {/* Minimalist DeepSeek/Claude-style inline thinking & tool-call strip */}
                      {msg.agentTrace && msg.agentTrace.steps.length > 0 && (() => {
                        const trace = msg.agentTrace;
                        const isExpanded = Boolean(expandedTraces[msg.id]);
                        const toolCount = trace.steps.reduce(
                          (acc, s) => acc + (s.toolCalls?.length ?? 0),
                          0
                        );
                        const durationText =
                          trace.totalDurationMs >= 1000
                            ? `${(trace.totalDurationMs / 1000).toFixed(1)}s`
                            : `${trace.totalDurationMs}ms`;
                        const modelName = trace.teamName?.startsWith('大模型 · ')
                          ? trace.teamName.slice('大模型 · '.length)
                          : null;
                        const summaryText =
                          toolCount > 0
                            ? `已调用 ${toolCount} 个工具${modelName ? ` (${modelName})` : ''}`
                            : modelName
                            ? `已思考 (${modelName})`
                            : trace.teamName || `执行过程 (${trace.steps.length} 步)`;

                        return (
                          <div className="mt-1 mb-0.5 max-w-2xl">
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedTraces((prev) => ({
                                  ...prev,
                                  [msg.id]: !prev[msg.id],
                                }))
                              }
                              className="inline-flex items-center gap-1.5 rounded-[5px] px-1.5 py-0.5 -ml-1.5 text-[11.5px] text-[#8f959e] hover:bg-black/[0.04] hover:text-[#4e5969] transition-colors cursor-pointer"
                            >
                              <span>{summaryText}</span>
                              <span className="text-[#c9cdd4]">·</span>
                              <span>{durationText}</span>
                              {isExpanded ? (
                                <ChevronDown className="h-3 w-3 text-[#8f959e]" />
                              ) : (
                                <ChevronRight className="h-3 w-3 text-[#8f959e]" />
                              )}
                            </button>

                            {isExpanded && (
                              <div className="mt-1 mb-1.5 ml-1 border-l-2 border-[#d8dce3] pl-3 space-y-1.5 text-[11.5px] leading-[1.45] text-[#646a73]">
                                {trace.steps.map((step, stepIdx) => (
                                  <div key={step.id || stepIdx}>
                                    <div className="flex items-center gap-2">
                                      <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#aeb4bf]" />
                                      <span className="font-medium text-[#4e5969]">
                                        {step.action}
                                      </span>
                                      {typeof step.durationMs === 'number' && (
                                        <span className="text-[10.5px] text-[#a0a6b1]">
                                          {step.durationMs}ms
                                        </span>
                                      )}
                                    </div>
                                    {step.detail && (
                                      <div className="pl-3.5 text-[11px] text-[#8f959e] break-words">
                                        {step.detail}
                                      </div>
                                    )}
                                    {step.toolCalls && step.toolCalls.length > 0 && (
                                      <div className="mt-1 pl-3.5 flex flex-col gap-1">
                                        {step.toolCalls.map((tc, tcIdx) => (
                                          <div
                                            key={`${tc.toolName}-${tcIdx}`}
                                            className="inline-flex flex-col rounded-[5px] bg-black/[0.035] px-2 py-1 text-[10.5px] text-[#4e5969]"
                                          >
                                            <div className="flex items-center gap-1 font-mono text-[#1f2329]">
                                              <Wrench className="h-2.5 w-2.5 text-[#646a73] shrink-0" />
                                              <span className="font-medium">{tc.toolName}</span>
                                              {tc.args && (
                                                <span className="text-[#8f959e] truncate max-w-[320px]">
                                                  ({tc.args})
                                                </span>
                                              )}
                                            </div>
                                            {tc.resultSummary && (
                                              <div className="mt-0.5 text-[#646a73] break-words">
                                                → {tc.resultSummary}
                                              </div>
                                            )}
                                          </div>
                                        ))}
                                      </div>
                                    )}
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })()}

                      {/* Feishu Desktop Crisp Bubble or Standalone Push Card */}
                      {(() => {
                        const isPureCardNotification =
                          Boolean(msg.card) &&
                          !msg.ticketHandover &&
                          (!msg.attachments || msg.attachments.length === 0) &&
                          !msg.replyTo &&
                          msg.kind === 'CARD' &&
                          !msg.content.includes('\n') &&
                          msg.content.trim().length <= 100;

                        if (isPureCardNotification && msg.card) {
                          return (
                            <div className="max-w-2xl">
                              <FeishuCardBubble
                                card={msg.card}
                                standalone
                                currentChatIssueKey={chat.issueKey}
                                onCardAction={(cardId, action) =>
                                  onCardAction(msg.id, cardId, action)
                                }
                                onOpenTicketSession={
                                  onOpenTicketSession
                                    ? (key) => onOpenTicketSession(key)
                                    : undefined
                                }
                              />
                            </div>
                          );
                        }

                        return (
                          <div className="mt-1 space-y-1.5 max-w-2xl">
                            <div
                              className={`inline-block max-w-full rounded-[10px] px-3.5 py-2 text-[13.5px] leading-[1.55] text-[#1f2329] select-text shadow-[0_1px_2px_rgba(31,35,41,0.04)] ${
                                isSelf
                                  ? 'bg-[#dce9ff]'
                                  : 'bg-white ring-1 ring-black/[0.04]'
                              }`}
                            >
                              {msg.replyTo && (
                                <div
                                  onClick={() => handleScrollToMessage(msg.replyTo!.id)}
                                  className="mb-1.5 pl-2 py-0.5 border-l-2 border-[#8f959e] text-[11.5px] text-[#646a73] cursor-pointer hover:text-[#1f2329]"
                                >
                                  <div className="font-medium">{msg.replyTo.senderName}</div>
                                  <div className="truncate opacity-85">{msg.replyTo.text}</div>
                                </div>
                              )}

                              {editingMsgId === msg.id ? (
                                <div className="space-y-1.5 min-w-[240px]">
                                  <textarea
                                    autoFocus
                                    value={editingMsgText}
                                    onChange={(e) => setEditingMsgText(e.target.value)}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter' && !e.shiftKey) {
                                        e.preventDefault();
                                        const next = editingMsgText.trim();
                                        if (next && onEditMessage) {
                                          void onEditMessage(msg.id, next);
                                        }
                                        setEditingMsgId(null);
                                      } else if (e.key === 'Escape') {
                                        setEditingMsgId(null);
                                      }
                                    }}
                                    rows={2}
                                    className="w-full rounded-[6px] border border-[#3370ff] bg-white px-2.5 py-1.5 text-[13px] text-[#1f2329] focus:outline-none"
                                  />
                                  <div className="flex items-center justify-end gap-1.5 text-[11px]">
                                    <button
                                      type="button"
                                      onClick={() => setEditingMsgId(null)}
                                      className="rounded px-2 py-0.5 text-[#646a73] hover:bg-black/[0.05] cursor-pointer"
                                    >
                                      取消
                                    </button>
                                    <button
                                      type="button"
                                      disabled={!editingMsgText.trim()}
                                      onClick={() => {
                                        const next = editingMsgText.trim();
                                        if (next && onEditMessage) {
                                          void onEditMessage(msg.id, next);
                                        }
                                        setEditingMsgId(null);
                                      }}
                                      className="rounded bg-[#3370ff] px-2.5 py-0.5 text-white hover:bg-[#245bdb] disabled:opacity-45 cursor-pointer"
                                    >
                                      保存
                                    </button>
                                  </div>
                                </div>
                              ) : (
                                <>
                                  <MarkdownContent content={msg.content} variant="bubble" />
                                  {msg.editedAt && (
                                    <span className="ml-1.5 text-[10.5px] text-[#8f959e]">
                                      (已编辑)
                                    </span>
                                  )}
                                </>
                              )}

                              {/* Attachments: Images open Centered Lightbox; Files open Right Split Preview */}
                              {msg.attachments && msg.attachments.length > 0 && (
                                <div className="mt-2 space-y-1.5">
                                  {msg.attachments.map((att) => {
                                    const base = normalizeJiraBaseUrl(jiraBaseUrl);
                                    const inlineUrl = `${base}${att.url}?inline=1`;
                                    const downloadUrl = `${base}${att.url}?download=1`;
                                    const isImg = isImageFile(
                                      att.filename,
                                      att.mimeType
                                    );
                                    return isImg ? (
                                      <button
                                        key={att.id}
                                        type="button"
                                        data-attachment-menu="true"
                                        onClick={() =>
                                          setLightboxImage({
                                            filename: att.filename,
                                            inlineUrl,
                                            downloadUrl,
                                            sizeBytes: att.sizeBytes,
                                            messageId: msg.id,
                                          })
                                        }
                                        onContextMenu={(e) => {
                                          e.preventDefault();
                                          setBubbleFileMenu({
                                            x: e.clientX,
                                            y: e.clientY,
                                            attachment: att,
                                            messageId: msg.id,
                                          });
                                        }}
                                        title="点击查看大图"
                                        className="block overflow-hidden rounded-[6px] border border-[#dee0e3] hover:border-[#3370ff]/60 cursor-zoom-in transition"
                                      >
                                        <img
                                          src={inlineUrl}
                                          alt={att.filename}
                                          className="max-h-52 max-w-full object-contain bg-white"
                                        />
                                      </button>
                                    ) : (
                                      <div
                                        key={att.id}
                                        data-attachment-menu="true"
                                        onClick={() => {
                                          setThreadRootMsg(null);
                                          setActiveSidebarTab('files');
                                          setIsPreviewExpandedModal(false);
                                          setActiveFilePreview({
                                            kind: 'attachment',
                                            attachment: att,
                                            sourceMessageId: msg.id,
                                          });
                                        }}
                                        onContextMenu={(e) => {
                                          e.preventDefault();
                                          setBubbleFileMenu({
                                            x: e.clientX,
                                            y: e.clientY,
                                            attachment: att,
                                            messageId: msg.id,
                                          });
                                        }}
                                        role="button"
                                        tabIndex={0}
                                        onKeyDown={(e) => {
                                          if (e.key === 'Enter' || e.key === ' ') {
                                            e.preventDefault();
                                            setThreadRootMsg(null);
                                            setActiveSidebarTab('files');
                                            setIsPreviewExpandedModal(false);
                                            setActiveFilePreview({
                                              kind: 'attachment',
                                              attachment: att,
                                              sourceMessageId: msg.id,
                                            });
                                          }
                                        }}
                                        className="group/att flex items-center justify-between gap-3 rounded-[8px] border border-black/[0.06] bg-[#f7f8fa] px-3 py-2 text-xs hover:border-[#3370ff]/50 hover:bg-[#eef4ff]/50 cursor-pointer transition"
                                      >
                                        <div className="flex items-center gap-2 min-w-0">
                                          <FileTypeIcon fileName={att.filename} size={18} />
                                          <span className="truncate font-medium text-[#1f2329] group-hover/att:text-[#3370ff]">
                                            {att.filename}
                                          </span>
                                        </div>
                                        <div className="flex items-center gap-2 shrink-0">
                                          <span className="text-[10.5px] text-[#8f959e] font-mono tabular-nums">
                                            {formatFileSize(att.sizeBytes)}
                                          </span>
                                          <a
                                            href={downloadUrl}
                                            download={att.filename}
                                            title="下载原文件"
                                            onClick={(e) => e.stopPropagation()}
                                            className="inline-flex h-5 w-5 items-center justify-center rounded text-[#646a73] hover:bg-black/[0.06] hover:text-[#1f2329]"
                                          >
                                            <Download className="h-3 w-3" />
                                          </a>
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>
                              )}

                              {/* Clean Native Ticket Handover Card (No Gradients) */}
                              {msg.ticketHandover && (
                                <div className="mt-2 w-[340px] max-w-full rounded-[10px] border border-black/[0.06] border-l-[3px] border-l-[#3370ff] bg-white p-3 shadow-[0_2px_8px_rgba(31,35,41,0.05)]">
                                  <div className="flex items-center justify-between gap-2 pb-2 border-b border-black/[0.05]">
                                    <div className="min-w-0">
                                      <div className="text-[12.5px] font-semibold text-[#1f2329] truncate">
                                        {msg.ticketHandover.ticketTitle}
                                      </div>
                                      <div className="text-[11px] font-mono text-[#646a73]">
                                        {msg.ticketHandover.jiraKey || msg.ticketHandover.ticketId} ·{' '}
                                        {msg.ticketHandover.sprint}
                                      </div>
                                    </div>
                                  </div>

                                  <div className="grid grid-cols-2 gap-2 my-2 rounded-[6px] bg-[#f7f8fa] px-2.5 py-2 text-[11.5px]">
                                    <div>
                                      <span className="text-[#8f959e]">发起人：</span>
                                      <span className="font-medium text-[#1f2329]">
                                        {msg.ticketHandover.plannerName}
                                      </span>
                                    </div>
                                    <div>
                                      <span className="text-[#8f959e]">分支：</span>
                                      <span className="font-mono text-[#1f2329]">
                                        {msg.ticketHandover.branch}
                                      </span>
                                    </div>
                                  </div>

                                  {msg.ticketHandover.goals?.length > 0 && (
                                    <div className="space-y-1 mb-2.5 text-[11.5px] text-[#4e5969]">
                                      {msg.ticketHandover.goals.map((g, i) => (
                                        <div key={i} className="flex items-start gap-1.5">
                                          <CheckCircle2 className="h-3.5 w-3.5 text-[#00a870] shrink-0 mt-0.5" />
                                          <span>{g}</span>
                                        </div>
                                      ))}
                                    </div>
                                  )}

                                  <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#eff0f1]">
                                    {msg.ticketHandover.jiraUrl && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          openJiraExternalUrl(msg.ticketHandover!.jiraUrl!)
                                        }
                                        className="inline-flex h-7 items-center gap-1 rounded-[6px] border border-[#dee0e3] bg-white px-2.5 text-[11.5px] font-medium text-[#1f2329] hover:bg-[#f5f6f7] cursor-pointer"
                                      >
                                        <span>在工作台打开</span>
                                        <RiArrowRightUpLine className="h-3.5 w-3.5 opacity-75 shrink-0" />
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => {
                                        if (
                                          msg.ticketHandover!.jiraKey &&
                                          onOpenTicketSession
                                        ) {
                                          onOpenTicketSession(
                                            msg.ticketHandover!.jiraKey!
                                          );
                                        } else {
                                          onSelectChat(
                                            msg.ticketHandover!.targetChatId
                                          );
                                        }
                                      }}
                                      className="inline-flex h-7 items-center gap-1 rounded-[6px] bg-[#3370ff] px-2.5 text-[11.5px] font-medium text-white hover:bg-[#245bdb] cursor-pointer"
                                    >
                                      <span>进入工单会话</span>
                                      <ChevronRight className="h-3.5 w-3.5" />
                                    </button>
                                  </div>
                                </div>
                              )}
                            </div>

                            {/* Interactive Feishu Card decoupled from text bubble */}
                            {msg.card && (
                              <FeishuCardBubble
                                card={msg.card}
                                standalone
                                currentChatIssueKey={chat.issueKey}
                                onCardAction={(cardId, action) =>
                                  onCardAction(msg.id, cardId, action)
                                }
                                onOpenTicketSession={
                                  onOpenTicketSession
                                    ? (key) => onOpenTicketSession(key)
                                    : undefined
                                }
                              />
                            )}
                          </div>
                        );
                      })()}

                        {/* Emoji Reactions Strip */}
                        {msg.reactions && msg.reactions.length > 0 && (
                          <div className="mt-1.5 flex flex-wrap items-center gap-1">
                            {msg.reactions.map((r) => {
                              const active = Boolean(
                                r.userIds?.includes(currentUser.id) ||
                                  r.users.includes(currentUser.name)
                              );
                              return (
                                <button
                                  key={r.emoji}
                                  type="button"
                                  onClick={() =>
                                    onToggleReaction &&
                                    void onToggleReaction(msg.id, r.emoji)
                                  }
                                  title={r.users.join('、')}
                                  className={`${UI_REACTION_CHIP_BASE_CLASS} ${
                                    active
                                      ? 'border-[#3370ff]/25 bg-[#eef3ff] text-[#3370ff] font-medium'
                                      : 'border-transparent bg-[#f2f3f5] text-[#4e5969] hover:bg-[#e5e6eb]'
                                  }`}
                                >
                                  <span>{r.emoji}</span>
                                  <span>{r.count ?? r.users.length}</span>
                                </button>
                              );
                            })}
                          </div>
                        )}

                        {replyCount > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              setActiveSidebarTab(null);
                              setThreadRootMsg(msg);
                            }}
                            className="mt-1 flex items-center gap-1 text-[11.5px] text-[#3370ff] hover:underline cursor-pointer"
                          >
                            <MessageSquare className="h-3 w-3" />
                            <span>{replyCount} 条回复</span>
                          </button>
                        )}
                      </div>
                    </div>
                </React.Fragment>
              );
            })
          )}

          {liveAgentRun && (() => {
            const liveSender = users[liveAgentRun.senderId] || {
              id: liveAgentRun.senderId,
              name: '数字员工',
              avatar: '',
              role: 'Digital Employee',
              status: 'online' as const,
              isBot: true,
              userType: 'digital_employee' as const,
            };
            const liveSeconds = (liveElapsedMs / 1000).toFixed(1);
            return (
              <div className="flex items-start gap-2.5 px-2 py-1.5 rounded-[8px]">
                <UserAvatarBadge user={liveSender} size="sm" />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-[12.5px] font-medium text-[#646a73]">
                      {liveSender.name}
                    </span>
                    <BotRoleBadge user={liveSender} />
                    <UiBadge tone="green">
                      <span className="relative flex h-1.5 w-1.5">
                        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#10b981] opacity-75" />
                        <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-[#059669]" />
                      </span>
                      运行中 · {liveSeconds}s
                    </UiBadge>
                  </div>

                  {/* Live animated DeepSeek/Claude-style step timeline */}
                  <div className="mt-1 mb-1 max-w-2xl">
                    <div className="inline-flex items-center gap-1.5 text-[11.5px] text-[#4e5969] font-medium">
                      <Loader2 className="h-3 w-3 animate-spin text-[#3370ff] shrink-0" />
                      <span>{liveAgentRun.headline}</span>
                    </div>

                    {liveAgentRun.steps.length > 0 && (
                      <div className="mt-1.5 ml-1 border-l-2 border-[#3370ff]/35 pl-3 space-y-1.5 text-[11.5px] leading-[1.45]">
                        {liveAgentRun.steps.map((step, stepIdx) => (
                          <div key={step.id || stepIdx}>
                            <div className="flex items-center gap-2">
                              {step.status === 'running' ? (
                                <span className="relative flex h-2 w-2 shrink-0">
                                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#3370ff] opacity-75" />
                                  <span className="relative inline-flex rounded-full h-2 w-2 bg-[#3370ff]" />
                                </span>
                              ) : (
                                <Check className="h-3 w-3 shrink-0 text-[#00a870]" />
                              )}
                              <span
                                className={
                                  step.status === 'running'
                                    ? 'font-medium text-[#1f2329]'
                                    : 'font-medium text-[#4e5969]'
                                }
                              >
                                {step.action}
                              </span>
                              {step.status === 'running' ? (
                                <span className="text-[10.5px] text-[#3370ff] animate-pulse">
                                  执行中...
                                </span>
                              ) : (
                                typeof step.durationMs === 'number' && (
                                  <span className="text-[10.5px] text-[#a0a6b1]">
                                    {step.durationMs}ms
                                  </span>
                                )
                              )}
                            </div>
                            {step.detail && (
                              <div className="pl-4 text-[11px] text-[#8f959e] break-words">
                                {step.detail}
                              </div>
                            )}
                            {step.toolCalls && step.toolCalls.length > 0 && (
                              <div className="mt-1 pl-4 flex flex-col gap-1">
                                {step.toolCalls.map((tc, tcIdx) => (
                                  <div
                                    key={`${tc.toolName}-${tcIdx}`}
                                    className="inline-flex flex-col rounded-[5px] bg-black/[0.035] px-2 py-1 text-[10.5px] text-[#4e5969]"
                                  >
                                    <div className="flex items-center gap-1 font-mono text-[#1f2329]">
                                      <Wrench className="h-2.5 w-2.5 text-[#3370ff] shrink-0" />
                                      <span className="font-medium">{tc.toolName}</span>
                                      {tc.args && (
                                        <span className="text-[#8f959e] truncate max-w-[320px]">
                                          ({tc.args})
                                        </span>
                                      )}
                                    </div>
                                    {tc.resultSummary && (
                                      <div className="mt-0.5 text-[#059669] break-words">
                                        → {tc.resultSummary}
                                      </div>
                                    )}
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Live streaming answer bubble or subtle animated typing pulse */}
                  {liveAgentRun.streamingText ? (
                    <div className="mt-1 inline-block max-w-2xl rounded-[10px] bg-white ring-1 ring-black/[0.04] px-3.5 py-2 text-[13.5px] leading-[1.55] text-[#1f2329] shadow-[0_1px_2px_rgba(31,35,41,0.04)]">
                      <MarkdownContent
                        content={liveAgentRun.streamingText}
                        variant="bubble"
                        trailingCursor
                      />
                    </div>
                  ) : (
                    <div className="mt-1 inline-flex items-center gap-1.5 rounded-[10px] bg-white/80 ring-1 ring-black/[0.04] px-3 py-2 text-[12.5px] text-[#8f959e]">
                      <span className="h-1.5 w-1.5 rounded-full bg-[#3370ff] animate-bounce [animation-delay:-0.25s]" />
                      <span className="h-1.5 w-1.5 rounded-full bg-[#3370ff] animate-bounce [animation-delay:-0.1s]" />
                      <span className="h-1.5 w-1.5 rounded-full bg-[#3370ff] animate-bounce" />
                    </div>
                  )}
                </div>
              </div>
            );
          })()}

          <div ref={messagesEndRef} />
        </div>

        {/* Floating Scroll-To-Bottom / Unread Pill */}
        {isScrolledUp && (
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                isNearBottomRef.current = true;
                setIsScrolledUp(false);
                setNewBelowCount(0);
                messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
              }}
              className="absolute right-5 bottom-3 z-20 inline-flex items-center gap-1 rounded-full border border-[#dee0e3] bg-white px-3 py-1.5 text-[11.5px] font-medium text-[#3370ff] shadow-md hover:bg-[#eef4ff] cursor-pointer transition"
            >
              <ChevronDown className="h-3.5 w-3.5" />
              <span>
                {newBelowCount > 0
                  ? `${newBelowCount} 条新消息`
                  : '回到底部'}
              </span>
            </button>
          </div>
        )}

        {/* Clean Feishu Desktop Composer */}
        <div className="border-t border-black/[0.08] bg-white px-4 py-2.5 relative">
          {/* @Mention Popover */}
          {showMentionMenu && (
            <div className="absolute bottom-full left-4 mb-1.5 w-60 rounded-[8px] border border-[#dee0e3] bg-white shadow-lg p-1 z-40 max-h-56 overflow-y-auto">
              <div className="px-2 py-1 text-[11px] text-[#8f959e]">
                {mentionQuery ? `匹配 “@${mentionQuery}”` : '选择成员或助手（↑↓ Enter）'}
              </div>
              {filteredMentionMembers.length === 0 ? (
                <div className="px-2 py-2 text-[11px] text-[#8f959e] text-center">
                  未找到匹配成员
                </div>
              ) : (
                filteredMentionMembers.map((member, mIdx) => (
                  <button
                    key={member.id}
                    type="button"
                    onMouseEnter={() => setMentionActiveIdx(mIdx)}
                    onClick={() => handleSelectMention(member)}
                    className={`w-full flex items-center justify-between rounded-[6px] px-2 py-1.5 text-xs text-left cursor-pointer ${
                      mIdx === mentionActiveIdx
                        ? 'bg-[#eef4ff] text-[#3370ff]'
                        : 'hover:bg-[#f2f3f5] text-[#1f2329]'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <UserAvatarBadge user={member} size="xs" />
                      <span className="truncate">{member.name}</span>
                    </div>
                    {member.isBot && (
                      <span className="text-[10px] text-[#8f959e]">助手</span>
                    )}
                  </button>
                ))
              )}
            </div>
          )}

          {/* Native Slash Command Palette */}
          {showSlashMenu && (
            <div className="absolute bottom-full left-4 mb-1.5 w-72 rounded-[8px] border border-[#dee0e3] bg-white shadow-lg p-1.5 z-40">
              <div className="px-2 py-1 text-[11px] font-medium text-[#8f959e]">
                Multica 快捷指令（↑↓ Enter）
              </div>
              {slashCommands.map((item, sIdx) => (
                <button
                  key={item.cmd}
                  type="button"
                  onMouseEnter={() => setSlashActiveIdx(sIdx)}
                  onClick={() => handleSelectSlash(item)}
                  className={`w-full flex flex-col items-start rounded-[6px] px-2.5 py-1.5 text-left cursor-pointer ${
                    sIdx === slashActiveIdx ? 'bg-[#eef4ff]' : 'hover:bg-[#f5f6f7]'
                  }`}
                >
                  <span className="font-mono text-xs font-medium text-[#3370ff]">
                    {item.label}
                  </span>
                  <span className="text-[11px] text-[#646a73]">{item.desc}</span>
                </button>
              ))}
            </div>
          )}

          {/* Emoji Picker Popover */}
          {showEmojiPicker && (
            <div className="absolute bottom-full left-4 mb-1.5 w-64 rounded-[8px] border border-[#dee0e3] bg-white shadow-lg p-2 z-40">
              <div className="text-[11px] font-medium text-[#8f959e] mb-1.5 px-0.5">
                常用表情
              </div>
              <div className="grid grid-cols-8 gap-1">
                {COMPOSER_EMOJI_LIST.map((em) => (
                  <button
                    key={em}
                    type="button"
                    onClick={() => insertEmojiAtCursor(em)}
                    className="h-7 w-7 flex items-center justify-center rounded-[5px] hover:bg-[#eef4ff] text-[15px] cursor-pointer"
                  >
                    {em}
                  </button>
                ))}
              </div>
            </div>
          )}

          {replyingTo && (
            <div className="mb-2 px-2.5 py-1 bg-[#f5f6f7] rounded-[6px] flex items-center justify-between text-xs text-[#646a73]">
              <div className="truncate">
                <span className="text-[#8f959e]">回复 </span>
                <span className="font-medium text-[#1f2329]">
                  {replyingTo.senderName}：
                </span>
                <span>{replyingTo.text}</span>
              </div>
              <button
                type="button"
                onClick={() => setReplyingTo(null)}
                className="p-0.5 text-[#8f959e] hover:text-[#1f2329] cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {pendingUpload && (
            <div className="mb-2 px-2.5 py-2 bg-[#f7f8fa] border border-[#dee0e3] rounded-[8px] flex items-center justify-between gap-2.5 text-xs">
              <div className="flex items-center gap-2.5 min-w-0">
                {pendingUpload.isImage && pendingUpload.previewUrl ? (
                  <img
                    src={pendingUpload.previewUrl}
                    alt={pendingUpload.file.name}
                    className="h-11 w-14 rounded-[5px] object-cover border border-black/[0.08] shrink-0"
                  />
                ) : (
                  <FileTypeIcon fileName={pendingUpload.file.name} size={20} />
                )}
                <div className="min-w-0">
                  <div className="font-medium text-[#1f2329] truncate">
                    {pendingUpload.file.name}
                  </div>
                  <div className="text-[11px] text-[#8f959e] tabular-nums">
                    {formatFileSize(pendingUpload.file.size)} · 可输入配文后按 Enter 发送
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={clearPendingUpload}
                className="p-1 text-[#8f959e] hover:text-[#1f2329] cursor-pointer"
                title="移除待发文件"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* Toolbar */}
          <div className="flex items-center gap-1 pb-1.5 text-[#646a73]">
            <input
              ref={fileInputRef}
              type="file"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void onUploadFile(file);
                e.target.value = '';
              }}
            />
            <input
              ref={imageInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void onUploadFile(file);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => {
                setShowEmojiPicker((prev) => !prev);
                setShowMentionMenu(false);
                setShowSlashMenu(false);
              }}
              title="插入表情"
              className={`p-1.5 rounded-[5px] cursor-pointer ${
                showEmojiPicker
                  ? 'bg-[#e8f1ff] text-[#3370ff]'
                  : 'hover:bg-black/[0.05] hover:text-[#1f2329]'
              }`}
            >
              <Smile className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                setShowMentionMenu((prev) => !prev);
                setMentionQuery('');
                setShowEmojiPicker(false);
              }}
              title="提及成员 (@)"
              className="p-1.5 rounded-[5px] hover:bg-black/[0.05] hover:text-[#1f2329] cursor-pointer"
            >
              <AtSign className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              title="上传文件"
              className="p-1.5 rounded-[5px] hover:bg-black/[0.05] hover:text-[#1f2329] cursor-pointer"
            >
              <Paperclip className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => imageInputRef.current?.click()}
              title="发送图片"
              className="p-1.5 rounded-[5px] hover:bg-black/[0.05] hover:text-[#1f2329] cursor-pointer"
            >
              <ImageIcon className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                setShowSlashMenu((prev) => !prev);
                setShowEmojiPicker(false);
              }}
              title="快捷命令 (/task)"
              className="p-1.5 rounded-[5px] hover:bg-black/[0.05] hover:text-[#1f2329] cursor-pointer"
            >
              <Command className="h-4 w-4" />
            </button>
          </div>

          <textarea
            ref={inputRef}
            value={inputText}
            onChange={handleInputChange}
            onKeyDown={handleKeyDown}
            onPaste={handlePaste}
            placeholder={
              chat.category === 'temporary_ticket' && chat.issueKey
                ? `围绕任务 ${chat.issueKey} 协作，支持粘贴截图、拖拽文件、@ 提及或 / 指令`
                : `发送给 ${chat.name}，支持粘贴截图、拖拽文件、@ 提及或 / 指令`
            }
            rows={3}
            className="w-full resize-none bg-transparent text-[13.5px] leading-relaxed text-[#1f2329] placeholder-[#8f959e] focus:outline-none"
          />

          <div className="flex items-center justify-between pt-1">
            <span className="text-[11px] text-[#8f959e]">
              Enter 发送，Shift + Enter 换行
            </span>
            <button
              type="button"
              onClick={() => void handleSend()}
              disabled={!inputText.trim() && !pendingUpload}
              className={`inline-flex h-7 items-center gap-1.5 rounded-[6px] px-3 text-xs font-medium transition cursor-pointer ${
                inputText.trim() || pendingUpload
                  ? 'bg-[#3370ff] text-white hover:bg-[#245bdb]'
                  : 'bg-[#f2f3f5] text-[#bbbfc4] cursor-not-allowed'
              }`}
            >
              <span>发送</span>
              <Send className="h-3 w-3" />
            </button>
          </div>
        </div>
      </div>

      {/* Thread Drawer */}
      {threadRootMsg && (
        <aside className="w-80 shrink-0 border-l border-black/[0.08] bg-white flex flex-col h-full">
          <div className="h-13 px-4 border-b border-black/[0.08] flex items-center justify-between shrink-0">
            <span className="text-[13px] font-semibold text-[#1f2329]">
              话题回复
            </span>
            <button
              type="button"
              onClick={() => setThreadRootMsg(null)}
              className="p-1 rounded-[5px] text-[#8f959e] hover:bg-black/[0.05] cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-3.5 space-y-3 bg-[#f8f9fa]">
            <div className="bg-white rounded-[8px] border border-[#dee0e3] p-3 text-xs">
              <div className="font-medium text-[#1f2329] mb-1">
                {(users[threadRootMsg.senderId] || currentUser).name}
              </div>
              <MarkdownContent content={threadRootMsg.content} variant="thread" />
            </div>

            {messages
              .filter((m) => m.replyTo?.id === threadRootMsg.id)
              .map((reply) => {
                const replySender = users[reply.senderId] || currentUser;
                return (
                  <div key={reply.id} className="flex items-start gap-2">
                    <UserAvatarBadge user={replySender} size="xs" />
                    <div className="flex-1 min-w-0 bg-white rounded-[6px] border border-[#eff0f1] p-2.5 text-xs">
                      <div className="flex items-center justify-between mb-1">
                        <span className="font-medium text-[#1f2329]">
                          {replySender.name}
                        </span>
                        <span className="text-[10px] text-[#8f959e]">
                          {reply.timestamp}
                        </span>
                      </div>
                      <MarkdownContent content={reply.content} variant="thread" />
                    </div>
                  </div>
                );
              })}
          </div>

          <div className="border-t border-black/[0.08] p-3 bg-white flex items-end gap-2">
            <textarea
              value={threadInputText}
              onChange={(e) => setThreadInputText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  handleSendThreadReply();
                }
              }}
              placeholder="回复..."
              rows={2}
              className="flex-1 resize-none rounded-[6px] bg-[#f5f6f7] p-2 text-xs text-[#1f2329] placeholder-[#8f959e] focus:bg-white focus:outline-none focus:ring-1 focus:ring-[#3370ff]"
            />
            <button
              type="button"
              onClick={handleSendThreadReply}
              disabled={!threadInputText.trim()}
              className="h-8 w-8 flex items-center justify-center rounded-[6px] bg-[#3370ff] text-white disabled:bg-[#f2f3f5] disabled:text-[#bbbfc4] cursor-pointer"
            >
              <Send className="h-3.5 w-3.5" />
            </button>
          </div>
        </aside>
      )}

      {/* Right Sidebar (Closed by default) */}
      {activeSidebarTab && (
        <UnifiedRightSidebar
          chat={chat}
          members={groupMembers}
          allUsers={users}
          currentUserId={currentUser.id}
          activeTab={activeSidebarTab}
          onClose={() => setActiveSidebarTab(null)}
          onSelectMember={onOpenUserProfile}
          jiraBaseUrl={jiraBaseUrl}
          projectKey={projectKey}
          jiraIssues={jiraIssues}
          jiraSprints={jiraSprints}
          attachments={attachments}
          pinnedMessages={messages.filter((m) => m.isPinned)}
          onRefreshJiraIssues={onRefreshJiraIssues}
          onUpdateNotice={onUpdateNotice}
          onUploadFile={onUploadFile}
          onTogglePinMessage={onTogglePinMessage}
          onToggleChatPreference={onToggleChatPreference}
          onAddMembers={onAddMembers}
          onRemoveMember={onRemoveMember}
          onLeaveGroup={onLeaveGroup}
          ticketSessionsByIssueKey={ticketSessionsByIssueKey}
          onOpenTicketSession={onOpenTicketSession}
          onUpdateSessionStatus={onUpdateSessionStatus}
          onTransitionIssue={onTransitionIssue}
          onInsertChatText={(snippet) => {
            setInputText((prev) => (prev ? `${prev} ${snippet}` : snippet));
            inputRef.current?.focus();
          }}
          activeFilePreview={activeFilePreview}
          isPreviewExpandedModal={isPreviewExpandedModal}
          onSelectPreviewFile={(target) => {
            setActiveFilePreview(target);
            if (!target) setIsPreviewExpandedModal(false);
          }}
          onTogglePreviewExpand={() =>
            setIsPreviewExpandedModal((prev) => !prev)
          }
          onOpenImageLightbox={(img) => setLightboxImage(img)}
          onScrollToMessage={handleScrollToMessage}
        />
      )}

      <ImageLightboxModal
        image={lightboxImage}
        onClose={() => setLightboxImage(null)}
        onScrollToMessage={handleScrollToMessage}
        onInsertChatText={(snippet) => {
          setInputText((prev) => (prev ? `${prev} ${snippet}` : snippet));
          inputRef.current?.focus();
        }}
      />

      <FileContextMenu
        position={
          bubbleFileMenu ? { x: bubbleFileMenu.x, y: bubbleFileMenu.y } : null
        }
        actions={
          bubbleFileMenu
            ? (() => {
                const { attachment: att, messageId } = bubbleFileMenu;
                const base = normalizeJiraBaseUrl(jiraBaseUrl);
                const inlineUrl = `${base}${att.url}?inline=1`;
                const downloadUrl = `${base}${att.url}?download=1`;
                const isImg = isImageFile(att.filename, att.mimeType);
                const items: ContextMenuAction[] = [
                  {
                    id: 'open',
                    label: isImg ? '查看大图' : '右侧分栏预览',
                    icon: <Eye className="h-3.5 w-3.5" />,
                    onClick: () => {
                      if (isImg) {
                        setLightboxImage({
                          filename: att.filename,
                          inlineUrl,
                          downloadUrl,
                          sizeBytes: att.sizeBytes,
                          messageId,
                        });
                      } else {
                        setThreadRootMsg(null);
                        setActiveSidebarTab('files');
                        setIsPreviewExpandedModal(false);
                        setActiveFilePreview({
                          kind: 'attachment',
                          attachment: att,
                          sourceMessageId: messageId,
                        });
                      }
                    },
                  },
                  {
                    id: 'cite',
                    label: '引用到当前对话',
                    icon: <MessageSquarePlus className="h-3.5 w-3.5" />,
                    onClick: () => {
                      const snippet = `\`${att.filename}\` `;
                      setInputText((prev) =>
                        prev ? `${prev} ${snippet}` : snippet
                      );
                      inputRef.current?.focus();
                    },
                  },
                  {
                    id: 'download',
                    label: '下载原文件',
                    icon: <Download className="h-3.5 w-3.5" />,
                    dividerBefore: true,
                    onClick: () => {
                      const a = document.createElement('a');
                      a.href = downloadUrl;
                      a.download = att.filename;
                      a.click();
                    },
                  },
                ];
                return items;
              })()
            : []
        }
        onClose={() => setBubbleFileMenu(null)}
      />

      <FileContextMenu
        position={
          msgContextMenu ? { x: msgContextMenu.x, y: msgContextMenu.y } : null
        }
        actions={
          msgContextMenu
            ? (() => {
                const { msg } = msgContextMenu;
                const msgSender = users[msg.senderId];
                const isSelfMsg = msg.senderId === currentUser.id;
                const items: ContextMenuAction[] = [];
                if (onToggleReaction && !msg.recalledAt) {
                  items.push({
                    id: 'react-thumb',
                    label: '回应 👍',
                    icon: <Smile className="h-3.5 w-3.5" />,
                    onClick: () => void onToggleReaction(msg.id, '👍'),
                  });
                }
                items.push(
                  {
                    id: 'reply',
                    label: '回复',
                    icon: <Reply className="h-3.5 w-3.5" />,
                    onClick: () => {
                      setReplyingTo({
                        id: msg.id,
                        senderName: msgSender?.name || '成员',
                        text: msg.content.slice(0, 70),
                      });
                      inputRef.current?.focus();
                    },
                  },
                  {
                    id: 'copy',
                    label: '复制',
                    icon: <Copy className="h-3.5 w-3.5" />,
                    onClick: () => {
                      void navigator.clipboard?.writeText(msg.content);
                      showToast('已复制消息内容');
                    },
                  }
                );
                if (onForwardMessage && allChats.length > 0 && !msg.recalledAt) {
                  items.push({
                    id: 'forward',
                    label: '转发',
                    icon: <Forward className="h-3.5 w-3.5" />,
                    onClick: () => setForwardingMsg(msg),
                  });
                }
                if (!msg.recalledAt) {
                  items.push({
                    id: 'pin',
                    label: msg.isPinned ? '取消置顶' : '置顶消息',
                    icon: <Pin className="h-3.5 w-3.5" />,
                    onClick: () => void onTogglePinMessage(msg.id, !msg.isPinned),
                  });
                }
                if (
                  isSelfMsg &&
                  msg.kind === 'TEXT' &&
                  !msg.recalledAt &&
                  onEditMessage
                ) {
                  items.push({
                    id: 'edit',
                    label: '编辑',
                    icon: <Pencil className="h-3.5 w-3.5" />,
                    dividerBefore: true,
                    onClick: () => {
                      setEditingMsgId(msg.id);
                      setEditingMsgText(msg.content);
                    },
                  });
                }
                if (
                  isSelfMsg &&
                  !msg.recalledAt &&
                  msg.kind !== 'SYSTEM' &&
                  onRecallMessage
                ) {
                  items.push({
                    id: 'recall',
                    label: '撤回',
                    icon: <RotateCcw className="h-3.5 w-3.5 text-[#d83931]" />,
                    dividerBefore: !onEditMessage || msg.kind !== 'TEXT',
                    onClick: () => void onRecallMessage(msg.id),
                  });
                }
                return items;
              })()
            : []
        }
        onClose={() => setMsgContextMenu(null)}
      />

      <ForwardMessageModal
        message={forwardingMsg}
        chats={allChats}
        users={users}
        currentUserId={currentUser.id}
        currentChatId={chat.id}
        onClose={() => setForwardingMsg(null)}
        onForward={async (m, targetChat) => {
          if (onForwardMessage) {
            await onForwardMessage(m, targetChat.id);
            showToast(`已转发至「${targetChat.name}」`);
          }
        }}
      />
    </div>
  );
};
