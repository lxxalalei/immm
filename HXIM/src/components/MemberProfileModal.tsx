import React, { useEffect, useState } from 'react';
import { User } from '../types/im';
import { openJiraExternalUrl } from '../services/jiraBridge';
import { UserAvatarBadge } from './AvatarBadge';
import { BotRoleBadge } from './UiBadge';
import { RiArrowRightUpLine } from '@remixicon/react';
import {
  Bot,
  Building2,
  Check,
  Copy,
  Mail,
  MessageSquare,
  X,
} from 'lucide-react';

interface MemberProfileModalProps {
  user: User | null;
  jiraBaseUrl?: string;
  onClose: () => void;
  onStartDirectChat?: (user: User) => void;
}

export const MemberProfileModal: React.FC<MemberProfileModalProps> = ({
  user,
  jiraBaseUrl = 'http://localhost:8080',
  onClose,
  onStartDirectChat,
}) => {
  const [copiedEmail, setCopiedEmail] = useState(false);

  useEffect(() => {
    if (!user) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [user, onClose]);

  if (!user) return null;

  const isDigitalEmployee =
    Boolean(user.agentProfile) || user.userType === 'digital_employee';
  const hasModel = Boolean(user.agentProfile?.hasModelConfigured);

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/25 p-4 select-none"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[360px] rounded-[10px] bg-white shadow-xl border border-[#dee0e3] overflow-hidden text-xs"
      >
        <div className="h-14 bg-[#f5f6f7] border-b border-[#eff0f1] px-3.5 flex justify-end pt-2.5">
          <button
            type="button"
            onClick={onClose}
            className="h-6 w-6 rounded-[6px] text-[#8f959e] hover:bg-black/[0.05] hover:text-[#1f2329] flex items-center justify-center transition cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="px-4 pb-4 -mt-6">
          <div className="flex items-end justify-between">
            <div className="rounded-full ring-4 ring-white bg-white">
              <UserAvatarBadge
                user={user}
                size="lg"
                showOnline={!user.isBot}
              />
            </div>

            {onStartDirectChat && (
              <button
                type="button"
                onClick={() => {
                  onStartDirectChat(user);
                  onClose();
                }}
                className="flex h-7 items-center gap-1.5 rounded-[6px] bg-[#3370ff] hover:bg-[#245bdb] px-3 text-xs font-medium text-white transition cursor-pointer"
              >
                <MessageSquare className="h-3.5 w-3.5" />
                <span>发消息</span>
              </button>
            )}
          </div>

          <div className="mt-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <h3 className="text-[15px] font-semibold text-[#1f2329]">
                {user.name}
              </h3>
              <BotRoleBadge user={user} webhookLabel="Webhook 同步" />
            </div>
            <p className="text-xs text-[#646a73] mt-0.5">{user.role}</p>
          </div>

          <div className="mt-3.5 space-y-2 border-t border-[#eff0f1] pt-3 text-[12px]">
            <div className="flex items-center gap-2 text-[#646a73]">
              <Building2 className="h-3.5 w-3.5 text-[#8f959e]" />
              <span>部门：</span>
              <span className="text-[#1f2329] font-medium">{user.department}</span>
            </div>
            {user.email && (
              <div className="flex items-center justify-between gap-2 text-[#646a73]">
                <div className="flex items-center gap-2 min-w-0">
                  <Mail className="h-3.5 w-3.5 text-[#8f959e] shrink-0" />
                  <span>邮箱：</span>
                  <span className="text-[#1f2329] truncate">{user.email}</span>
                </div>
                <button
                  type="button"
                  title="复制邮箱"
                  onClick={() => {
                    void navigator.clipboard?.writeText(user.email!);
                    setCopiedEmail(true);
                    setTimeout(() => setCopiedEmail(false), 1500);
                  }}
                  className="inline-flex items-center gap-1 rounded-[4px] px-1.5 py-0.5 text-[10.5px] text-[#646a73] hover:bg-black/[0.05] hover:text-[#1f2329] cursor-pointer shrink-0"
                >
                  {copiedEmail ? (
                    <>
                      <Check className="h-3 w-3 text-[#00a870]" />
                      <span className="text-[#00875a]">已复制</span>
                    </>
                  ) : (
                    <Copy className="h-3 w-3" />
                  )}
                </button>
              </div>
            )}
            {user.isBot && isDigitalEmployee && (
              <div className="flex items-center justify-between gap-2 rounded-[6px] bg-[#f7f8fa] px-2.5 py-2 mt-1">
                <div className="flex items-center gap-1.5 min-w-0">
                  <Bot className="h-3.5 w-3.5 text-[#7f3bf5] shrink-0" />
                  <span className="truncate font-mono text-[11px] text-[#1f2329]">
                    {hasModel
                      ? user.agentProfile?.modelName || '已接大模型'
                      : '未配置模型密钥'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    openJiraExternalUrl(`${jiraBaseUrl}/agent-platform?tab=IDENTITIES`)
                  }
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-[#7f3bf5] hover:underline shrink-0 cursor-pointer"
                >
                  <span>Agent 控制台</span>
                  <RiArrowRightUpLine className="h-3.5 w-3.5 shrink-0" />
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
