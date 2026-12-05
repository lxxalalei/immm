import React, { useMemo, useState } from 'react';
import { Chat, User } from '../types/im';
import { JiraIssueSummary } from '../services/jiraBridge';
import { UserAvatarBadge } from './AvatarBadge';
import { UiBadge } from './UiBadge';
import { getTicketPriorityMeta } from '../lib/ticketUtils';
import { Check, Search, Ticket, Users, X } from 'lucide-react';

interface CreateChannelModalProps {
  isOpen: boolean;
  users: Record<string, User>;
  currentUser: User;
  jiraIssues?: JiraIssueSummary[];
  ticketSessionsByIssueKey?: Record<string, Chat>;
  onClose: () => void;
  onCreate: (params: {
    name?: string;
    type: 'group' | 'direct';
    category: 'permanent' | 'temporary_ticket' | 'temporary_consult' | 'direct';
    notice?: string;
    issueId?: string;
    issueKey?: string;
    newTaskTitle?: string;
    newTaskType?: 'STORY' | 'BUG' | 'TASK';
    memberIds: string[];
  }) => Promise<void>;
}

export const CreateChannelModal: React.FC<CreateChannelModalProps> = ({
  isOpen,
  users,
  currentUser,
  jiraIssues = [],
  ticketSessionsByIssueKey = {},
  onClose,
  onCreate,
}) => {
  const [mode, setMode] = useState<'group' | 'ticket' | 'direct'>('group');
  const [name, setName] = useState('');
  const [category, setCategory] = useState<'permanent' | 'temporary_consult'>(
    'permanent'
  );
  const [notice, setNotice] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>(['bot-product']);

  // Task-bound temporary ticket session state
  const [ticketSource, setTicketSource] = useState<'existing' | 'new'>('existing');
  const [issueSearch, setIssueSearch] = useState('');
  const [selectedIssueKey, setSelectedIssueKey] = useState<string>('');
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [newTaskType, setNewTaskType] = useState<'STORY' | 'BUG' | 'TASK'>(
    'TASK'
  );

  const [submitting, setSubmitting] = useState(false);

  const filteredIssues = useMemo(() => {
    const kw = issueSearch.trim().toLowerCase();
    if (!kw) return jiraIssues;
    return jiraIssues.filter(
      (iss) =>
        iss.key.toLowerCase().includes(kw) ||
        iss.title.toLowerCase().includes(kw)
    );
  }, [jiraIssues, issueSearch]);

  if (!isOpen) return null;

  const candidates = Object.values(users).filter((u) => u.id !== currentUser.id);
  const selectedIssue =
    jiraIssues.find((i) => i.key === selectedIssueKey) ?? null;
  const existingBoundSession = selectedIssue
    ? ticketSessionsByIssueKey[selectedIssue.key.toUpperCase()]
    : undefined;

  const toggleMember = (id: string) => {
    if (mode === 'direct') {
      setSelectedIds([id]);
      return;
    }
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const resetForm = () => {
    setName('');
    setNotice('');
    setIssueSearch('');
    setSelectedIssueKey('');
    setNewTaskTitle('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (mode === 'direct') {
      if (selectedIds.length === 0) return;
    } else if (mode === 'group') {
      if (selectedIds.length === 0 || !name.trim()) return;
    } else if (mode === 'ticket') {
      if (ticketSource === 'existing' && !selectedIssue) return;
      if (ticketSource === 'new' && !newTaskTitle.trim()) return;
    }

    setSubmitting(true);
    try {
      if (mode === 'ticket') {
        await onCreate({
          type: 'group',
          category: 'temporary_ticket',
          name:
            name.trim() ||
            (selectedIssue
              ? `${selectedIssue.key} · ${selectedIssue.title.slice(0, 48)}`
              : undefined),
          issueId: ticketSource === 'existing' ? selectedIssue?.id : undefined,
          issueKey: ticketSource === 'existing' ? selectedIssue?.key : undefined,
          newTaskTitle:
            ticketSource === 'new' ? newTaskTitle.trim() : undefined,
          newTaskType: ticketSource === 'new' ? newTaskType : undefined,
          memberIds: selectedIds,
        });
      } else {
        await onCreate({
          name: mode === 'group' ? name.trim() : undefined,
          type: mode === 'direct' ? 'direct' : 'group',
          category: mode === 'direct' ? 'direct' : category,
          notice: mode === 'group' && notice.trim() ? notice.trim() : undefined,
          memberIds: selectedIds,
        });
      }
      resetForm();
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  const submitDisabled =
    submitting ||
    (mode === 'direct' && selectedIds.length === 0) ||
    (mode === 'group' && (selectedIds.length === 0 || !name.trim())) ||
    (mode === 'ticket' &&
      ((ticketSource === 'existing' && !selectedIssue) ||
        (ticketSource === 'new' && !newTaskTitle.trim())));

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4 select-none">
      <div className="w-full max-w-md rounded-[10px] border border-[#dee0e3] bg-white shadow-xl overflow-hidden">
        <div className="flex items-center justify-between border-b border-[#eff0f1] px-4 py-3">
          <div className="flex items-center gap-2">
            {mode === 'ticket' ? (
              <Ticket className="h-4 w-4 text-[#00a870]" />
            ) : (
              <Users className="h-4 w-4 text-[#3370ff]" />
            )}
            <h3 className="text-[14px] font-semibold text-[#1f2329]">
              {mode === 'ticket' ? '发起任务工单会话' : '发起会话'}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-[6px] p-1 text-[#8f959e] hover:bg-black/[0.05] hover:text-[#1f2329] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-4 space-y-3.5 text-xs">
          <div className="grid grid-cols-3 gap-1 rounded-[6px] bg-[#f2f3f5] p-1">
            <button
              type="button"
              onClick={() => {
                setMode('group');
                setSelectedIds(['bot-product']);
              }}
              className={`rounded-[5px] py-1.5 font-medium cursor-pointer transition ${
                mode === 'group'
                  ? 'bg-white text-[#1f2329] shadow-2xs'
                  : 'text-[#646a73]'
              }`}
            >
              创建群聊
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('ticket');
                setSelectedIds(['bot-dev', 'bot-product']);
              }}
              className={`rounded-[5px] py-1.5 font-medium cursor-pointer transition ${
                mode === 'ticket'
                  ? 'bg-white text-[#00875a] shadow-2xs'
                  : 'text-[#646a73]'
              }`}
            >
              工单会话
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('direct');
                setSelectedIds([]);
              }}
              className={`rounded-[5px] py-1.5 font-medium cursor-pointer transition ${
                mode === 'direct'
                  ? 'bg-white text-[#1f2329] shadow-2xs'
                  : 'text-[#646a73]'
              }`}
            >
              发起单聊
            </button>
          </div>

          {mode === 'group' && (
            <>
              <div>
                <label className="mb-1 block font-medium text-[#646a73]">
                  群名称
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="例如：架构与性能优化群"
                  className="w-full h-8 rounded-[6px] border border-[#dee0e3] px-3 text-xs text-[#1f2329] focus:border-[#3370ff] focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="mb-1 block font-medium text-[#646a73]">
                    群类型
                  </label>
                  <select
                    value={category}
                    onChange={(e) =>
                      setCategory(
                        e.target.value as 'permanent' | 'temporary_consult'
                      )
                    }
                    className="w-full h-8 rounded-[6px] border border-[#dee0e3] px-2.5 text-xs text-[#1f2329] focus:border-[#3370ff] focus:outline-none"
                  >
                    <option value="permanent">常驻群</option>
                    <option value="temporary_consult">技术咨询群</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block font-medium text-[#646a73]">
                    群公告（可选）
                  </label>
                  <input
                    type="text"
                    value={notice}
                    onChange={(e) => setNotice(e.target.value)}
                    placeholder="协作说明"
                    className="w-full h-8 rounded-[6px] border border-[#dee0e3] px-2.5 text-xs text-[#1f2329] focus:border-[#3370ff] focus:outline-none"
                  />
                </div>
              </div>
            </>
          )}

          {mode === 'ticket' && (
            <div className="space-y-3 rounded-[8px] border border-[#00a870]/25 bg-[#f7fcfa] p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11.5px] font-semibold text-[#00875a]">
                  绑定 Jira 任务
                </span>
                <div className="flex items-center gap-1 rounded-[5px] bg-white border border-black/[0.08] p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setTicketSource('existing')}
                    className={`rounded-[4px] px-2 py-0.5 cursor-pointer transition ${
                      ticketSource === 'existing'
                        ? 'bg-[#e6f7f1] text-[#00875a] font-medium'
                        : 'text-[#646a73]'
                    }`}
                  >
                    选择已有任务
                  </button>
                  <button
                    type="button"
                    onClick={() => setTicketSource('new')}
                    className={`rounded-[4px] px-2 py-0.5 cursor-pointer transition ${
                      ticketSource === 'new'
                        ? 'bg-[#e6f7f1] text-[#00875a] font-medium'
                        : 'text-[#646a73]'
                    }`}
                  >
                    新建任务
                  </button>
                </div>
              </div>

              {ticketSource === 'existing' ? (
                <div className="space-y-2">
                  <div className="relative">
                    <Search className="h-3.5 w-3.5 text-[#8f959e] absolute left-2.5 top-2" />
                    <input
                      type="text"
                      value={issueSearch}
                      onChange={(e) => setIssueSearch(e.target.value)}
                      placeholder="按任务号 (如 HXIM-24) 或标题搜索..."
                      className="w-full h-8 rounded-[6px] border border-[#dee0e3] bg-white pl-8 pr-2.5 text-xs text-[#1f2329] focus:border-[#00a870] focus:outline-none"
                    />
                  </div>
                  <div className="max-h-36 overflow-y-auto space-y-1 rounded-[6px] border border-[#dee0e3] bg-white p-1">
                    {filteredIssues.length === 0 ? (
                      <div className="py-4 text-center text-[11px] text-[#8f959e]">
                        未找到匹配任务，可切换到「新建任务」
                      </div>
                    ) : (
                      filteredIssues.slice(0, 20).map((iss) => {
                        const checked = selectedIssueKey === iss.key;
                        const bound =
                          ticketSessionsByIssueKey[iss.key.toUpperCase()];
                        const pMeta = getTicketPriorityMeta(iss.priority);
                        return (
                          <button
                            key={iss.id}
                            type="button"
                            onClick={() => {
                              setSelectedIssueKey(iss.key);
                              setName(`${iss.key} · ${iss.title.slice(0, 48)}`);
                            }}
                            className={`w-full flex items-center justify-between gap-2 rounded-[5px] px-2 py-1.5 text-left cursor-pointer transition ${
                              checked
                                ? 'bg-[#e6f7f1] text-[#006644]'
                                : 'hover:bg-black/[0.03] text-[#1f2329]'
                            }`}
                          >
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span
                                title={`${iss.key} · ${pMeta.label}优先级 (${pMeta.normalized})`}
                                className={`inline-flex items-center gap-1 text-[11.5px] font-semibold leading-none tabular-nums shrink-0 ${pMeta.textClass}`}
                              >
                                <span
                                  className={`h-1.5 w-1.5 rounded-full shrink-0 ${pMeta.dotClass}`}
                                />
                                <span>{iss.key}</span>
                              </span>
                              <span className="truncate text-[11.5px]">
                                {iss.title}
                              </span>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              {bound ? (
                                <UiBadge tone="blue">已有会话</UiBadge>
                              ) : (
                                <span className="text-[10px] text-[#8f959e]">
                                  {iss.status.name}
                                </span>
                              )}
                              {checked && (
                                <Check className="h-3.5 w-3.5 text-[#00875a]" />
                              )}
                            </div>
                          </button>
                        );
                      })
                    )}
                  </div>
                  {existingBoundSession && (
                    <div className="text-[11px] text-[#3370ff]">
                      任务 {selectedIssue?.key} 已存在绑定会话「
                      {existingBoundSession.name}」，确认后将直接进入该会话（不会重复创建）。
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="grid grid-cols-[1fr_100px] gap-2">
                    <input
                      type="text"
                      value={newTaskTitle}
                      onChange={(e) => setNewTaskTitle(e.target.value)}
                      placeholder="输入任务标题，自动生成任务号并绑定会话"
                      className="h-8 rounded-[6px] border border-[#dee0e3] bg-white px-2.5 text-xs text-[#1f2329] focus:border-[#00a870] focus:outline-none"
                    />
                    <select
                      value={newTaskType}
                      onChange={(e) =>
                        setNewTaskType(
                          e.target.value as 'STORY' | 'BUG' | 'TASK'
                        )
                      }
                      className="h-8 rounded-[6px] border border-[#dee0e3] bg-white px-2 text-xs text-[#1f2329] focus:border-[#00a870] focus:outline-none"
                    >
                      <option value="TASK">TASK</option>
                      <option value="BUG">BUG</option>
                      <option value="STORY">STORY</option>
                    </select>
                  </div>
                </div>
              )}
            </div>
          )}

          {!(mode === 'ticket' && existingBoundSession) && (
            <div>
              <label className="mb-1.5 block font-medium text-[#646a73]">
                {mode === 'direct'
                  ? '选择联系人或助手'
                  : mode === 'ticket'
                  ? `协同参与者（已选 ${selectedIds.length} 人）`
                  : `选择群成员（已选 ${selectedIds.length} 人）`}
              </label>
              <div className="max-h-44 overflow-y-auto space-y-0.5 rounded-[6px] border border-[#dee0e3] p-1.5">
                {candidates.map((u) => {
                  const checked = selectedIds.includes(u.id);
                  return (
                    <button
                      key={u.id}
                      type="button"
                      onClick={() => toggleMember(u.id)}
                      className={`w-full flex items-center justify-between rounded-[6px] px-2.5 py-1.5 text-left transition cursor-pointer ${
                        checked
                          ? 'bg-[#e8f1ff] text-[#3370ff]'
                          : 'hover:bg-black/[0.04] text-[#1f2329]'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <UserAvatarBadge user={u} size="sm" />
                        <div className="min-w-0">
                          <div className="truncate font-medium">{u.name}</div>
                          <div className="truncate text-[10.5px] text-[#8f959e]">
                            {u.department} · {u.role}
                          </div>
                        </div>
                      </div>
                      <span className="text-[11px] font-medium">
                        {checked ? '已选' : u.isBot ? '助手' : '选择'}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="h-8 rounded-[6px] px-3.5 font-medium text-[#646a73] hover:bg-black/[0.04] cursor-pointer"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={submitDisabled}
              className={`h-8 rounded-[6px] px-4 font-medium text-white disabled:opacity-45 cursor-pointer ${
                mode === 'ticket'
                  ? 'bg-[#00a870] hover:bg-[#008f5f]'
                  : 'bg-[#3370ff] hover:bg-[#245bdb]'
              }`}
            >
              {submitting
                ? '处理中...'
                : mode === 'ticket'
                ? existingBoundSession
                  ? '进入已有工单会话'
                  : '发起工单会话'
                : mode === 'group'
                ? '创建'
                : '发起单聊'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
