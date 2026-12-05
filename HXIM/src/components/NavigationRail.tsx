import React, { useEffect, useState } from 'react';
import {
  Bot,
  FolderKanban,
  LogOut,
  MessageSquare,
  Settings,
  Users,
  X,
} from 'lucide-react';
import { User } from '../types/im';
import { UserAvatarBadge } from './AvatarBadge';

interface NavigationRailProps {
  currentUser: User;
  activeTab: string;
  totalUnread?: number;
  jiraConnected: boolean;
  jiraBaseUrl: string;
  onUpdateJiraUrl: (url: string) => void;
  onTabChange: (tab: string) => void;
  onLogout?: () => void;
}

export const NavigationRail: React.FC<NavigationRailProps> = ({
  currentUser,
  activeTab,
  totalUnread = 0,
  jiraConnected,
  jiraBaseUrl,
  onUpdateJiraUrl,
  onTabChange,
  onLogout,
}) => {
  const [showProfileMenu, setShowProfileMenu] = useState(false);
  const [showSettingsPopover, setShowSettingsPopover] = useState(false);
  const [urlDraft, setUrlDraft] = useState(jiraBaseUrl);

  useEffect(() => {
    setUrlDraft(jiraBaseUrl);
  }, [jiraBaseUrl]);

  const navItems = [
    {
      key: 'messages',
      label: '消息',
      icon: MessageSquare,
      badge: totalUnread > 0 ? totalUnread : undefined,
    },
    { key: 'contacts', label: '通讯录', icon: Users },
    { key: 'jira', label: '研发台', icon: FolderKanban },
    { key: 'agent', label: 'Agent', icon: Bot },
  ];

  return (
    <nav className="w-14 shrink-0 bg-[#eff0f1] border-r border-black/[0.08] flex flex-col items-center justify-between pb-2.5 select-none relative z-30">
      {/* Top Section: dedicated drag handle above macOS traffic lights, then non-drag buttons */}
      <div className="flex flex-col items-center gap-3 w-full app-no-drag">
        <div className="h-8 w-full shrink-0 app-drag-region" />
        <div className="relative">
          <button
            type="button"
            onClick={() => {
              setShowProfileMenu((prev) => !prev);
              setShowSettingsPopover(false);
            }}
            className="relative cursor-pointer focus:outline-none rounded-full p-0.5 hover:bg-black/[0.05] transition"
            title={`${currentUser.name} (${currentUser.email || currentUser.role})`}
          >
            <UserAvatarBadge user={currentUser} size="sm" showOnline />
          </button>

          {showProfileMenu && (
            <div className="absolute left-12 top-0 z-50 w-56 rounded-[8px] border border-[#dee0e3] bg-white p-3 shadow-lg text-left">
              <div className="flex items-center gap-2.5 pb-2.5 border-b border-black/[0.06]">
                <UserAvatarBadge user={currentUser} size="md" />
                <div className="min-w-0">
                  <div className="truncate text-[13px] font-semibold text-[#1f2329]">
                    {currentUser.name}
                  </div>
                  <div className="truncate text-[11px] text-[#8f959e]">
                    {currentUser.email || currentUser.role}
                  </div>
                </div>
              </div>
              <div className="pt-2 space-y-1 text-xs">
                <div className="px-2 py-1 text-[11px] text-[#646a73]">
                  部门：{currentUser.department}
                </div>
                {onLogout && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowProfileMenu(false);
                      onLogout();
                    }}
                    className="w-full flex items-center gap-2 rounded-[6px] px-2 py-1.5 text-[#d83931] hover:bg-[#ffece8] font-medium cursor-pointer transition"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    <span>切换账号 / 退出登录</span>
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Core Navigation */}
        <div className="flex flex-col items-center gap-1 w-full px-1.5">
          {navItems.map((item) => {
            const isActive = activeTab === item.key;
            const Icon = item.icon;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => onTabChange(item.key)}
                title={item.label}
                className={`relative flex flex-col items-center justify-center w-full py-1.5 rounded-[7px] transition cursor-pointer ${
                  isActive
                    ? 'bg-white text-[#3370ff] shadow-2xs'
                    : 'text-[#646a73] hover:bg-black/[0.05] hover:text-[#1f2329]'
                }`}
              >
                <Icon className="h-[18px] w-[18px] stroke-[1.8]" />
                <span className="text-[10px] font-medium leading-tight mt-0.5">
                  {item.label}
                </span>

                {item.badge !== undefined && item.badge > 0 && (
                  <span className="absolute top-0.5 right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#f54a45] px-1 text-[9.5px] font-semibold text-white ring-2 ring-[#eff0f1]">
                    {item.badge > 99 ? '99+' : item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Bottom Server Status & Settings */}
      <div className="relative flex flex-col items-center gap-1.5 app-no-drag pb-1">
        <div
          title={jiraConnected ? '实时同步在线' : '连接中断'}
          className="flex items-center gap-1 text-[10px] text-[#8f959e]"
        >
          <span
            className={`h-2 w-2 rounded-full ${
              jiraConnected ? 'bg-[#00b42a]' : 'bg-[#c9cdd4]'
            }`}
          />
        </div>
        <button
          type="button"
          onClick={() => {
            setShowSettingsPopover((prev) => !prev);
            setShowProfileMenu(false);
          }}
          title="连接设置"
          className="flex items-center justify-center w-9 h-9 rounded-[7px] text-[#646a73] hover:bg-black/[0.05] hover:text-[#1f2329] transition cursor-pointer"
        >
          <Settings className="h-[17px] w-[17px] stroke-[1.8]" />
        </button>

        {showSettingsPopover && (
          <div className="absolute left-12 bottom-0 z-50 w-72 rounded-[8px] border border-[#dee0e3] bg-white p-3.5 shadow-lg text-left">
            <div className="flex items-center justify-between mb-2.5">
              <span className="text-[13px] font-semibold text-[#1f2329]">
                服务器与联动设置
              </span>
              <button
                type="button"
                onClick={() => setShowSettingsPopover(false)}
                className="p-0.5 rounded text-[#8f959e] hover:text-[#1f2329] cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <label className="block text-[11px] font-medium text-[#646a73] mb-1">
              Jira 服务地址
            </label>
            <input
              type="text"
              value={urlDraft}
              onChange={(e) => setUrlDraft(e.target.value)}
              placeholder="http://localhost:3000"
              className="w-full h-8 rounded-[6px] border border-[#dee0e3] px-2.5 text-xs text-[#1f2329] focus:border-[#3370ff] focus:outline-none"
            />
            <div className="mt-2.5 flex items-center justify-between text-[11px]">
              <span className={jiraConnected ? 'text-[#008026]' : 'text-[#8f959e]'}>
                状态：{jiraConnected ? '已实时连接' : '未连接'}
              </span>
              <button
                type="button"
                onClick={() => {
                  onUpdateJiraUrl(urlDraft);
                  setShowSettingsPopover(false);
                }}
                className="h-7 rounded-[6px] bg-[#3370ff] hover:bg-[#245bdb] px-3 text-xs font-medium text-white cursor-pointer"
              >
                保存并重连
              </button>
            </div>
          </div>
        )}
      </div>
    </nav>
  );
};
