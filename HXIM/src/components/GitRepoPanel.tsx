import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  GitCommitDTO,
  GitRepoBindingDTO,
  GitRepoStateDTO,
  GitTreeNodeDTO,
  JiraIssueSummary,
  WorkspaceRepoCandidate,
  commitAttachmentToGit,
  createGitBinding,
  deleteGitBinding,
  fetchGitBindings,
  fetchGitRepoFile,
  fetchGitRepoTree,
  syncGitRepo,
} from '../services/jiraBridge';
import { ImAttachment } from '../types/im';
import { FileTypeIcon, RepoFolderIcon } from './FileTypeIcon';
import { RiGitRepositoryLine } from '@remixicon/react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  GitBranch,
  GitCommitHorizontal,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';

export interface GitFilePreviewPayload {
  repoId: string;
  repoName: string;
  branch: string;
  path: string;
  filename: string;
  content: string;
  binary: boolean;
  sizeBytes: number;
}

interface GitRepoPanelProps {
  channelId: string;
  jiraBaseUrl: string;
  projectKey?: string;
  jiraIssues: JiraIssueSummary[];
  commitTargetAttachment: ImAttachment | null;
  openBindModalSignal: number;
  searchKeyword?: string;
  forceViewMode?: 'tree' | 'commits';
  onClearCommitAttachment: () => void;
  onRepoAvailabilityChange: (hasRepo: boolean) => void;
  onRepoStatsChange?: (stats: {
    hasRepo: boolean;
    fileCount: number;
    commitCount: number;
    branch: string;
    repoName: string;
  }) => void;
  onPreviewGitFile?: (file: GitFilePreviewPayload) => void;
  onGitRefCreated?: () => void;
}

function countTreeFiles(nodes: GitTreeNodeDTO[]): number {
  let total = 0;
  for (const node of nodes) {
    if (node.type === 'file') {
      total += 1;
    } else if (node.children) {
      total += countTreeFiles(node.children);
    }
  }
  return total;
}

function filterTree(
  nodes: GitTreeNodeDTO[],
  keyword: string
): GitTreeNodeDTO[] {
  if (!keyword.trim()) return nodes;
  const kw = keyword.toLowerCase();
  const res: GitTreeNodeDTO[] = [];
  for (const node of nodes) {
    if (node.type === 'file') {
      if (
        node.name.toLowerCase().includes(kw) ||
        node.path.toLowerCase().includes(kw)
      ) {
        res.push(node);
      }
    } else {
      const children = filterTree(node.children ?? [], keyword);
      if (children.length > 0 || node.name.toLowerCase().includes(kw)) {
        res.push({ ...node, children });
      }
    }
  }
  return res;
}

