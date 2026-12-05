import React, { useEffect, useMemo, useState } from 'react';
import { Chat, ImAttachment, Message, User } from '../types/im';
import {
  JiraIssueSummary,
  JiraSprintSummary,
  normalizeJiraBaseUrl,
  openJiraExternalUrl,
  updateIssueSprint,
} from '../services/jiraBridge';
import { ChatAvatarBadge, UserAvatarBadge } from './AvatarBadge';
import { GitRepoPanel, type GitFilePreviewPayload } from './GitRepoPanel';
import { FilePreviewPane, type PreviewFileTarget } from './FilePreviewPane';
import { type LightboxImageTarget } from './ImageLightboxModal';
import { FileContextMenu, type ContextMenuAction } from './FileContextMenu';
import { UiBadge } from './UiBadge';
import { FileTypeIcon } from './FileTypeIcon';
import { formatFileSize, isImageFile } from '../utils/filePreview';
import {
  getTicketPriorityMeta,
  stripProjectPrefix,
} from '../lib/ticketUtils';
import {
  RiArrowRightUpLine,
  RiDownload2Line,
  RiFolderUploadLine,
  RiHardDrive2Line,
} from '@remixicon/react';
import {
  Bell,
  BellOff,
  Check,
  ChevronDown,
  Download,
  Eye,
  FolderOpen,
  GitBranch,
  GitCommitHorizontal,
  Kanban,
  Layers,
  LogOut,
  MapPin,
  MessageSquare,
  MessageSquarePlus,
  Pencil,
  Pin,
  Plus,
  RefreshCw,
  Search,
  UserMinus,
  Users,
  X,
} from 'lucide-react';

export type RightSidebarTab = 'files' | 'pin' | 'bitable' | 'members';

interface UnifiedRightSidebarProps {
  chat: Chat;
  members: User[];
  allUsers: Record<string, User>;
  currentUserId?: string;
  activeTab: RightSidebarTab;
  onClose: () => void;
  onSelectMember: (user: User) => void;
  jiraBaseUrl: string;
  projectKey?: string;
  jiraIssues: JiraIssueSummary[];
  jiraSprints: JiraSprintSummary[];
  attachments: ImAttachment[];
  pinnedMessages: Message[];
  onRefreshJiraIssues: () => void;
  onUpdateNotice: (notice: string) => Promise<void>;
  onUploadFile: (file: File) => Promise<void>;
  onTogglePinMessage: (messageId: string, nextPinned: boolean) => Promise<void>;
  onToggleChatPreference: (patch: {
    isPinned?: boolean;
    isMuted?: boolean;
    name?: string;
  }) => Promise<void>;
  onAddMembers: (userIds: string[]) => Promise<void>;
  onRemoveMember?: (userId: string) => Promise<void>;
  onLeaveGroup?: () => Promise<void>;
  onInsertChatText?: (text: string) => void;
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
  activeFilePreview?: PreviewFileTarget | null;
  isPreviewExpandedModal?: boolean;
  onSelectPreviewFile?: (target: PreviewFileTarget | null) => void;
  onTogglePreviewExpand?: () => void;
  onOpenImageLightbox?: (image: LightboxImageTarget) => void;
  onScrollToMessage?: (messageId: string) => void;
}

