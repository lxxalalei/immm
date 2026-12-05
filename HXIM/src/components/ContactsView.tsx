import React, { useMemo, useState } from 'react';
import { User } from '../types/im';
import { openJiraExternalUrl } from '../services/jiraBridge';
import { UserAvatarBadge } from './AvatarBadge';
import { BotRoleBadge, UiBadge } from './UiBadge';
import { RiArrowRightUpLine } from '@remixicon/react';
import { MessageSquare, Search, Sparkles } from 'lucide-react';

interface ContactsViewProps {
  users: Record<string, User>;
  currentUser: User;
  jiraBaseUrl: string;
  onStartDirectChat: (user: User) => void;
}

export const ContactsView: React.FC<ContactsViewProps> = ({
  users,
  currentUser,
  jiraBaseUrl,
  onStartDirectChat,
}) => {
  const [keyword, setKeyword] = useState('');

  const { humans, digitalEmployees } = useMemo(() => {
    const all = Object.values(users).filter((u) => u.id !== currentUser.id);
    const filtered = keyword.trim()
      ? all.filter(
          (u) =>
            u.name.toLowerCase().includes(keyword.toLowerCase()) ||
            u.department.toLowerCase().includes(keyword.toLowerCase()) ||
            u.role.toLowerCase().includes(keyword.toLowerCase())
        )
      : all;
    return {
      humans: filtered.filter((u) => !u.isBot),
      digitalEmployees: filtered.filter((u) => Boolean(u.isBot)),
    };
  }, [users, currentUser.id, keyword]);

  const renderRow = (u: User) => {
    const isAgent = Boolean(u.agentProfile) || u.userType === 'digital_employee';
    const hasModel = Boolean(u.agentProfile?.hasModelConfigured);
    const modelLabel = u.agentProfile?.modelName;

    return (
      <div
        key={u.id}
        className="flex items-center justify-between px-4 py-2.5 border-b border-[#eff0f1] hover:bg-[#f8f9fa] transition"
      >
        <div className="flex items-center gap-3 min-w-0">
          <UserAvatarBadge user={u} size="md" showOnline={!u.isBot} />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[13.5px] font-medium text-[#1f2329] truncate">
                {u.name}
              </span>
              {u.isBot && (
                <>
                  <BotRoleBadge user={u} webhookLabel="Webhook 同步" />
                  {isAgent && (
                    <UiBadge
                      tone={hasModel ? 'green' : 'amber'}
                      className="font-mono"
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          hasModel ? 'bg-[#00b42a]' : 'bg-[#ff7d00]'
                        }`}
                      />
                      <span>
                        {hasModel
                          ? modelLabel || '已接入模型'
                          : '待配置模型'}
                      </span>
                    </UiBadge>
                  )}
                </>
              )}
            </div>
            <div className="text-[12px] text-[#8f959e] truncate">
              {u.department} · {u.role}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {u.isBot && isAgent && (
            <button
              type="button"
              onClick={() =>
                openJiraExternalUrl(`${jiraBaseUrl}/agent-platform?tab=IDENTITIES`)
              }
              className="inline-flex h-7 items-center gap-1 rounded-[6px] border border-[#e5e6eb] bg-white px-2 text-[11px] font-medium text-[#646a73] hover:border-[#7f3bf5] hover:text-[#7f3bf5] cursor-pointer transition"
            >
              <Sparkles className="h-3 w-3" />
              <span>Runtime 绑定</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => onStartDirectChat(u)}
            className="inline-flex h-7 items-center gap-1.5 rounded-[6px] border border-[#dee0e3] bg-white px-2.5 text-xs font-medium text-[#1f2329] hover:border-[#3370ff] hover:text-[#3370ff] cursor-pointer transition"
          >
            <MessageSquare className="h-3.5 w-3.5" />
            <span>发消息</span>
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="flex-1 flex flex-col h-full bg-white select-none">
      {/* 52px Top Bar */}
      <div className="h-13 shrink-0 px-5 border-b border-black/[0.08] flex items-center justify-between app-drag-region">
        <div className="flex items-center gap-3 app-no-drag">
          <h2 className="text-[14px] font-semibold text-[#1f2329]">通讯录</h2>
          <button
            type="button"
            onClick={() =>
              openJiraExternalUrl(`${jiraBaseUrl}/agent-platform`)
            }
            className="inline-flex h-[22px] items-center gap-1 rounded-[5px] bg-[#f4efff] border border-[#e3d4ff] px-2 text-[11px] font-medium text-[#7f3bf5] hover:bg-[#ebe1ff] cursor-pointer transition"
          >
            <span>打开 Agent 控制台</span>
            <RiArrowRightUpLine className="h-3.5 w-3.5 shrink-0" />
          </button>
        </div>
        <div className="relative w-64 app-no-drag">
          <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-[#8f959e]" />
          <input
            type="text"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder="搜索成员、部门或职位"
            className="w-full h-[30px] rounded-[6px] bg-[#eff0f1] focus:bg-white pl-8 pr-3 text-xs text-[#1f2329] placeholder-[#8f959e] focus:outline-none focus:ring-1 focus:ring-[#3370ff]"
          />
        </div>
      </div>

      <div className="flex-1 overflow-y-auto">
        <div className="px-4 py-2 bg-[#f8f9fa] border-b border-[#eff0f1] text-[11.5px] font-medium text-[#646a73]">
          团队成员 ({humans.length})
        </div>
        {humans.map(renderRow)}

        <div className="px-4 py-2 bg-[#f8f9fa] border-b border-[#eff0f1] text-[11.5px] font-medium text-[#646a73]">
          数字员工与智能体 ({digitalEmployees.length})
        </div>
        {digitalEmployees.map(renderRow)}
      </div>
    </div>
  );
};