export const GitRepoPanel: React.FC<GitRepoPanelProps> = ({
  channelId,
  jiraBaseUrl,
  projectKey = 'HXIM',
  jiraIssues,
  commitTargetAttachment,
  openBindModalSignal,
  searchKeyword,
  forceViewMode,
  onClearCommitAttachment,
  onRepoAvailabilityChange,
  onRepoStatsChange,
  onPreviewGitFile,
  onGitRefCreated,
}) => {
  const [bindings, setBindings] = useState<GitRepoBindingDTO[]>([]);
  const [candidates, setCandidates] = useState<WorkspaceRepoCandidate[]>([]);
  const [activeBindingId, setActiveBindingId] = useState<string>('');
  const [repoState, setRepoState] = useState<GitRepoStateDTO | null>(null);
  const [selectedBranch, setSelectedBranch] = useState<string>('');
  const [viewMode, setViewMode] = useState<'tree' | 'commits'>('tree');
  const [treeSearch, setTreeSearch] = useState('');
  const [expandedDirs, setExpandedDirs] = useState<Set<string>>(new Set());
  const [loadingTree, setLoadingTree] = useState(false);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [openDropdown, setOpenDropdown] = useState<'repo' | 'branch' | null>(null);

  // Bind Modal
  const [bindModalOpen, setBindModalOpen] = useState(false);
  const [bindSourceType, setBindSourceType] = useState<'LOCAL' | 'REMOTE'>('LOCAL');
  const [bindName, setBindName] = useState('');
  const [bindLocation, setBindLocation] = useState('');
  const [bindBranch, setBindBranch] = useState('main');
  const [bindToken, setBindToken] = useState('');
  const [bindInitGit, setBindInitGit] = useState(false);
  const [bindSubmitting, setBindSubmitting] = useState(false);
  const [bindError, setBindError] = useState<string | null>(null);

  // Commit Attachment Modal
  const [commitPath, setCommitPath] = useState('');
  const [commitMsg, setCommitMsg] = useState('');
  const [commitIssueKey, setCommitIssueKey] = useState('');
  const [pushRemote, setPushRemote] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [commitError, setCommitError] = useState<string | null>(null);

  const loadBindings = useCallback(async () => {
    const res = await fetchGitBindings({ baseUrl: jiraBaseUrl, channelId });
    if (!res.ok) return;
    setBindings(res.bindings);
    setCandidates(res.candidates);
    onRepoAvailabilityChange(res.bindings.length > 0);

    setActiveBindingId((prev) => {
      if (prev && res.bindings.some((b) => b.id === prev)) return prev;
      return res.bindings[0]?.id || '';
    });
  }, [channelId, jiraBaseUrl, onRepoAvailabilityChange]);

  useEffect(() => {
    void loadBindings();
  }, [loadBindings]);

  useEffect(() => {
    if (openBindModalSignal > 0) {
      setBindModalOpen(true);
      setBindError(null);
    }
  }, [openBindModalSignal]);

  const activeBinding = useMemo(
    () => bindings.find((b) => b.id === activeBindingId) || null,
    [bindings, activeBindingId]
  );

  const loadTree = useCallback(
    async (bindingId: string, branch?: string) => {
      setLoadingTree(true);
      const res = await fetchGitRepoTree({
        baseUrl: jiraBaseUrl,
        bindingId,
        branch,
      });
      setLoadingTree(false);
      if (res.ok && res.state) {
        setRepoState(res.state);
        setSelectedBranch(res.state.currentBranch);
        // Auto-expand top-level folders once for clean visibility
        const topDirs = res.state.tree
          .filter((n) => n.type === 'dir')
          .slice(0, 3)
          .map((n) => n.path);
        setExpandedDirs(new Set(topDirs));
      } else {
        setStatusNote(res.error || '读取目录失败');
      }
    },
    [jiraBaseUrl]
  );

  useEffect(() => {
    if (activeBindingId) {
      void loadTree(activeBindingId);
    } else {
      setRepoState(null);
    }
  }, [activeBindingId, loadTree]);

  useEffect(() => {
    if (commitTargetAttachment) {
      setCommitPath(`docs/${commitTargetAttachment.filename}`);
      setCommitMsg(`docs: upload ${commitTargetAttachment.filename}`);
      setCommitIssueKey(jiraIssues[0]?.key || '');
      setCommitError(null);
      setPushRemote(false);
    }
  }, [commitTargetAttachment, jiraIssues]);

  const handleBindSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBindError(null);
    setBindSubmitting(true);
    try {
      const res = await createGitBinding({
        baseUrl: jiraBaseUrl,
        name: bindName.trim(),
        sourceType: bindSourceType,
        location: bindLocation.trim(),
        defaultBranch: bindBranch.trim() || 'main',
        accessToken: bindToken.trim() || undefined,
        channelId,
        projectKey,
        initGit: bindSourceType === 'LOCAL' ? bindInitGit : false,
      });
      if (!res.ok || !res.binding) {
        setBindError(res.error || '关联仓库失败');
        return;
      }
      setBindModalOpen(false);
      setBindName('');
      setBindLocation('');
      setBindToken('');
      await loadBindings();
      setActiveBindingId(res.binding.id);
      if (res.state) setRepoState(res.state);
    } finally {
      setBindSubmitting(false);
    }
  };

  const handleSync = async (action: 'SYNC' | 'INIT_GIT' = 'SYNC') => {
    if (!activeBinding) return;
    setLoadingTree(true);
    const res = await syncGitRepo({
      baseUrl: jiraBaseUrl,
      bindingId: activeBinding.id,
      action,
      branch: selectedBranch,
    });
    setLoadingTree(false);
    if (res.ok && res.state) {
      setRepoState(res.state);
      setStatusNote(action === 'INIT_GIT' ? '已初始化 Git 仓库' : '已同步最新目录');
      setTimeout(() => setStatusNote(null), 2500);
    } else {
      setStatusNote(res.error || '同步失败');
    }
  };

  const handleOpenFile = async (node: GitTreeNodeDTO) => {
    if (!activeBinding || node.type !== 'file') return;
    const res = await fetchGitRepoFile({
      baseUrl: jiraBaseUrl,
      bindingId: activeBinding.id,
      filePath: node.path,
      branch: selectedBranch,
    });
    if (!res.ok) {
      setStatusNote(res.error || '无法读取文件');
      return;
    }
    onPreviewGitFile?.({
      repoId: activeBinding.id,
      repoName: activeBinding.name,
      branch: selectedBranch,
      path: res.path || node.path,
      filename: node.name,
      content: res.content || '',
      binary: Boolean(res.binary),
      sizeBytes: res.sizeBytes ?? node.size ?? 0,
    });
  };

  const handleCommitAttachment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!commitTargetAttachment || !activeBinding) return;
    setCommitError(null);
    setCommitting(true);
    try {
      const res = await commitAttachmentToGit({
        baseUrl: jiraBaseUrl,
        bindingId: activeBinding.id,
        attachmentId: commitTargetAttachment.id,
        targetPath: commitPath.trim(),
        branch: selectedBranch,
        commitMessage: commitMsg.trim(),
        issueKey: commitIssueKey || undefined,
        pushRemote,
      });
      if (!res.ok) {
        setCommitError(res.error || '提交失败');
        return;
      }
      onClearCommitAttachment();
      await loadTree(activeBinding.id, selectedBranch);
      onGitRefCreated?.();
      setStatusNote('群文件已存入仓库并同步记录');
      setTimeout(() => setStatusNote(null), 3000);
    } finally {
      setCommitting(false);
    }
  };

  const effectiveSearch = searchKeyword !== undefined ? searchKeyword : treeSearch;
  const effectiveViewMode = forceViewMode ?? viewMode;

  const totalRepoFiles = useMemo(
    () => countTreeFiles(repoState?.tree ?? []),
    [repoState?.tree]
  );

  useEffect(() => {
    onRepoStatsChange?.({
      hasRepo: bindings.length > 0,
      fileCount: bindings.length > 0 ? totalRepoFiles : 0,
      commitCount: bindings.length > 0 ? (repoState?.commits.length ?? 0) : 0,
      branch: selectedBranch || activeBinding?.defaultBranch || 'main',
      repoName: activeBinding?.name || '',
    });
  }, [
    onRepoStatsChange,
    bindings.length,
    totalRepoFiles,
    repoState?.commits.length,
    selectedBranch,
    activeBinding,
  ]);

  const filteredTree = useMemo(
    () => filterTree(repoState?.tree ?? [], effectiveSearch),
    [repoState?.tree, effectiveSearch]
  );

  const renderTreeNodes = (nodes: GitTreeNodeDTO[], depth = 0) =>
    nodes.map((node) => {
      const isDir = node.type === 'dir';
      const isExpanded =
        effectiveSearch.trim().length > 0 || expandedDirs.has(node.path);
      return (
        <div key={node.path}>
          <button
            type="button"
            onClick={() => {
              if (isDir) {
                setExpandedDirs((prev) => {
                  const next = new Set(prev);
                  if (next.has(node.path)) next.delete(node.path);
                  else next.add(node.path);
                  return next;
                });
              } else {
                void handleOpenFile(node);
              }
            }}
            style={{ paddingLeft: `${depth * 14 + 6}px` }}
            className="w-full flex items-center justify-between py-[3px] pr-2 rounded-[5px] text-left text-[12px] leading-[20px] text-[#1f2329] hover:bg-black/[0.04] cursor-pointer transition-colors"
          >
            <div className="flex items-center gap-1.5 min-w-0">
              {isDir ? (
                <>
                  {isExpanded ? (
                    <ChevronDown className="h-3 w-3 text-[#8f959e] shrink-0" />
                  ) : (
                    <ChevronRight className="h-3 w-3 text-[#8f959e] shrink-0" />
                  )}
                  <RepoFolderIcon open={isExpanded} size={15} />
                </>
              ) : (
                <>
                  <span className="w-3 shrink-0" />
                  <FileTypeIcon fileName={node.name} size={15} />
                </>
              )}
              <span className="truncate font-mono text-[12px] text-[#1f2329]">
                {node.name}
              </span>
            </div>
            {!isDir && node.size !== undefined && (
              <span className="text-[10.5px] text-[#8f959e] shrink-0 ml-2 tabular-nums">
                {Math.max(1, Math.round(node.size / 1024))} KB
              </span>
            )}
          </button>
          {isDir && isExpanded && node.children && node.children.length > 0 && (
            <div>{renderTreeNodes(node.children, depth + 1)}</div>
          )}
        </div>
      );
    });

  useEffect(() => {
    if (!openDropdown) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenDropdown(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [openDropdown]);

  return (
    <div className="space-y-1.5">
      {openDropdown && (
        <div
          className="fixed inset-0 z-20"
          onClick={() => setOpenDropdown(null)}
        />
      )}

      {/* Compact Shaded Section Header Strip (Twin of Zone 1) */}
      <div className="relative flex items-center justify-between gap-1.5 rounded-[6px] bg-[#f5f6f7] px-2.5 py-1.5">
        <div className="flex items-center gap-1.5 min-w-0 flex-1">
          <RiGitRepositoryLine className="h-3.5 w-3.5 text-[#646a73] shrink-0" />
          {bindings.length > 0 ? (
            <div className="relative min-w-0 flex-1">
              <button
                type="button"
                aria-label="选择 Git 仓库"
                onClick={() =>
                  setOpenDropdown((prev) => (prev === 'repo' ? null : 'repo'))
                }
                className="inline-flex items-center gap-1 max-w-full rounded-[4px] px-1 py-0.5 text-[12px] font-medium text-[#1f2329] hover:bg-black/[0.05] hover:text-[#3370ff] cursor-pointer transition"
              >
                <span className="truncate">{activeBinding?.name || '仓库'}</span>
                <ChevronDown className="h-3 w-3 text-[#8f959e] shrink-0" />
              </button>

              {openDropdown === 'repo' && (
                <div className="absolute left-0 top-full mt-1 z-30 min-w-[190px] max-w-[240px] rounded-[8px] border border-[#e5e6eb] bg-white py-1 shadow-lg">
                  {bindings.map((b) => {
                    const active = b.id === activeBindingId;
                    return (
                      <button
                        key={b.id}
                        type="button"
                        onClick={() => {
                          setActiveBindingId(b.id);
                          setOpenDropdown(null);
                        }}
                        className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 text-left text-[12px] cursor-pointer transition ${
                          active
                            ? 'bg-[#eef4ff] text-[#3370ff] font-medium'
                            : 'text-[#1f2329] hover:bg-[#f5f6f7]'
                        }`}
                      >
                        <span className="truncate">{b.name}</span>
                        <span className="flex items-center gap-1 shrink-0 text-[10px] text-[#8f959e]">
                          <span>{b.sourceType === 'REMOTE' ? '远程' : '本地'}</span>
                          {active && <Check className="h-3 w-3 text-[#3370ff]" />}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          ) : (
            <span className="text-[12px] font-medium text-[#1f2329]">
              Git 仓库区
            </span>
          )}
        </div>

        {bindings.length > 0 ? (
          <div className="flex items-center gap-1 shrink-0">
            {repoState && (
              <div className="relative">
                <button
                  type="button"
                  aria-label="切换 Git 分支"
                  title={`当前分支: ${selectedBranch}`}
                  onClick={() =>
                    setOpenDropdown((prev) => (prev === 'branch' ? null : 'branch'))
                  }
                  className="inline-flex items-center gap-1 rounded-[4px] bg-white px-1.5 py-0.5 border border-[#e5e6eb] text-[10.5px] font-mono text-[#1f2329] hover:border-[#3370ff] cursor-pointer transition"
                >
                  <GitBranch className="h-2.5 w-2.5 text-[#8f959e] shrink-0" />
                  <span className="max-w-[64px] truncate">{selectedBranch}</span>
                  <ChevronDown className="h-2.5 w-2.5 text-[#8f959e] shrink-0" />
                </button>

                {openDropdown === 'branch' && (
                  <div className="absolute right-0 top-full mt-1 z-30 min-w-[130px] max-w-[200px] max-h-48 overflow-y-auto rounded-[8px] border border-[#e5e6eb] bg-white py-1 shadow-lg">
                    {repoState.branches.map((b) => {
                      const active = b === selectedBranch;
                      return (
                        <button
                          key={b}
                          type="button"
                          onClick={() => {
                            setSelectedBranch(b);
                            setOpenDropdown(null);
                            if (activeBinding) void loadTree(activeBinding.id, b);
                          }}
                          className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 text-left text-[11px] font-mono cursor-pointer transition ${
                            active
                              ? 'bg-[#eef4ff] text-[#3370ff] font-medium'
                              : 'text-[#1f2329] hover:bg-[#f5f6f7]'
                          }`}
                        >
                          <span className="truncate">{b}</span>
                          {active && <Check className="h-3 w-3 text-[#3370ff] shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {activeBinding && (
              <button
                type="button"
                onClick={() => void handleSync('SYNC')}
                title="刷新 / 同步仓库"
                className="p-1 rounded-[4px] text-[#646a73] hover:bg-black/[0.06] hover:text-[#1f2329] cursor-pointer transition"
              >
                <RefreshCw
                  className={`h-3 w-3 ${loadingTree ? 'animate-spin' : ''}`}
                />
              </button>
            )}

            <button
              type="button"
              title="关联更多 Git 仓库"
              onClick={() => {
                setBindError(null);
                setBindModalOpen(true);
              }}
              className="p-1 rounded-[4px] text-[#3370ff] hover:bg-[#eef4ff] cursor-pointer transition"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>

            {activeBinding && (
              <button
                type="button"
                title="解除当前仓库关联"
                onClick={async () => {
                  const ok = await deleteGitBinding({
                    baseUrl: jiraBaseUrl,
                    bindingId: activeBinding.id,
                  });
                  if (ok) await loadBindings();
                }}
                className="p-1 rounded-[4px] text-[#8f959e] hover:bg-[#ffece8] hover:text-[#d83931] cursor-pointer transition"
              >
                <Trash2 className="h-3 w-3" />
              </button>
            )}
          </div>
        ) : (
          <button
            type="button"
            onClick={() => {
              setBindError(null);
              setBindModalOpen(true);
            }}
            className="inline-flex items-center gap-0.5 text-[11.5px] font-medium text-[#3370ff] hover:text-[#245bdb] cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>关联</span>
          </button>
        )}
      </div>

      {statusNote && (
        <div className="rounded-[6px] bg-[#eef4ff] px-2.5 py-1.5 text-[11px] text-[#3370ff]">
          {statusNote}
        </div>
      )}

      {bindings.length === 0 ? (
        <div className="rounded-[8px] border border-dashed border-[#dee0e3] bg-[#fafbfc] px-3 py-4 text-center space-y-2">
          <p className="text-[11.5px] text-[#8f959e] leading-relaxed">
            绑定 Git 仓库后可浏览代码树、引用文件到群聊，并将群文件直接提交入库。
          </p>
          <button
            type="button"
            onClick={() => setBindModalOpen(true)}
            className="inline-flex h-7 items-center gap-1 rounded-[6px] bg-[#3370ff] px-3 text-[11.5px] font-medium text-white hover:bg-[#245bdb] cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>关联 Git 仓库</span>
          </button>
        </div>
      ) : (
        <div className="space-y-1">
          {repoState && (
            <>
              {!repoState.isGitRepo && activeBinding?.sourceType === 'LOCAL' && (
                <div className="flex items-center justify-between rounded-[6px] bg-[#fff5e6] px-2.5 py-1.5 text-[11px] text-[#9e4700]">
                  <span>当前本地目录尚未初始化 Git</span>
                  <button
                    type="button"
                    onClick={() => void handleSync('INIT_GIT')}
                    className="font-semibold text-[#3370ff] hover:underline cursor-pointer"
                  >
                    git init
                  </button>
                </div>
              )}

              {searchKeyword === undefined && (
                <div className="relative pt-0.5">
                  <Search className="h-3 w-3 text-[#8f959e] absolute left-2.5 top-2.5" />
                  <input
                    type="text"
                    value={treeSearch}
                    onChange={(e) => setTreeSearch(e.target.value)}
                    placeholder="过滤仓库文件路径..."
                    className="w-full h-7 rounded-[6px] bg-[#f5f6f7] pl-7 pr-2 text-[11.5px] text-[#1f2329] placeholder-[#8f959e] focus:bg-white focus:outline-none focus:ring-1 focus:ring-[#3370ff]"
                  />
                </div>
              )}

              {effectiveViewMode === 'tree' ? (
                <div className="space-y-0">
                  {filteredTree.length === 0 ? (
                    <div className="py-5 text-center text-[11.5px] text-[#8f959e]">
                      {effectiveSearch.trim() ? '无匹配的仓库文件' : '仓库目录为空'}
                    </div>
                  ) : (
                    renderTreeNodes(filteredTree)
                  )}
                </div>
              ) : (
                <div className="space-y-1">
                  {forceViewMode === undefined && (
                    <div className="flex items-center justify-between px-2 py-1 text-[11px] text-[#646a73]">
                      <span>最近提交 ({repoState.commits.length})</span>
                      <button
                        type="button"
                        onClick={() => setViewMode('tree')}
                        className="text-[#3370ff] hover:underline cursor-pointer"
                      >
                        返回目录
                      </button>
                    </div>
                  )}
                  {repoState.commits.length === 0 ? (
                    <div className="py-5 text-center text-[11.5px] text-[#8f959e]">
                      暂无 Git 提交记录
                    </div>
                  ) : (
                    <div className="divide-y divide-[#eff0f1]">
                      {repoState.commits.map((c: GitCommitDTO) => (
                        <div
                          key={c.sha}
                          className="rounded-[6px] px-2 py-2 text-[11.5px] space-y-0.5 hover:bg-black/[0.03] transition"
                        >
                          <div className="font-medium text-[#1f2329] line-clamp-2">
                            {c.message}
                          </div>
                          <div className="flex items-center justify-between text-[10.5px] text-[#8f959e]">
                            <span>{c.authorName}</span>
                            <span className="font-mono text-[#3370ff]">
                              {c.shortSha}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* Modal 1: Bind Local or Remote Git Repo */}
      {bindModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4">
          <div className="w-full max-w-md rounded-[10px] border border-[#dee0e3] bg-white shadow-xl overflow-hidden">
            <div className="flex items-center justify-between border-b border-[#eff0f1] px-4 py-3">
              <span className="text-[14px] font-semibold text-[#1f2329]">
                关联 Git 仓库
              </span>
              <button
                type="button"
                onClick={() => setBindModalOpen(false)}
                className="p-1 rounded-[5px] text-[#8f959e] hover:bg-black/[0.05] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleBindSubmit} className="p-4 space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-1 rounded-[6px] bg-[#f2f3f5] p-1">
                <button
                  type="button"
                  onClick={() => setBindSourceType('LOCAL')}
                  className={`rounded-[5px] py-1.5 font-medium cursor-pointer ${
                    bindSourceType === 'LOCAL'
                      ? 'bg-white text-[#1f2329] shadow-2xs'
                      : 'text-[#646a73]'
                  }`}
                >
                  本地目录 / 仓库
                </button>
                <button
                  type="button"
                  onClick={() => setBindSourceType('REMOTE')}
                  className={`rounded-[5px] py-1.5 font-medium cursor-pointer ${
                    bindSourceType === 'REMOTE'
                      ? 'bg-white text-[#1f2329] shadow-2xs'
                      : 'text-[#646a73]'
                  }`}
                >
                  远程 Git 地址
                </button>
              </div>

              {bindSourceType === 'LOCAL' && candidates.length > 0 && (
                <div>
                  <div className="mb-1 text-[11px] text-[#8f959e]">
                    快速选择本机工作区：
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {candidates.map((cand) => (
                      <button
                        key={cand.path}
                        type="button"
                        onClick={() => {
                          setBindName(cand.name);
                          setBindLocation(cand.path);
                        }}
                        className="rounded-[5px] border border-[#dee0e3] bg-[#f8f9fa] px-2 py-1 text-[11px] text-[#1f2329] hover:border-[#3370ff] hover:text-[#3370ff] cursor-pointer"
                      >
                        {cand.name}
                        {cand.isGitRepo ? ' (Git)' : ''}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <label className="mb-1 block font-medium text-[#646a73]">
                  仓库别名
                </label>
                <input
                  type="text"
                  required
                  value={bindName}
                  onChange={(e) => setBindName(e.target.value)}
                  placeholder={
                    bindSourceType === 'LOCAL' ? '例如：jira-web' : '例如：team/core-service'
                  }
                  className="w-full h-8 rounded-[6px] border border-[#dee0e3] px-2.5 text-xs focus:border-[#3370ff] focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block font-medium text-[#646a73]">
                  {bindSourceType === 'LOCAL'
                    ? '本机目录绝对路径'
                    : 'Git 克隆地址（HTTPS / SSH）'}
                </label>
                <input
                  type="text"
                  required
                  value={bindLocation}
                  onChange={(e) => setBindLocation(e.target.value)}
                  placeholder={
                    bindSourceType === 'LOCAL'
                      ? '/Users/arale/jira'
                      : 'https://gitlab.example.com/group/repo.git'
                  }
                  className="w-full h-8 rounded-[6px] border border-[#dee0e3] px-2.5 text-xs font-mono focus:border-[#3370ff] focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="mb-1 block font-medium text-[#646a73]">
                    默认分支
                  </label>
                  <input
                    type="text"
                    value={bindBranch}
                    onChange={(e) => setBindBranch(e.target.value)}
                    placeholder="main"
                    className="w-full h-8 rounded-[6px] border border-[#dee0e3] px-2.5 text-xs font-mono focus:border-[#3370ff] focus:outline-none"
                  />
                </div>
                {bindSourceType === 'REMOTE' ? (
                  <div>
                    <label className="mb-1 block font-medium text-[#646a73]">
                      Access Token（私有库必填）
                    </label>
                    <input
                      type="password"
                      value={bindToken}
                      onChange={(e) => setBindToken(e.target.value)}
                      placeholder="可选"
                      className="w-full h-8 rounded-[6px] border border-[#dee0e3] px-2.5 text-xs focus:border-[#3370ff] focus:outline-none"
                    />
                  </div>
                ) : (
                  <label className="flex items-end pb-1.5 gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={bindInitGit}
                      onChange={(e) => setBindInitGit(e.target.checked)}
                      className="accent-[#3370ff]"
                    />
                    <span className="text-[11.5px] text-[#4e5969]">
                      非 Git 目录时自动执行 git init
                    </span>
                  </label>
                )}
              </div>

              {bindError && (
                <div className="rounded-[6px] bg-[#ffece8] border border-[#f54a45]/30 px-2.5 py-2 text-[11.5px] text-[#d83931]">
                  {bindError}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setBindModalOpen(false)}
                  className="h-8 rounded-[6px] px-3 text-[#646a73] hover:bg-black/[0.04] cursor-pointer"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={bindSubmitting}
                  className="h-8 rounded-[6px] bg-[#3370ff] px-4 font-medium text-white hover:bg-[#245bdb] disabled:opacity-50 cursor-pointer"
                >
                  {bindSubmitting ? '验证并关联中...' : '确定关联'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal 3: Commit Group File Attachment to Git Repo */}
      {commitTargetAttachment && activeBinding && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4">
          <div className="w-full max-w-md rounded-[10px] border border-[#dee0e3] bg-white shadow-xl overflow-hidden">
            <div className="flex items-center justify-between border-b border-[#eff0f1] px-4 py-3">
              <div className="flex items-center gap-1.5 text-[14px] font-semibold text-[#1f2329]">
                <GitCommitHorizontal className="h-4 w-4 text-[#3370ff]" />
                <span>将群文件存入 Git 仓库</span>
              </div>
              <button
                type="button"
                onClick={onClearCommitAttachment}
                className="p-1 rounded-[5px] text-[#8f959e] hover:bg-black/[0.05] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form
              onSubmit={handleCommitAttachment}
              className="p-4 space-y-3 text-xs"
            >
              <div className="rounded-[6px] bg-[#f8f9fa] border border-[#eff0f1] px-3 py-2 text-[11.5px]">
                <div className="text-[#8f959e]">源文件 · 目标仓库</div>
                <div className="font-medium text-[#1f2329] mt-0.5">
                  {commitTargetAttachment.filename} → {activeBinding.name} (
                  {selectedBranch})
                </div>
              </div>

              <div>
                <label className="mb-1 block font-medium text-[#646a73]">
                  仓库内写入路径
                </label>
                <input
                  type="text"
                  required
                  value={commitPath}
                  onChange={(e) => setCommitPath(e.target.value)}
                  className="w-full h-8 rounded-[6px] border border-[#dee0e3] px-2.5 text-xs font-mono focus:border-[#3370ff] focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block font-medium text-[#646a73]">
                  Commit 说明
                </label>
                <input
                  type="text"
                  required
                  value={commitMsg}
                  onChange={(e) => setCommitMsg(e.target.value)}
                  className="w-full h-8 rounded-[6px] border border-[#dee0e3] px-2.5 text-xs focus:border-[#3370ff] focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block font-medium text-[#646a73]">
                  同步关联 Jira 工单（可选）
                </label>
                <select
                  value={commitIssueKey}
                  onChange={(e) => setCommitIssueKey(e.target.value)}
                  className="w-full h-8 rounded-[6px] border border-[#dee0e3] px-2.5 text-xs bg-white"
                >
                  <option value="">不关联具体工单</option>
                  {jiraIssues.map((iss) => (
                    <option key={iss.id} value={iss.key}>
                      {iss.key} · {iss.title}
                    </option>
                  ))}
                </select>
              </div>

              {activeBinding.sourceType === 'REMOTE' && (
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={pushRemote}
                    onChange={(e) => setPushRemote(e.target.checked)}
                    className="accent-[#3370ff]"
                  />
                  <span className="text-[11.5px] text-[#4e5969]">
                    同时推送到远程仓库 ({selectedBranch})
                  </span>
                </label>
              )}

              {commitError && (
                <div className="rounded-[6px] bg-[#ffece8] border border-[#f54a45]/30 px-2.5 py-2 text-[11.5px] text-[#d83931]">
                  {commitError}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={onClearCommitAttachment}
                  className="h-8 rounded-[6px] px-3 text-[#646a73] hover:bg-black/[0.04] cursor-pointer"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={committing}
                  className="h-8 rounded-[6px] bg-[#3370ff] px-4 font-medium text-white hover:bg-[#245bdb] disabled:opacity-50 cursor-pointer"
                >
                  {committing ? '提交中...' : '确认提交'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
