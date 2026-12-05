import React, { useEffect, useState } from 'react';
import {
  DEFAULT_JIRA_BASE_URL,
  loginWithPassword,
  registerAccount,
  setJiraBaseUrl,
} from '../services/jiraBridge';
import { User } from '../types/im';
import { ArrowRight, ChevronDown, Lock, Mail, Server, UserPlus } from 'lucide-react';

interface AuthGateModalProps {
  initialBaseUrl: string;
  initialError?: string | null;
  onAuthenticated: (params: { baseUrl: string; user: User }) => void;
}

const QUICK_ACCOUNTS = [
  { email: 'arale@multica.local', label: 'Arale · 产品负责人' },
  { email: 'lin@jira-custom.local', label: '林知行 · 架构研发' },
  { email: 'su@jira-custom.local', label: '苏沐 · 业务策划' },
  { email: 'chen@jira-custom.local', label: '陈默 · 企业接入' },
];

export const AuthGateModal: React.FC<AuthGateModalProps> = ({
  initialBaseUrl,
  initialError = null,
  onAuthenticated,
}) => {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [baseUrl, setBaseUrl] = useState(initialBaseUrl || DEFAULT_JIRA_BASE_URL);
  const [showServerInput, setShowServerInput] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('arale@multica.local');
  const [password, setPassword] = useState('123456');
  const [department, setDepartment] = useState('产研协同部');
  const [title, setTitle] = useState('工程师');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(initialError);

  useEffect(() => {
    setError(initialError);
  }, [initialError]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    const savedBase = setJiraBaseUrl(baseUrl);

    try {
      const res =
        mode === 'login'
          ? await loginWithPassword({
              baseUrl: savedBase,
              email,
              password,
            })
          : await registerAccount({
              baseUrl: savedBase,
              name,
              email,
              password,
              title,
              department,
            });

      if (!res.ok || !res.user) {
        setError(res.error || '登录失败，请核对账号或密码');
        return;
      }
      onAuthenticated({ baseUrl: savedBase, user: res.user });
    } catch {
      setError('无法连接服务端，请检查服务地址是否已启动');
    } finally {
      setLoading(false);
    }
  };

  const handleQuickLogin = async (quickEmail: string) => {
    setError(null);
    setLoading(true);
    const savedBase = setJiraBaseUrl(baseUrl);
    try {
      const res = await loginWithPassword({
        baseUrl: savedBase,
        email: quickEmail,
        password: '123456',
      });
      if (!res.ok || !res.user) {
        setError(res.error || '登录失败');
        return;
      }
      onAuthenticated({ baseUrl: savedBase, user: res.user });
    } catch {
      setError(`无法连接到 ${savedBase}`);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex h-screen w-screen flex-col items-center justify-center bg-[#f2f3f5] p-4 select-none app-drag-region">
      <div className="app-no-drag w-full max-w-[390px] rounded-[10px] border border-[#dee0e3] bg-white p-6 shadow-sm">
        {/* Clean Feishu-style Header */}
        <div className="flex items-center justify-between pb-4 border-b border-[#eff0f1]">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-[8px] bg-[#3370ff] text-white font-bold text-sm tracking-tight">
              HX
            </div>
            <div>
              <h1 className="text-[15px] font-semibold text-[#1f2329]">
                {mode === 'login' ? '登录 HXIM' : '注册团队账号'}
              </h1>
              <p className="text-[11.5px] text-[#8f959e]">
                即时通讯与 Multica 任务协同桌面端
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              setMode(mode === 'login' ? 'register' : 'login');
              setError(null);
            }}
            className="text-xs font-medium text-[#3370ff] hover:underline cursor-pointer"
          >
            {mode === 'login' ? '注册账号' : '返回登录'}
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3 text-xs">
          {mode === 'register' && (
            <>
              <div>
                <label className="mb-1 block font-medium text-[#646a73]">
                  姓名
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="请输入姓名"
                  className="w-full h-9 rounded-[6px] border border-[#dee0e3] px-3 text-[13px] text-[#1f2329] focus:border-[#3370ff] focus:outline-none"
                />
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="mb-1 block font-medium text-[#646a73]">
                    部门
                  </label>
                  <input
                    type="text"
                    value={department}
                    onChange={(e) => setDepartment(e.target.value)}
                    className="w-full h-9 rounded-[6px] border border-[#dee0e3] px-3 text-[13px] text-[#1f2329] focus:border-[#3370ff] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-[#646a73]">
                    职位
                  </label>
                  <input
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    className="w-full h-9 rounded-[6px] border border-[#dee0e3] px-3 text-[13px] text-[#1f2329] focus:border-[#3370ff] focus:outline-none"
                  />
                </div>
              </div>
            </>
          )}

          <div>
            <label className="mb-1 flex items-center gap-1 font-medium text-[#646a73]">
              <Mail className="h-3.5 w-3.5 text-[#8f959e]" />
              <span>邮箱账号</span>
            </label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@company.com"
              className="w-full h-9 rounded-[6px] border border-[#dee0e3] px-3 text-[13px] text-[#1f2329] focus:border-[#3370ff] focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1 flex items-center gap-1 font-medium text-[#646a73]">
              <Lock className="h-3.5 w-3.5 text-[#8f959e]" />
              <span>密码</span>
            </label>
            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="请输入密码"
              className="w-full h-9 rounded-[6px] border border-[#dee0e3] px-3 text-[13px] text-[#1f2329] focus:border-[#3370ff] focus:outline-none"
            />
          </div>

          {error && (
            <div className="rounded-[6px] border border-[#f54a45]/30 bg-[#ffece8] px-3 py-2 text-[11.5px] text-[#d83931]">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="flex h-9 w-full items-center justify-center gap-1.5 rounded-[6px] bg-[#3370ff] text-[13px] font-medium text-white hover:bg-[#245bdb] disabled:opacity-50 cursor-pointer transition"
          >
            {mode === 'login' ? (
              <>
                <span>{loading ? '正在登录...' : '登录'}</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </>
            ) : (
              <>
                <UserPlus className="h-3.5 w-3.5" />
                <span>{loading ? '正在注册...' : '完成注册'}</span>
              </>
            )}
          </button>
        </form>

        {mode === 'login' && (
          <div className="mt-4 pt-3.5 border-t border-[#eff0f1]">
            <div className="mb-2 text-[11px] text-[#8f959e]">
              快捷体验成员（默认密码 123456）：
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {QUICK_ACCOUNTS.map((acc) => (
                <button
                  key={acc.email}
                  type="button"
                  disabled={loading}
                  onClick={() => handleQuickLogin(acc.email)}
                  className="rounded-[6px] border border-[#dee0e3] bg-[#fafbfc] px-2.5 py-1.5 text-left text-[11.5px] font-medium text-[#1f2329] hover:border-[#3370ff]/50 hover:bg-[#eef4ff] hover:text-[#3370ff] transition cursor-pointer disabled:opacity-50"
                >
                  {acc.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Collapsible Server Endpoint Config */}
        <div className="mt-3.5 pt-2.5 border-t border-[#eff0f1]">
          <button
            type="button"
            onClick={() => setShowServerInput((prev) => !prev)}
            className="flex items-center gap-1 text-[11px] text-[#8f959e] hover:text-[#646a73] cursor-pointer"
          >
            <Server className="h-3 w-3" />
            <span>服务地址：{baseUrl}</span>
            <ChevronDown className="h-3 w-3" />
          </button>
          {showServerInput && (
            <input
              type="text"
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder={DEFAULT_JIRA_BASE_URL}
              className="mt-2 w-full h-8 rounded-[6px] border border-[#dee0e3] px-2.5 text-xs text-[#1f2329] focus:border-[#3370ff] focus:outline-none"
            />
          )}
        </div>
      </div>
    </div>
  );
};