export const UnifiedRightSidebar: React.FC<UnifiedRightSidebarProps> = ({
  chat,
  members,
  allUsers,
  currentUserId,
  activeTab,
  onClose,
  onSelectMember,
  jiraBaseUrl,
  projectKey = 'HXIM',
  jiraIssues,
  jiraSprints,
  attachments,
  pinnedMessages,
  onRefreshJiraIssues,
  onUpdateNotice,
  onUploadFile,
  onTogglePinMessage,
  onToggleChatPreference,
  onAddMembers,
  onRemoveMember,
  onLeaveGroup,
  onInsertChatText,
  ticketSessionsByIssueKey = {},
  onOpenTicketSession,
  onUpdateSessionStatus,
  onTransitionIssue,
  activeFilePreview,
  isPreviewExpandedModal = false,
  onSelectPreviewFile,
  onTogglePreviewExpand,
  onOpenImageLightbox,
  onScrollToMessage,
}) => {
  const [fileSearch, setFileSearch] = useState('');
  const [memberSearch, setMemberSearch] = useState('');
  const [editingNotice, setEditingNotice] = useState(false);
  const [noticeDraft, setNoticeDraft] = useState(chat.notice || '');
  const [editingGroupName, setEditingGroupName] = useState(false);
  const [groupNameDraft, setGroupNameDraft] = useState(chat.name);
  const [confirmLeaveGroup, setConfirmLeaveGroup] = useState(false);
  const [showAddMember, setShowAddMember] = useState(false);

  useEffect(() => {
    setEditingGroupName(false);
    setGroupNameDraft(chat.name);
    setConfirmLeaveGroup(false);
    setEditingNotice(false);
    setNoticeDraft(chat.notice || '');
  }, [chat.id, chat.name, chat.notice]);
  const [hasBoundGitRepo, setHasBoundGitRepo] = useState(false);
  const [commitAttachment, setCommitAttachment] = useState<ImAttachment | null>(null);
  const [bindModalSignal, setBindModalSignal] = useState(0);
  const [selectedSprintFilter, setSelectedSprintFilter] = useState<string>('ALL');
  const [sprintDropdownOpen, setSprintDropdownOpen] = useState(false);
  const [openIssueSprintKey, setOpenIssueSprintKey] = useState<string | null>(null);
  const [updatingIssueSprintKey, setUpdatingIssueSprintKey] = useState<string | null>(null);
  const [fileFilterMode, setFileFilterMode] = useState<'all' | 'files' | 'git' | 'commits'>('all');
  const [fileMenuState, setFileMenuState] = useState<{
    x: number;
    y: number;
    attachment: ImAttachment;
  } | null>(null);
  const [repoStats, setRepoStats] = useState<{
    hasRepo: boolean;
    fileCount: number;
    commitCount: number;
    branch: string;
    repoName: string;
  }>({
    hasRepo: false,
    fileCount: 0,
    commitCount: 0,
    branch: 'main',
    repoName: '',
  });

  const filteredFiles = useMemo(() => {
    if (!fileSearch.trim()) return attachments;
    const kw = fileSearch.toLowerCase();
    return attachments.filter((f) => f.filename.toLowerCase().includes(kw));
  }, [attachments, fileSearch]);

  const filteredMembers = useMemo(() => {
    if (!memberSearch.trim()) return members;
    const kw = memberSearch.toLowerCase();
    return members.filter(
      (m) =>
        m.name.toLowerCase().includes(kw) ||
        m.department.toLowerCase().includes(kw) ||
        m.role.toLowerCase().includes(kw)
    );
  }, [members, memberSearch]);

  const nonMembers = useMemo(() => {
    const memberSet = new Set(chat.memberIds);
    return Object.values(allUsers).filter((u) => !memberSet.has(u.id));
  }, [allUsers, chat.memberIds]);

  const activeSprint = useMemo(
    () => jiraSprints.find((s) => s.status === 'ACTIVE') ?? null,
    [jiraSprints]
  );

  const backlogIssueCount = useMemo(
    () => jiraIssues.filter((i) => !i.sprintId).length,
    [jiraIssues]
  );

  const sprintCounts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const issue of jiraIssues) {
      if (issue.sprintId) {
        map[issue.sprintId] = (map[issue.sprintId] || 0) + 1;
      }
    }
    return map;
  }, [jiraIssues]);

  const filteredJiraIssues = useMemo(() => {
    if (selectedSprintFilter === 'ALL') return jiraIssues;
    if (selectedSprintFilter === 'BACKLOG') {
      return jiraIssues.filter((i) => !i.sprintId);
    }
    return jiraIssues.filter((i) => i.sprintId === selectedSprintFilter);
  }, [jiraIssues, selectedSprintFilter]);

  const selectedSprintLabel = useMemo(() => {
    if (selectedSprintFilter === 'ALL') return '全部迭代';
    if (selectedSprintFilter === 'BACKLOG') return '待办列表 (Backlog)';
    return (
      jiraSprints.find((s) => s.id === selectedSprintFilter)?.name ?? '全部迭代'
    );
  }, [selectedSprintFilter, jiraSprints]);

  const selectedSprintObj = useMemo(
    () => jiraSprints.find((s) => s.id === selectedSprintFilter) ?? null,
    [selectedSprintFilter, jiraSprints]
  );

  useEffect(() => {
    if (!sprintDropdownOpen && !openIssueSprintKey) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSprintDropdownOpen(false);
        setOpenIssueSprintKey(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [sprintDropdownOpen, openIssueSprintKey]);

  const handleAssignIssueSprint = async (
    issueKey: string,
    sprintId: string | null
  ) => {
    setUpdatingIssueSprintKey(issueKey);
    setOpenIssueSprintKey(null);
    const res = await updateIssueSprint({
      baseUrl: jiraBaseUrl,
      issueKey,
      sprintId,
    });
    setUpdatingIssueSprintKey(null);
    if (res.ok) {
      onRefreshJiraIssues();
    }
  };

  const panelHeaderMap: Record<
    RightSidebarTab,
    { title: string; count?: number; icon: React.ReactNode }
  > = {
    files: {
      title: '群文件与仓库',
      count: attachments.length + repoStats.fileCount,
      icon: <FolderOpen className="h-4 w-4 text-[#3370ff] shrink-0" />,
    },
    pin: {
      title: '置顶与群公告',
      count: pinnedMessages.length,
      icon: <Pin className="h-4 w-4 text-[#3370ff] shrink-0" />,
    },
    bitable: {
      title:
        chat.category === 'temporary_ticket' && chat.issueKey
          ? `绑定任务 ${chat.issueKey}`
          : '关联 Multica 任务',
      count: jiraIssues.length,
      icon: <Kanban className="h-4 w-4 text-[#3370ff] shrink-0" />,
    },
    members: {
      title:
        chat.category === 'temporary_ticket'
          ? '工单会话信息'
          : chat.type === 'group'
          ? '群设置与成员'
          : '会话设置',
      count: members.length,
      icon: <Users className="h-4 w-4 text-[#3370ff] shrink-0" />,
    },
  };
  const headerMeta = panelHeaderMap[activeTab];
  const isInlineSplitPreview = Boolean(
    activeTab === 'files' && activeFilePreview && !isPreviewExpandedModal
  );

  const handleOpenAttachmentItem = (att: ImAttachment) => {
    const base = normalizeJiraBaseUrl(jiraBaseUrl);
    if (isImageFile(att.filename, att.mimeType) && onOpenImageLightbox) {
      onOpenImageLightbox({
        filename: att.filename,
        inlineUrl: `${base}${att.url}?inline=1`,
        downloadUrl: `${base}${att.url}?download=1`,
        sizeBytes: att.sizeBytes,
        messageId: att.messageId,
      });
      return;
    }
    onSelectPreviewFile?.({
      kind: 'attachment',
      attachment: att,
      sourceMessageId: att.messageId,
    });
  };

  const handleCommitFromPreview = (att: ImAttachment) => {
    onSelectPreviewFile?.(null);
    if (!hasBoundGitRepo) {
      setBindModalSignal((n) => n + 1);
    } else {
      setCommitAttachment(att);
    }
  };

  return (
    <aside
      className={`shrink-0 border-l border-black/[0.08] bg-white flex flex-col h-full select-none transition-[width] duration-200 max-lg:absolute max-lg:right-0 max-lg:top-0 max-lg:bottom-0 max-lg:z-30 max-lg:shadow-xl ${
        isInlineSplitPreview
          ? 'w-[480px] xl:w-[540px] max-sm:w-full'
          : 'w-[300px]'
      }`}
    >
      {/* 52px Single-Title Drawer Header (hidden cleanly while inline split file preview renders its own header) */}
      {!isInlineSplitPreview && (
        <div className="h-13 shrink-0 px-3.5 border-b border-black/[0.08] flex items-center justify-between gap-2 bg-white">
          <div className="flex items-center gap-2 min-w-0">
            {headerMeta.icon}
            <h3 className="text-[13.5px] font-semibold text-[#1f2329] truncate">
              {headerMeta.title}
            </h3>
            {headerMeta.count !== undefined && (
              <span className="text-[12px] font-normal text-[#8f959e] shrink-0 tabular-nums">
                ({headerMeta.count})
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={onClose}
            title="关闭侧边栏"
            className="p-1 rounded-[6px] text-[#8f959e] hover:bg-black/[0.05] hover:text-[#1f2329] cursor-pointer transition"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* TAB 1: Unified Dual-Zone Files & Git Repository Explorer + Inline Split Preview */}
      {activeTab === 'files' && (
        <>
          {isInlineSplitPreview && activeFilePreview && (
            <FilePreviewPane
              target={activeFilePreview}
              channelId={chat.id}
              jiraBaseUrl={jiraBaseUrl}
              jiraIssues={jiraIssues}
              isExpandedModal={false}
              onToggleExpand={() => onTogglePreviewExpand?.()}
              onBackToList={() => onSelectPreviewFile?.(null)}
              onCloseDrawer={onClose}
              onScrollToMessage={onScrollToMessage}
              onInsertChatText={onInsertChatText}
              onCommitAttachment={handleCommitFromPreview}
              onGitRefCreated={onRefreshJiraIssues}
            />
          )}

          <div
            className={
              isInlineSplitPreview
                ? 'hidden'
                : 'flex-1 flex flex-col min-h-0'
            }
          >
          {/* Clean Search Bar + Outlined Filter Tabs (Feishu Desktop style) */}
          <div className="px-3 pt-2.5 pb-2 border-b border-[#eff0f1] bg-white space-y-2 shrink-0">
            <div className="relative">
              <Search className="h-3.5 w-3.5 text-[#8f959e] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={fileSearch}
                onChange={(e) => setFileSearch(e.target.value)}
                placeholder="搜索本地区或 Git 仓库文件..."
                className="w-full h-8 rounded-[8px] bg-white border border-[#e5e6eb] pl-8 pr-7 text-[12px] text-[#1f2329] placeholder-[#8f959e] focus:border-[#3370ff] focus:outline-none transition-colors"
              />
              {fileSearch && (
                <button
                  type="button"
                  onClick={() => setFileSearch('')}
                  title="清空搜索"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-[#8f959e] hover:text-[#1f2329] cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-0.5 text-[11.5px]">
              {(
                [
                  { id: 'all', label: '全部' },
                  { id: 'files', label: `本地区 (${attachments.length})` },
                  {
                    id: 'git',
                    label: repoStats.hasRepo
                      ? `Git 仓库 (${repoStats.fileCount})`
                      : 'Git 仓库',
                  },
                  {
                    id: 'commits',
                    label:
                      repoStats.hasRepo && repoStats.commitCount > 0
                        ? `提交 (${repoStats.commitCount})`
                        : '提交',
                  },
                ] as const
              ).map((item) => {
                const active = fileFilterMode === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setFileFilterMode(item.id)}
                    className={`shrink-0 px-2 py-1 rounded-[6px] cursor-pointer transition ${
                      active
                        ? 'bg-white border border-[#e5e6eb] text-[#3370ff] font-medium shadow-2xs'
                        : 'border border-transparent text-[#646a73] hover:text-[#1f2329] hover:bg-[#f5f6f7]'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto px-2.5 py-2 space-y-2.5 bg-white">
            {/* Zone 1: Channel Direct Uploads */}
            {(fileFilterMode === 'all' || fileFilterMode === 'files') && (
              <div className="space-y-0.5">
                <div className="flex items-center justify-between rounded-[6px] bg-[#f5f6f7] px-2.5 py-1.5">
                  <span className="inline-flex items-center gap-1.5 min-w-0">
                    <RiHardDrive2Line className="h-3.5 w-3.5 text-[#646a73] shrink-0" />
                    <span className="text-[12px] font-medium text-[#1f2329] truncate">
                      本地区域
                    </span>
                    <span className="text-[11.5px] text-[#8f959e] shrink-0">
                      ({filteredFiles.length})
                    </span>
                  </span>

                  <label
                    title="上传群文件"
                    className="inline-flex items-center gap-0.5 text-[11.5px] font-medium text-[#3370ff] hover:text-[#245bdb] cursor-pointer shrink-0 ml-2"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>上传</span>
                    <input
                      type="file"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) void onUploadFile(file);
                        e.target.value = '';
                      }}
                    />
                  </label>
                </div>

                {filteredFiles.length === 0 ? (
                  <div className="py-4 text-center text-[11.5px] text-[#8f959e]">
                    {fileSearch.trim()
                      ? '无匹配的本地群文件'
                      : '暂无群文件，可点击右上角「+ 上传」发送文件。'}
                  </div>
                ) : (
                  <div className="space-y-0">
                    {filteredFiles.map((att) => {
                      const isActivePreview =
                        activeFilePreview?.kind === 'attachment' &&
                        activeFilePreview.attachment.id === att.id;
                      const base = normalizeJiraBaseUrl(jiraBaseUrl);
                      return (
                        <div
                          key={att.id}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            setFileMenuState({
                              x: e.clientX,
                              y: e.clientY,
                              attachment: att,
                            });
                          }}
                          className={`group flex items-center gap-2 rounded-[5px] px-2 py-[3px] transition-colors ${
                            isActivePreview ? 'bg-[#eef4ff]' : 'hover:bg-[#f5f6f7]'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => handleOpenAttachmentItem(att)}
                            title={att.filename}
                            className="flex items-center gap-1.5 min-w-0 flex-1 text-left cursor-pointer"
                          >
                            <FileTypeIcon fileName={att.filename} size={16} />
                            <span
                              className={`truncate text-[12.5px] leading-[20px] transition-colors ${
                                isActivePreview
                                  ? 'text-[#3370ff] font-medium'
                                  : 'text-[#1f2329] group-hover:text-[#3370ff]'
                              }`}
                            >
                              {att.filename}
                            </span>
                          </button>

                          <div className="flex items-center gap-0.5 shrink-0">
                            <span className="text-[11px] text-[#8f959e] tabular-nums mr-1">
                              {formatFileSize(att.sizeBytes)}
                            </span>
                            <button
                              type="button"
                              title={
                                hasBoundGitRepo
                                  ? '提交入库到 Git 仓库'
                                  : '先关联 Git 仓库'
                              }
                              onClick={() => {
                                if (!hasBoundGitRepo) {
                                  setBindModalSignal((n) => n + 1);
                                } else {
                                  setCommitAttachment(att);
                                }
                              }}
                              className="inline-flex h-5 w-5 items-center justify-center rounded-[4px] text-[#8f959e] hover:bg-black/[0.06] hover:text-[#3370ff] cursor-pointer transition-colors"
                            >
                              <RiFolderUploadLine className="h-3.5 w-3.5" />
                            </button>
                            <a
                              href={`${base}${att.url}?download=1`}
                              download={att.filename}
                              title="下载原文件"
                              className="inline-flex h-5 w-5 items-center justify-center rounded-[4px] text-[#8f959e] hover:bg-black/[0.06] hover:text-[#1f2329] transition-colors"
                            >
                              <RiDownload2Line className="h-3.5 w-3.5" />
                            </a>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Zone 2: Linked Git Repositories (stay mounted for footer stats & modals) */}
            <div className={fileFilterMode === 'files' ? 'hidden' : ''}>
              <GitRepoPanel
                channelId={chat.id}
                jiraBaseUrl={jiraBaseUrl}
                projectKey={projectKey}
                jiraIssues={jiraIssues}
                commitTargetAttachment={commitAttachment}
                openBindModalSignal={bindModalSignal}
                searchKeyword={fileSearch}
                forceViewMode={fileFilterMode === 'commits' ? 'commits' : 'tree'}
                onClearCommitAttachment={() => setCommitAttachment(null)}
                onRepoAvailabilityChange={setHasBoundGitRepo}
                onRepoStatsChange={setRepoStats}
                onPreviewGitFile={(file: GitFilePreviewPayload) =>
                  onSelectPreviewFile?.({
                    kind: 'git',
                    ...file,
                  })
                }
                onGitRefCreated={onRefreshJiraIssues}
              />
            </div>
          </div>

          {/* Bottom Status Bar */}
          <div className="h-8 px-3 border-t border-[#eff0f1] bg-[#fafbfc] flex items-center justify-between text-[11px] text-[#8f959e] shrink-0">
            <span className="tabular-nums">
              共 {attachments.length + repoStats.fileCount} 个文件
            </span>
            {repoStats.hasRepo ? (
              <span className="inline-flex items-center gap-1 font-mono text-[#646a73] truncate max-w-[165px]">
                <GitBranch className="h-3 w-3 text-[#3370ff] shrink-0" />
                <span className="truncate">{repoStats.branch}</span>
                <span className="text-[#8f959e] font-sans">· 已同步</span>
              </span>
            ) : (
              <span>未关联仓库</span>
            )}
          </div>
        </div>

        {/* Optional Centered Large Modal View when user clicks Maximize */}
        {isPreviewExpandedModal && activeFilePreview && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 backdrop-blur-[1px] p-5"
            onClick={() => onTogglePreviewExpand?.()}
          >
            <div
              className="w-full max-w-5xl h-[86vh] rounded-[12px] border border-[#dee0e3] bg-white shadow-2xl overflow-hidden flex flex-col"
              onClick={(e) => e.stopPropagation()}
            >
              <FilePreviewPane
                target={activeFilePreview}
                channelId={chat.id}
                jiraBaseUrl={jiraBaseUrl}
                jiraIssues={jiraIssues}
                isExpandedModal
                onToggleExpand={() => onTogglePreviewExpand?.()}
                onBackToList={() => {
                  onTogglePreviewExpand?.();
                  onSelectPreviewFile?.(null);
                }}
                onCloseDrawer={onClose}
                onScrollToMessage={onScrollToMessage}
                onInsertChatText={onInsertChatText}
                onCommitAttachment={handleCommitFromPreview}
                onGitRefCreated={onRefreshJiraIssues}
              />
            </div>
          </div>
        )}
      </>
      )}

      {/* TAB 2: Pinned Notice & Pinned Messages */}
      {activeTab === 'pin' && (
        <div className="flex-1 overflow-y-auto p-3 space-y-2.5 bg-[#f3f4f6] text-xs">
          <div className="p-3 bg-white border border-black/[0.05] rounded-[10px] shadow-[0_1px_3px_rgba(31,35,41,0.04)] space-y-1.5">
            <div className="flex items-center justify-between text-[#1f2329] font-semibold text-xs">
              <div className="flex items-center gap-1.5">
                <Bell className="h-3.5 w-3.5 text-[#3370ff]" />
                <span>群公告</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setNoticeDraft(chat.notice || '');
                  setEditingNotice((prev) => !prev);
                }}
                className="text-[11px] font-medium text-[#3370ff] hover:underline cursor-pointer"
              >
                {editingNotice ? '取消' : '编辑'}
              </button>
            </div>

            {editingNotice ? (
              <div className="space-y-2 pt-1">
                <textarea
                  value={noticeDraft}
                  onChange={(e) => setNoticeDraft(e.target.value)}
                  rows={3}
                  className="w-full rounded-[6px] border border-[#dee0e3] p-2 text-xs text-[#1f2329] focus:border-[#3370ff] focus:outline-none"
                />
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={async () => {
                      await onUpdateNotice(noticeDraft);
                      setEditingNotice(false);
                    }}
                    className="h-7 rounded-[6px] bg-[#3370ff] px-3 text-xs font-medium text-white hover:bg-[#245bdb] cursor-pointer"
                  >
                    保存
                  </button>
                </div>
              </div>
            ) : (
              <p className="text-[#4e5969] leading-relaxed text-[12px]">
                {chat.notice || '暂无群公告'}
              </p>
            )}
          </div>

          <div className="text-[11.5px] font-medium text-[#646a73] px-0.5">
            置顶消息 ({pinnedMessages.length})
          </div>

          {pinnedMessages.length === 0 ? (
            <div className="p-5 bg-white border border-black/[0.05] rounded-[10px] shadow-[0_1px_3px_rgba(31,35,41,0.04)] text-center text-[11.5px] text-[#8f959e]">
              暂无置顶消息，悬停任意消息即可点击置顶。
            </div>
          ) : (
            pinnedMessages.map((pm) => {
              const pSender = allUsers[pm.senderId];
              return (
                <div
                  key={pm.id}
                  onClick={() => onScrollToMessage?.(pm.id)}
                  className="p-3 bg-white border border-black/[0.05] hover:border-[#3370ff]/40 rounded-[10px] shadow-[0_1px_3px_rgba(31,35,41,0.04)] space-y-1.5 cursor-pointer transition"
                  title="点击定位到原消息"
                >
                  <div className="flex items-center justify-between text-[11.5px]">
                    <div className="flex items-center gap-1.5 font-medium text-[#1f2329]">
                      <Pin className="h-3 w-3 text-[#3370ff]" />
                      <span>{pSender?.name || '成员'}</span>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void onTogglePinMessage(pm.id, false);
                      }}
                      className="text-[11px] text-[#8f959e] hover:text-[#d83931] cursor-pointer"
                    >
                      取消置顶
                    </button>
                  </div>
                  <p className="text-[#4e5969] leading-relaxed text-[12px] whitespace-pre-wrap">
                    {pm.content}
                  </p>
                  <div className="flex items-center justify-between text-[10.5px] text-[#8f959e]">
                    <span>{pm.timestamp}</span>
                    {onScrollToMessage && (
                      <span className="text-[#3370ff]">定位消息</span>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* TAB 3: Real Jira CORE Issues with Sprint Switcher */}
      {activeTab === 'bitable' && (
        <div className="relative flex-1 flex flex-col min-h-0">
          {(sprintDropdownOpen || openIssueSprintKey) && (
            <div
              className="fixed inset-0 z-20"
              onClick={() => {
                setSprintDropdownOpen(false);
                setOpenIssueSprintKey(null);
              }}
            />
          )}

          {/* Sprint / Iteration Filter Header */}
          <div className="px-3 py-2.5 border-b border-[#eff0f1] bg-white flex items-center justify-between gap-2 shrink-0">
            <div className="relative min-w-0 flex-1">
              <button
                type="button"
                aria-label="切换迭代"
                onClick={() => {
                  setOpenIssueSprintKey(null);
                  setSprintDropdownOpen((prev) => !prev);
                }}
                className="inline-flex items-center gap-1.5 max-w-full h-7 rounded-[6px] border border-[#e5e6eb] bg-[#f8f9fa] hover:border-[#3370ff] px-2 text-[12px] font-medium text-[#1f2329] cursor-pointer transition"
              >
                <Layers className="h-3.5 w-3.5 text-[#3370ff] shrink-0" />
                {selectedSprintObj?.status === 'ACTIVE' && (
                  <span className="h-1.5 w-1.5 rounded-full bg-[#00b42a] shrink-0" />
                )}
                <span className="truncate">{selectedSprintLabel}</span>
                <span className="text-[11px] font-normal text-[#8f959e] shrink-0">
                  ({filteredJiraIssues.length})
                </span>
                <ChevronDown className="h-3 w-3 text-[#8f959e] shrink-0" />
              </button>

              {sprintDropdownOpen && (
                <div className="absolute left-0 top-full mt-1 z-30 min-w-[235px] max-w-[272px] rounded-[8px] border border-[#e5e6eb] bg-white py-1 shadow-lg">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedSprintFilter('ALL');
                      setSprintDropdownOpen(false);
                    }}
                    className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 text-left text-[12px] cursor-pointer transition ${
                      selectedSprintFilter === 'ALL'
                        ? 'bg-[#eef4ff] text-[#3370ff] font-medium'
                        : 'text-[#1f2329] hover:bg-[#f5f6f7]'
                    }`}
                  >
                    <span className="truncate">全部迭代</span>
                    <span className="flex items-center gap-1.5 shrink-0 text-[11px] text-[#8f959e]">
                      <span>{jiraIssues.length}</span>
                      {selectedSprintFilter === 'ALL' && (
                        <Check className="h-3 w-3 text-[#3370ff]" />
                      )}
                    </span>
                  </button>

                  {jiraSprints.length > 0 && (
                    <div className="my-1 border-t border-[#eff0f1]" />
                  )}

                  {jiraSprints.map((sp) => {
                    const active = selectedSprintFilter === sp.id;
                    const count = sprintCounts[sp.id] || 0;
                    const statusBadge =
                      sp.status === 'ACTIVE'
                        ? { text: '进行中', cls: 'bg-[#eafaf0] text-[#008026]' }
                        : sp.status === 'CLOSED'
                        ? { text: '已关闭', cls: 'bg-[#f2f3f5] text-[#8f959e]' }
                        : { text: '未开始', cls: 'bg-[#f2f3f5] text-[#646a73]' };
                    return (
                      <button
                        key={sp.id}
                        type="button"
                        onClick={() => {
                          setSelectedSprintFilter(sp.id);
                          setSprintDropdownOpen(false);
                        }}
                        className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 text-left text-[12px] cursor-pointer transition ${
                          active
                            ? 'bg-[#eef4ff] text-[#3370ff] font-medium'
                            : 'text-[#1f2329] hover:bg-[#f5f6f7]'
                        }`}
                      >
                        <span className="flex items-center gap-1.5 min-w-0">
                          <span className="truncate">{sp.name}</span>
                          <UiBadge tone="custom" className={statusBadge.cls}>
                            {statusBadge.text}
                          </UiBadge>
                        </span>
                        <span className="flex items-center gap-1.5 shrink-0 text-[11px] text-[#8f959e]">
                          <span>{count}</span>
                          {active && <Check className="h-3 w-3 text-[#3370ff]" />}
                        </span>
                      </button>
                    );
                  })}

                  <div className="my-1 border-t border-[#eff0f1]" />
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedSprintFilter('BACKLOG');
                      setSprintDropdownOpen(false);
                    }}
                    className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 text-left text-[12px] cursor-pointer transition ${
                      selectedSprintFilter === 'BACKLOG'
                        ? 'bg-[#eef4ff] text-[#3370ff] font-medium'
                        : 'text-[#1f2329] hover:bg-[#f5f6f7]'
                    }`}
                  >
                    <span className="truncate">待办列表 (Backlog)</span>
                    <span className="flex items-center gap-1.5 shrink-0 text-[11px] text-[#8f959e]">
                      <span>{backlogIssueCount}</span>
                      {selectedSprintFilter === 'BACKLOG' && (
                        <Check className="h-3 w-3 text-[#3370ff]" />
                      )}
                    </span>
                  </button>
                </div>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={onRefreshJiraIssues}
                title="刷新工单列表"
                className="p-1 rounded-[5px] text-[#646a73] hover:bg-black/[0.05] hover:text-[#1f2329] cursor-pointer"
              >
                <RefreshCw className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => openJiraExternalUrl(`${jiraBaseUrl}/monitor`)}
                title="打开 Multica 全局研发监控中心"
                className="inline-flex items-center gap-0.5 text-[11.5px] font-medium text-[#646a73] hover:text-[#3370ff] cursor-pointer"
              >
                <span>监控</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  openJiraExternalUrl(`${jiraBaseUrl}/projects/${projectKey}/board`)
                }
                title="在 Multica 工作台中打开"
                className="inline-flex items-center gap-0.5 text-[11.5px] font-medium text-[#3370ff] hover:underline cursor-pointer"
              >
                <span>看板</span>
                <RiArrowRightUpLine className="h-3.5 w-3.5 shrink-0" />
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-3 space-y-2.5 bg-[#f3f4f6] text-xs">
            {/* Pinned Task Card when inside a task-bound ticket session */}
            {chat.category === 'temporary_ticket' &&
              chat.issueKey &&
              (() => {
                const bound =
                  jiraIssues.find(
                    (i) => i.key.toUpperCase() === chat.issueKey!.toUpperCase()
                  ) ?? null;
                const statusName =
                  bound?.status.name || chat.issueStatusName || '进行中';
                const statusCat =
                  bound?.status.category || chat.issueStatusCategory || 'IN_PROGRESS';
                const isDone = statusCat === 'DONE';
                const boundPriority = getTicketPriorityMeta(
                  bound?.priority || chat.issuePriority
                );
                return (
                  <div className="p-3 bg-white border border-[#3370ff]/25 rounded-[10px] shadow-[0_2px_8px_rgba(51,112,255,0.06)] space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="inline-flex items-center gap-1.5 min-w-0">
                        <span
                          title={`${chat.issueKey} · ${boundPriority.label}优先级 (${boundPriority.normalized})`}
                          className={`inline-flex items-center gap-1.5 text-[12px] font-semibold leading-none tabular-nums ${boundPriority.textClass}`}
                        >
                          <span
                            className={`h-1.5 w-1.5 rounded-full shrink-0 ${boundPriority.dotClass}`}
                          />
                          <span>{chat.issueKey}</span>
                        </span>
                        <span className="text-[11px] text-[#8f959e] truncate">
                          · 当前绑定任务
                        </span>
                      </div>
                      <span
                        className={`text-[10.5px] px-1.5 py-0.5 rounded-[5px] font-medium ${
                          isDone
                            ? 'bg-[#eafaf0] text-[#008026]'
                            : statusCat === 'IN_PROGRESS'
                            ? 'bg-[#e8f1ff] text-[#3370ff]'
                            : 'bg-[#f2f3f5] text-[#646a73]'
                        }`}
                      >
                        {statusName}
                      </span>
                    </div>
                    <div className="font-medium text-[12.5px] leading-snug text-[#1f2329]">
                      {bound?.title || chat.issueTitle || chat.name}
                    </div>
                    {onTransitionIssue && (
                      <div className="flex flex-wrap items-center gap-1 pt-1">
                        {[
                          { key: 'TODO', label: 'To Do' },
                          { key: 'IN_PROGRESS', label: 'In Progress' },
                          { key: 'IN_REVIEW', label: 'In Review' },
                          { key: 'DONE', label: 'Done' },
                        ].map((st) => {
                          const isCur =
                            bound?.status.key?.toUpperCase() === st.key;
                          return (
                            <button
                              key={st.key}
                              type="button"
                              disabled={isCur}
                              onClick={() =>
                                void onTransitionIssue(chat.issueKey!, st.key)
                              }
                              className={`rounded-[5px] px-2 py-0.5 text-[10.5px] font-medium transition cursor-pointer ${
                                isCur
                                  ? 'bg-[#3370ff] text-white cursor-default'
                                  : 'bg-[#f4f5f7] text-[#4e5969] hover:bg-[#e8f1ff] hover:text-[#3370ff]'
                              }`}
                            >
                              {st.label}
                            </button>
                          );
                        })}
                      </div>
                    )}
                    <div className="flex items-center justify-between pt-1.5 border-t border-[#eff0f1] text-[11px]">
                      <button
                        type="button"
                        onClick={() =>
                          openJiraExternalUrl(
                            `${jiraBaseUrl}/browse/${chat.issueKey}`
                          )
                        }
                        className="inline-flex items-center gap-1 text-[#3370ff] hover:underline cursor-pointer"
                      >
                        <span>在工作台打开</span>
                        <RiArrowRightUpLine className="h-3.5 w-3.5 shrink-0" />
                      </button>
                      {onUpdateSessionStatus && (
                        <button
                          type="button"
                          onClick={() =>
                            void onUpdateSessionStatus(
                              chat.id,
                              chat.sessionStatus === 'resolved'
                                ? 'in_progress'
                                : 'resolved'
                            )
                          }
                          className="text-[#646a73] hover:text-[#1f2329] cursor-pointer"
                        >
                          {chat.sessionStatus === 'resolved'
                            ? '重新激活会话'
                            : '完结会话'}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })()}

            {filteredJiraIssues.length === 0 ? (
              <div className="p-6 bg-white border border-black/[0.05] rounded-[10px] shadow-[0_1px_3px_rgba(31,35,41,0.04)] text-center text-[11.5px] text-[#8f959e] space-y-2">
                <div>当前迭代暂无关联工单</div>
                {selectedSprintFilter !== 'ALL' && (
                  <button
                    type="button"
                    onClick={() => setSelectedSprintFilter('ALL')}
                    className="text-[#3370ff] hover:underline cursor-pointer"
                  >
                    查看全部迭代
                  </button>
                )}
              </div>
            ) : (
              filteredJiraIssues.slice(0, 30).map((issue, idx) => {
                const issuePriorityMeta = getTicketPriorityMeta(issue.priority);
                return (
                <div
                  key={issue.id}
                  onClick={() =>
                    openJiraExternalUrl(`${jiraBaseUrl}/browse/${issue.key}`)
                  }
                  className={`relative p-3 bg-white border border-black/[0.05] hover:border-[#3370ff]/35 rounded-[10px] shadow-[0_1px_3px_rgba(31,35,41,0.04)] hover:shadow-[0_4px_12px_rgba(31,35,41,0.07)] space-y-2 cursor-pointer transition-all ${
                    openIssueSprintKey === issue.key ? 'z-30' : ''
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      title={`${issue.key} · ${issuePriorityMeta.label}优先级 (${issuePriorityMeta.normalized})`}
                      className={`inline-flex items-center gap-1.5 text-[12px] font-semibold leading-none tabular-nums ${issuePriorityMeta.textClass}`}
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full shrink-0 ${issuePriorityMeta.dotClass}`}
                      />
                      <span>{issue.key}</span>
                    </span>
                    <span
                      className={`text-[10.5px] px-1.5 py-0.5 rounded-[5px] font-medium ${
                        issue.status.category === 'DONE'
                          ? 'bg-[#eafaf0] text-[#008026]'
                          : issue.status.category === 'IN_PROGRESS'
                          ? 'bg-[#e8f1ff] text-[#3370ff]'
                          : 'bg-[#f2f3f5] text-[#646a73]'
                      }`}
                    >
                      {issue.status.name}
                    </span>
                  </div>
                  <div className="font-medium text-[12.5px] leading-snug text-[#1f2329] line-clamp-2">
                    {issue.title}
                  </div>
                  <div className="flex items-center justify-between gap-2 text-[11px] text-[#8f959e] pt-1">
                    <span className="truncate text-[10.5px] text-[#8f959e]">
                      {issue.type} · {issue.priority}
                    </span>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <div
                        className="relative"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          aria-label={`调整 ${issue.key} 所属迭代`}
                          title="调整所属迭代"
                          disabled={updatingIssueSprintKey === issue.key}
                          onClick={() => {
                            setSprintDropdownOpen(false);
                            setOpenIssueSprintKey((prev) =>
                              prev === issue.key ? null : issue.key
                            );
                          }}
                          className="inline-flex items-center gap-0.5 rounded-[5px] bg-[#f4f5f7] hover:bg-[#e8f1ff] hover:text-[#3370ff] px-1.5 py-0.5 text-[10.5px] font-medium text-[#4e5969] cursor-pointer transition"
                        >
                          <span className="max-w-[78px] truncate">
                            {updatingIssueSprintKey === issue.key
                              ? '同步中...'
                              : issue.sprint?.name
                              ? issue.sprint.name
                                ? stripProjectPrefix(issue.sprint.name)
                                : 'Backlog'
                              : 'Backlog'}
                          </span>
                          <ChevronDown className="h-2.5 w-2.5 shrink-0" />
                        </button>

                        {openIssueSprintKey === issue.key && (
                          <div
                            className={`absolute right-0 z-30 min-w-[175px] rounded-[8px] border border-black/[0.08] bg-white py-1 shadow-lg ${
                              idx < 2 ? 'top-full mt-1' : 'bottom-full mb-1'
                            }`}
                          >
                            <div className="px-2.5 py-1 text-[10px] font-medium text-[#8f959e] border-b border-[#eff0f1]">
                              调整所属迭代
                            </div>
                            {jiraSprints.map((sp) => {
                              const isCurrent = issue.sprintId === sp.id;
                              return (
                                <button
                                  key={sp.id}
                                  type="button"
                                  onClick={() =>
                                    void handleAssignIssueSprint(
                                      issue.key,
                                      sp.id
                                    )
                                  }
                                  className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 text-left text-[11px] cursor-pointer transition ${
                                    isCurrent
                                      ? 'bg-[#eef4ff] text-[#3370ff] font-medium'
                                      : 'text-[#1f2329] hover:bg-[#f5f6f7]'
                                  }`}
                                >
                                  <span className="truncate">{sp.name}</span>
                                  {isCurrent && (
                                    <Check className="h-3 w-3 text-[#3370ff] shrink-0" />
                                  )}
                                </button>
                              );
                            })}
                            <button
                              type="button"
                              onClick={() =>
                                void handleAssignIssueSprint(issue.key, null)
                              }
                              className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 text-left text-[11px] cursor-pointer transition ${
                                !issue.sprintId
                                  ? 'bg-[#eef4ff] text-[#3370ff] font-medium'
                                  : 'text-[#646a73] hover:bg-[#f5f6f7]'
                              }`}
                            >
                              <span>移入待办列表 (Backlog)</span>
                              {!issue.sprintId && (
                                <Check className="h-3 w-3 text-[#3370ff] shrink-0" />
                              )}
                            </button>
                          </div>
                        )}
                      </div>

                      <span className="inline-flex items-center gap-1 text-[11px] text-[#646a73] truncate max-w-[68px]">
                        <span className="h-4 w-4 rounded-full bg-[#eef4ff] text-[#3370ff] text-[9px] font-semibold inline-flex items-center justify-center shrink-0">
                          {(issue.assignee?.name ?? '待').slice(0, 1)}
                        </span>
                        <span className="truncate">
                          {issue.assignee?.name ?? '未指派'}
                        </span>
                      </span>
                    </div>
                  </div>

                  {onOpenTicketSession && (
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="flex items-center justify-between gap-2 pt-1.5 border-t border-[#eff0f1]"
                    >
                      {(() => {
                        const existingSession =
                          ticketSessionsByIssueKey[issue.key.toUpperCase()];
                        const isCurrentSession =
                          chat.category === 'temporary_ticket' &&
                          chat.issueKey?.toUpperCase() ===
                            issue.key.toUpperCase();
                        if (isCurrentSession) {
                          return (
                            <span className="inline-flex items-center gap-1 text-[10.5px] font-medium text-[#00875a]">
                              <span className="h-1.5 w-1.5 rounded-full bg-[#00a870]" />
                              <span>当前所在工单会话</span>
                            </span>
                          );
                        }
                        if (existingSession) {
                          return (
                            <>
                              <span className="text-[10.5px] text-[#646a73] truncate">
                                {existingSession.sessionStatus === 'resolved'
                                  ? '工单会话已完结'
                                  : '已有工单会话'}
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  onOpenTicketSession(issue.key, {
                                    reopenIfResolved: false,
                                  })
                                }
                                className="inline-flex items-center gap-1 rounded-[5px] bg-[#eef4ff] hover:bg-[#dfeaff] px-2 py-0.5 text-[11px] font-medium text-[#3370ff] cursor-pointer transition shrink-0"
                              >
                                <MessageSquare className="h-3 w-3" />
                                <span>进入会话</span>
                              </button>
                            </>
                          );
                        }
                        return (
                          <>
                            <span className="text-[10.5px] text-[#8f959e]">
                              尚未发起任务会话
                            </span>
                            <button
                              type="button"
                              onClick={() => onOpenTicketSession(issue.key)}
                              className="inline-flex items-center gap-1 rounded-[5px] bg-[#f4f5f7] hover:bg-[#e8f1ff] hover:text-[#3370ff] px-2 py-0.5 text-[11px] font-medium text-[#4e5969] cursor-pointer transition shrink-0"
                            >
                              <MessageSquare className="h-3 w-3" />
                              <span>发起工单会话</span>
                            </button>
                          </>
                        );
                      })()}
                    </div>
                  )}
                </div>
                );
              })
            )}
          </div>

          <div className="h-8 px-3 border-t border-[#eff0f1] bg-[#fafbfc] flex items-center justify-between text-[11px] text-[#8f959e] shrink-0">
            <span className="tabular-nums">
              显示 {filteredJiraIssues.length} / {jiraIssues.length} 个工单
            </span>
            {activeSprint ? (
              <span className="truncate max-w-[155px] text-[#646a73]">
                当前进行中：{stripProjectPrefix(activeSprint.name)}
              </span>
            ) : (
              <span>Multica · {projectKey}</span>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: Group Members & Settings */}
      {activeTab === 'members' && (
        <div className="flex-1 overflow-y-auto p-3.5 space-y-3.5 bg-white text-xs">
          <div className="flex items-center gap-2.5 pb-3 border-b border-[#eff0f1]">
            <ChatAvatarBadge chat={chat} size="md" />
            <div className="min-w-0 flex-1">
              {editingGroupName ? (
                <div className="flex items-center gap-1">
                  <input
                    type="text"
                    value={groupNameDraft}
                    onChange={(e) => setGroupNameDraft(e.target.value)}
                    onKeyDown={async (e) => {
                      if (e.key === 'Enter') {
                        const nextName = groupNameDraft.trim();
                        if (nextName && nextName !== chat.name) {
                          await onToggleChatPreference({ name: nextName });
                        }
                        setEditingGroupName(false);
                      } else if (e.key === 'Escape') {
                        setGroupNameDraft(chat.name);
                        setEditingGroupName(false);
                      }
                    }}
                    autoFocus
                    className="h-6 flex-1 min-w-0 rounded-[4px] border border-[#3370ff] px-1.5 text-[12.5px] font-medium text-[#1f2329] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      const nextName = groupNameDraft.trim();
                      if (nextName && nextName !== chat.name) {
                        await onToggleChatPreference({ name: nextName });
                      }
                      setEditingGroupName(false);
                    }}
                    className="h-6 px-1.5 rounded-[4px] bg-[#3370ff] text-white text-[11px] cursor-pointer"
                  >
                    保存
                  </button>
                </div>
              ) : (
                <div className="flex items-center gap-1.5">
                  <h4 className="font-semibold text-[13px] text-[#1f2329] truncate">
                    {chat.name}
                  </h4>
                  {chat.type === 'group' && (
                    <button
                      type="button"
                      onClick={() => {
                        setGroupNameDraft(chat.name);
                        setEditingGroupName(true);
                      }}
                      title="重命名群聊"
                      className="p-0.5 rounded text-[#8f959e] hover:text-[#3370ff] hover:bg-black/[0.04] cursor-pointer shrink-0"
                    >
                      <Pencil className="h-3 w-3" />
                    </button>
                  )}
                </div>
              )}
              <span className="text-[11px] text-[#8f959e]">
                {chat.category === 'temporary_ticket' && chat.issueKey
                  ? `工单会话 · 绑定 ${chat.issueKey} · ${filteredMembers.length} 位成员`
                  : `${filteredMembers.length} 位成员`}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <div className="relative flex-1">
              <Search className="h-3.5 w-3.5 text-[#8f959e] absolute left-2.5 top-2" />
              <input
                type="text"
                value={memberSearch}
                onChange={(e) => setMemberSearch(e.target.value)}
                placeholder="搜索成员"
                className="w-full h-[30px] rounded-[6px] bg-[#f5f6f7] pl-8 pr-2 text-xs text-[#1f2329] placeholder-[#8f959e] focus:bg-white focus:outline-none focus:ring-1 focus:ring-[#3370ff]"
              />
            </div>
            {chat.type === 'group' && nonMembers.length > 0 && (
              <button
                type="button"
                onClick={() => setShowAddMember((prev) => !prev)}
                className="inline-flex h-[30px] items-center gap-1 rounded-[6px] border border-[#dee0e3] bg-white px-2.5 text-xs font-medium text-[#1f2329] hover:border-[#3370ff] hover:text-[#3370ff] cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>加人</span>
              </button>
            )}
          </div>

          {showAddMember && nonMembers.length > 0 && (
            <div className="rounded-[6px] border border-[#dee0e3] bg-[#f8f9fa] p-2 space-y-1">
              <div className="text-[11px] font-medium text-[#646a73] px-1">
                点击添加到当前群聊：
              </div>
              {nonMembers.map((u) => (
                <button
                  key={u.id}
                  type="button"
                  onClick={async () => {
                    await onAddMembers([u.id]);
                    setShowAddMember(false);
                  }}
                  className="w-full flex items-center justify-between rounded-[5px] px-2 py-1 hover:bg-white text-left cursor-pointer"
                >
                  <div className="flex items-center gap-2">
                    <UserAvatarBadge user={u} size="xs" />
                    <span className="text-[12px] text-[#1f2329]">{u.name}</span>
                  </div>
                  <span className="text-[11px] text-[#3370ff]">+ 添加</span>
                </button>
              ))}
            </div>
          )}

          <div className="space-y-0.5">
            {filteredMembers.map((member) => (
              <div
                key={member.id}
                onClick={() => onSelectMember(member)}
                className="group flex items-center justify-between p-1.5 rounded-[6px] hover:bg-black/[0.04] cursor-pointer transition"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <UserAvatarBadge user={member} size="sm" />
                  <div className="min-w-0">
                    <span className="text-[12.5px] text-[#1f2329] font-medium block truncate">
                      {member.name}
                    </span>
                    <span className="text-[10.5px] text-[#8f959e] block truncate">
                      {member.department || member.role}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {member.isBot ? (
                    <UiBadge tone="neutral">助手</UiBadge>
                  ) : (
                    <span className="text-[10.5px] text-[#8f959e]">
                      {member.role}
                    </span>
                  )}
                  {chat.type === 'group' &&
                    onRemoveMember &&
                    member.id !== currentUserId && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void onRemoveMember(member.id);
                        }}
                        title="移出群聊"
                        className="opacity-0 group-hover:opacity-100 rounded-[4px] p-1 text-[#8f959e] hover:bg-[#ffece8] hover:text-[#d83931] cursor-pointer transition"
                      >
                        <UserMinus className="h-3 w-3" />
                      </button>
                    )}
                </div>
              </div>
            ))}
          </div>

          <div className="pt-3 border-t border-[#eff0f1] space-y-2">
            <label className="flex items-center justify-between py-1 cursor-pointer">
              <span className="text-[#1f2329] text-[12.5px]">置顶聊天</span>
              <input
                type="checkbox"
                checked={Boolean(chat.isPinned)}
                onChange={(e) =>
                  void onToggleChatPreference({ isPinned: e.target.checked })
                }
                className="accent-[#3370ff] cursor-pointer"
              />
            </label>

            <label className="flex items-center justify-between py-1 cursor-pointer">
              <span className="flex items-center gap-1.5 text-[#1f2329] text-[12.5px]">
                <BellOff className="h-3.5 w-3.5 text-[#8f959e]" />
                <span>消息免打扰</span>
              </span>
              <input
                type="checkbox"
                checked={Boolean(chat.isMuted)}
                onChange={(e) =>
                  void onToggleChatPreference({ isMuted: e.target.checked })
                }
                className="accent-[#3370ff] cursor-pointer"
              />
            </label>

            {chat.type === 'group' && onLeaveGroup && (
              <div className="pt-2 border-t border-[#eff0f1]">
                {confirmLeaveGroup ? (
                  <div className="flex items-center justify-between gap-2 rounded-[6px] bg-[#fff2f0] border border-[#ffccc7] px-2.5 py-2">
                    <span className="text-[11.5px] text-[#cf1322]">
                      确认退出当前群聊？
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => setConfirmLeaveGroup(false)}
                        className="rounded-[4px] border border-[#dee0e3] bg-white px-2 py-0.5 text-[11px] text-[#646a73] hover:bg-[#f5f6f7] cursor-pointer"
                      >
                        取消
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmLeaveGroup(false);
                          void onLeaveGroup();
                        }}
                        className="rounded-[4px] bg-[#d83931] px-2 py-0.5 text-[11px] font-medium text-white hover:bg-[#b72b24] cursor-pointer"
                      >
                        退出
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmLeaveGroup(true)}
                    className="w-full flex items-center justify-center gap-1.5 rounded-[6px] border border-[#ffccc7] bg-white py-1.5 text-[12px] font-medium text-[#d83931] hover:bg-[#fff2f0] cursor-pointer transition"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    <span>退出群聊</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      )}
      <FileContextMenu
        position={
          fileMenuState ? { x: fileMenuState.x, y: fileMenuState.y } : null
        }
        actions={
          fileMenuState
            ? (() => {
                const att = fileMenuState.attachment;
                const base = normalizeJiraBaseUrl(jiraBaseUrl);
                const list: ContextMenuAction[] = [
                  {
                    id: 'preview',
                    label: isImageFile(att.filename, att.mimeType)
                      ? '查看大图'
                      : '右侧分栏预览',
                    icon: <Eye className="h-3.5 w-3.5" />,
                    onClick: () => handleOpenAttachmentItem(att),
                  },
                  ...(att.messageId && onScrollToMessage
                    ? [
                        {
                          id: 'locate',
                          label: '定位到原消息',
                          icon: <MapPin className="h-3.5 w-3.5" />,
                          onClick: () => onScrollToMessage(att.messageId!),
                        },
                      ]
                    : []),
                  ...(onInsertChatText
                    ? [
                        {
                          id: 'cite',
                          label: '引用到当前对话',
                          icon: <MessageSquarePlus className="h-3.5 w-3.5" />,
                          onClick: () => onInsertChatText(`\`${att.filename}\` `),
                        },
                      ]
                    : []),
                  {
                    id: 'commit',
                    label: '存入 Git 仓库',
                    icon: <GitCommitHorizontal className="h-3.5 w-3.5" />,
                    onClick: () => handleCommitFromPreview(att),
                  },
                  {
                    id: 'download',
                    label: '下载原文件',
                    icon: <Download className="h-3.5 w-3.5" />,
                    dividerBefore: true,
                    onClick: () => {
                      const a = document.createElement('a');
                      a.href = `${base}${att.url}?download=1`;
                      a.download = att.filename;
                      a.click();
                    },
                  },
                ];
                return list;
              })()
            : []
        }
        onClose={() => setFileMenuState(null)}
      />
    </aside>
  );
};
