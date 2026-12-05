import React, { useEffect, useMemo, useState } from 'react';
import { RiArrowRightUpLine } from '@remixicon/react';
import {
  Check,
  ChevronLeft,
  Copy,
  Download,
  GitCommitHorizontal,
  Link2,
  Loader2,
  MapPin,
  Maximize2,
  MessageSquarePlus,
  Minimize2,
  X,
} from 'lucide-react';
import { FileTypeIcon } from './FileTypeIcon';
import { ImAttachment } from '../types/im';
import {
  JiraIssueSummary,
  createIssueGitRef,
  getAuthHeaders,
  normalizeJiraBaseUrl,
} from '../services/jiraBridge';
import { MarkdownContent } from './MarkdownContent';
import { FileContextMenu, type ContextMenuAction } from './FileContextMenu';
import {
  PreviewKind,
  classifyPreviewFile,
  formatFileSize,
  formatJsonSafely,
  parseDelimitedTable,
} from '../utils/filePreview';

export type PreviewFileTarget =
  | {
      kind: 'attachment';
      attachment: ImAttachment;
      sourceMessageId?: string | null;
    }
  | {
      kind: 'git';
      repoId: string;
      repoName: string;
      branch: string;
      path: string;
      filename: string;
      content: string;
      binary: boolean;
      sizeBytes: number;
    };

interface FilePreviewPaneProps {
  target: PreviewFileTarget;
  channelId: string;
  jiraBaseUrl: string;
  jiraIssues: JiraIssueSummary[];
  isExpandedModal: boolean;
  onToggleExpand: () => void;
  onBackToList: () => void;
  onCloseDrawer: () => void;
  onScrollToMessage?: (messageId: string) => void;
  onInsertChatText?: (snippet: string) => void;
  onCommitAttachment?: (attachment: ImAttachment) => void;
  onGitRefCreated?: () => void;
}

const MAX_TEXT_PREVIEW_BYTES = 1.5 * 1024 * 1024;

const LineNumberedCodeView: React.FC<{ text: string }> = ({ text }) => {
  const lines = useMemo(() => text.replace(/\r\n?/g, '\n').split('\n'), [text]);
  return (
    <div className="h-full overflow-auto bg-white select-text">
      <table className="w-full border-collapse font-mono text-[12px] leading-[1.6]">
        <tbody>
          {lines.map((line, idx) => (
            <tr key={idx} className="hover:bg-[#f7f8fa]">
              <td className="w-10 shrink-0 select-none border-r border-[#eff0f1] bg-[#fafbfc] px-2.5 py-0.2 text-right align-top text-[11px] text-[#a0a6b1] tabular-nums">
                {idx + 1}
              </td>
              <td className="px-3 py-0.2 whitespace-pre-wrap break-all align-top text-[#1f2329]">
                {line || ' '}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};

/**
 * Unified right-split & expandable preview pane for group files and Git repository files.
 */
export const FilePreviewPane: React.FC<FilePreviewPaneProps> = ({
  target,
  channelId,
  jiraBaseUrl,
  jiraIssues,
  isExpandedModal,
  onToggleExpand,
  onBackToList,
  onCloseDrawer,
  onScrollToMessage,
  onInsertChatText,
  onCommitAttachment,
  onGitRefCreated,
}) => {
  const filename =
    target.kind === 'attachment' ? target.attachment.filename : target.filename;
  const displayPath =
    target.kind === 'attachment' ? target.attachment.filename : target.path;
  const sizeBytes =
    target.kind === 'attachment' ? target.attachment.sizeBytes : target.sizeBytes;
  const mimeType =
    target.kind === 'attachment' ? target.attachment.mimeType : undefined;

  const initialKind = classifyPreviewFile(
    filename,
    mimeType,
    target.kind === 'git' ? target.binary : false
  );

  const [fetchedText, setFetchedText] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [detectedBinary, setDetectedBinary] = useState<boolean>(false);
  const [viewMode, setViewMode] = useState<'rendered' | 'raw'>('rendered');
  const [copied, setCopied] = useState(false);
  const [menuPos, setMenuPos] = useState<{ x: number; y: number } | null>(null);

  // Git link to Jira issue state
  const [selectedIssueKey, setSelectedIssueKey] = useState(
    jiraIssues[0]?.key || ''
  );
  const [linkingIssue, setLinkingIssue] = useState(false);
  const [linkStatus, setLinkStatus] = useState<string | null>(null);

  useEffect(() => {
    if (!selectedIssueKey && jiraIssues[0]?.key) {
      setSelectedIssueKey(jiraIssues[0].key);
    }
  }, [jiraIssues, selectedIssueKey]);

  const targetKey =
    target.kind === 'attachment'
      ? `att:${target.attachment.id}`
      : `git:${target.repoId}:${target.branch}:${target.path}`;

  useEffect(() => {
    setViewMode('rendered');
    setDetectedBinary(false);
    setLoadError(null);
    setLinkStatus(null);
  }, [targetKey]);

  useEffect(() => {
    if (target.kind === 'git') {
      setFetchedText(target.content);
      setDetectedBinary(target.binary);
      setLoading(false);
      return;
    }

    const att = target.attachment;
    const isTextReadable =
      initialKind === 'markdown' ||
      initialKind === 'csv' ||
      initialKind === 'json' ||
      initialKind === 'code' ||
      initialKind === 'text';

    if (!isTextReadable) {
      setFetchedText('');
      setLoading(false);
      return;
    }

    if (att.sizeBytes > MAX_TEXT_PREVIEW_BYTES) {
      setDetectedBinary(true);
      setLoadError('文件体积超过 1.5 MB，建议直接下载到本地查看');
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    setLoading(true);
    setLoadError(null);

    const base = normalizeJiraBaseUrl(jiraBaseUrl);
    fetch(`${base}${att.url}?inline=1`, {
      headers: getAuthHeaders(),
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const text = await res.text();
        if (text.includes('\u0000')) {
          setDetectedBinary(true);
          setFetchedText('');
        } else {
          setFetchedText(text);
        }
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setLoadError(
          err instanceof Error ? `加载预览失败 (${err.message})` : '加载预览失败'
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => controller.abort();
  }, [target, initialKind, jiraBaseUrl]);

  const effectiveKind: PreviewKind = detectedBinary ? 'binary' : initialKind;
  const rawText = target.kind === 'git' ? target.content : fetchedText;

  const attachmentUrls = useMemo(() => {
    if (target.kind !== 'attachment') return null;
    const base = normalizeJiraBaseUrl(jiraBaseUrl);
    const joiner = target.attachment.url.includes('?') ? '&' : '?';
    return {
      inlineUrl: `${base}${target.attachment.url}${joiner}inline=1`,
      downloadUrl: `${base}${target.attachment.url}${joiner}download=1`,
    };
  }, [target, jiraBaseUrl]);

  const sourceMessageId =
    target.kind === 'attachment'
      ? target.sourceMessageId || target.attachment.messageId
      : null;

  const supportsRenderedToggle =
    effectiveKind === 'markdown' ||
    effectiveKind === 'csv' ||
    effectiveKind === 'json';

  const renderedToggleLabels: [string, string] =
    effectiveKind === 'markdown'
      ? ['渲染', '源码']
      : effectiveKind === 'csv'
      ? ['表格', '原文']
      : ['格式化', '原文'];

  const displayCodeText = useMemo(() => {
    if (effectiveKind === 'json' && viewMode === 'rendered') {
      return formatJsonSafely(rawText).formatted;
    }
    return rawText;
  }, [effectiveKind, viewMode, rawText]);

  const parsedCsv = useMemo(() => {
    if (effectiveKind !== 'csv' || viewMode !== 'rendered') return null;
    const delimiter = filename.toLowerCase().endsWith('.tsv') ? '\t' : ',';
    return parseDelimitedTable(rawText, delimiter);
  }, [effectiveKind, viewMode, rawText, filename]);

  const canCopyText =
    !loading &&
    !loadError &&
    effectiveKind !== 'pdf' &&
    effectiveKind !== 'binary' &&
    rawText.length > 0;

  const handleCopy = () => {
    if (!canCopyText) return;
    void navigator.clipboard?.writeText(displayCodeText);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  };

  const contextActions: ContextMenuAction[] = [
    ...(sourceMessageId && onScrollToMessage
      ? [
          {
            id: 'locate',
            label: '定位到原消息',
            icon: <MapPin className="h-3.5 w-3.5" />,
            onClick: () => {
              if (isExpandedModal) onToggleExpand();
              onScrollToMessage(sourceMessageId);
            },
          },
        ]
      : []),
    ...(onInsertChatText
      ? [
          {
            id: 'cite',
            label: '引用到当前对话',
            icon: <MessageSquarePlus className="h-3.5 w-3.5" />,
            onClick: () =>
              onInsertChatText(
                target.kind === 'git'
                  ? `\`${target.path}\` (${target.repoName} · ${target.branch}) `
                  : `\`${filename}\` `
              ),
          },
        ]
      : []),
    ...(target.kind === 'attachment' && onCommitAttachment
      ? [
          {
            id: 'commit',
            label: '存入 Git 仓库',
            icon: <GitCommitHorizontal className="h-3.5 w-3.5" />,
            onClick: () => onCommitAttachment(target.attachment),
          },
        ]
      : []),
    ...(attachmentUrls
      ? [
          {
            id: 'download',
            label: '下载原文件',
            icon: <Download className="h-3.5 w-3.5" />,
            dividerBefore: true,
            onClick: () => {
              const a = document.createElement('a');
              a.href = attachmentUrls.downloadUrl;
              a.download = filename;
              a.click();
            },
          },
        ]
      : []),
  ];

  const handlePreviewContextMenu = (e: React.MouseEvent) => {
    // Allow native browser Copy menu when user highlighted text inside preview
    if (window.getSelection()?.toString().trim()) return;
    if (contextActions.length === 0) return;
    e.preventDefault();
    setMenuPos({ x: e.clientX, y: e.clientY });
  };

  const handleLinkJira = async () => {
    if (target.kind !== 'git' || !selectedIssueKey) return;
    setLinkingIssue(true);
    const res = await createIssueGitRef({
      baseUrl: jiraBaseUrl,
      repoId: target.repoId,
      issueKey: selectedIssueKey,
      channelId,
      refType: 'FILE',
      refPath: target.path,
      branch: target.branch,
    });
    setLinkingIssue(false);
    if (res.ok) {
      onGitRefCreated?.();
      setLinkStatus(`已关联 ${selectedIssueKey}`);
      window.setTimeout(() => setLinkStatus(null), 2500);
    }
  };

  return (
    <div
      className="flex flex-1 flex-col min-h-0 bg-white"
      onContextMenu={handlePreviewContextMenu}
    >
      {/* Header */}
      <div className="h-13 shrink-0 border-b border-black/[0.08] px-3 flex items-center justify-between gap-2 bg-white">
        <div className="flex items-center gap-1.5 min-w-0">
          {!isExpandedModal && (
            <button
              type="button"
              onClick={onBackToList}
              title="返回文件列表"
              className="inline-flex h-7 items-center gap-0.5 rounded-[6px] px-1.5 text-[12px] text-[#646a73] hover:bg-black/[0.05] hover:text-[#1f2329] cursor-pointer shrink-0 transition"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              <span>文件</span>
            </button>
          )}
          <span className="h-3.5 w-[1px] bg-[#e5e6eb] shrink-0" />
          <FileTypeIcon fileName={filename} kind={effectiveKind} size={17} />
          <div className="min-w-0 ml-0.5">
            <div
              title={displayPath}
              className={`truncate text-[13px] font-semibold text-[#1f2329] ${
                target.kind === 'git' ? 'font-mono' : ''
              }`}
            >
              {target.kind === 'git' ? displayPath : filename}
            </div>
            <div className="truncate text-[10.5px] text-[#8f959e]">
              {target.kind === 'git'
                ? `${target.repoName} · ${target.branch} · ${formatFileSize(sizeBytes)}`
                : `群文件 · ${formatFileSize(sizeBytes)}`}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {supportsRenderedToggle && !loading && !loadError && (
            <div className="inline-flex rounded-[6px] bg-[#f2f3f5] p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setViewMode('rendered')}
                className={`rounded-[5px] px-2 py-0.5 font-medium cursor-pointer transition ${
                  viewMode === 'rendered'
                    ? 'bg-white text-[#1f2329] shadow-2xs'
                    : 'text-[#646a73] hover:text-[#1f2329]'
                }`}
              >
                {renderedToggleLabels[0]}
              </button>
              <button
                type="button"
                onClick={() => setViewMode('raw')}
                className={`rounded-[5px] px-2 py-0.5 font-medium cursor-pointer transition ${
                  viewMode === 'raw'
                    ? 'bg-white text-[#1f2329] shadow-2xs'
                    : 'text-[#646a73] hover:text-[#1f2329]'
                }`}
              >
                {renderedToggleLabels[1]}
              </button>
            </div>
          )}

          {canCopyText && (
            <button
              type="button"
              onClick={handleCopy}
              title="复制内容"
              className="inline-flex h-7 items-center gap-1 rounded-[6px] px-2 text-[11px] text-[#646a73] hover:bg-black/[0.05] hover:text-[#1f2329] cursor-pointer transition"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-[#00a870]" />
                  <span className="text-[#00a870]">已复制</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  <span>复制</span>
                </>
              )}
            </button>
          )}

          <button
            type="button"
            onClick={onToggleExpand}
            title={isExpandedModal ? '收起到右侧分栏' : '放大弹窗预览'}
            className="p-1.5 rounded-[6px] text-[#646a73] hover:bg-black/[0.05] hover:text-[#1f2329] cursor-pointer transition"
          >
            {isExpandedModal ? (
              <Minimize2 className="h-3.5 w-3.5" />
            ) : (
              <Maximize2 className="h-3.5 w-3.5" />
            )}
          </button>

          <button
            type="button"
            onClick={isExpandedModal ? onToggleExpand : onCloseDrawer}
            title={isExpandedModal ? '关闭放大视图' : '关闭预览'}
            className="p-1.5 rounded-[6px] text-[#8f959e] hover:bg-black/[0.05] hover:text-[#1f2329] cursor-pointer transition"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Preview Body */}
      <div className="flex-1 min-h-0 overflow-hidden bg-[#fafbfc] flex flex-col">
        {loading ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-2 text-xs text-[#8f959e]">
            <Loader2 className="h-5 w-5 animate-spin text-[#3370ff]" />
            <span>正在加载文件内容...</span>
          </div>
        ) : loadError ? (
          <div className="flex-1 flex flex-col items-center justify-center p-6 text-center space-y-3">
            <div className="h-11 w-11 rounded-[10px] bg-[#ffece8] flex items-center justify-center">
              <FileTypeIcon fileName={filename} kind={effectiveKind} size={22} />
            </div>
            <div className="space-y-1 max-w-xs">
              <div className="text-[13px] font-medium text-[#1f2329]">
                {loadError}
              </div>
              <div className="text-[11.5px] text-[#8f959e]">
                {filename} · {formatFileSize(sizeBytes)}
              </div>
            </div>
            {attachmentUrls && (
              <a
                href={attachmentUrls.downloadUrl}
                download={filename}
                className="inline-flex h-8 items-center gap-1.5 rounded-[6px] bg-[#3370ff] px-3.5 text-xs font-medium text-white hover:bg-[#245bdb] transition"
              >
                <Download className="h-3.5 w-3.5" />
                <span>下载原文件</span>
              </a>
            )}
          </div>
        ) : effectiveKind === 'pdf' && attachmentUrls ? (
          <div className="flex-1 flex flex-col min-h-0 bg-white">
            <div className="px-3 py-1.5 border-b border-[#eff0f1] bg-[#f8f9fb] flex items-center justify-between text-[11px] text-[#646a73]">
              <span>应用内 PDF 预览</span>
              <a
                href={attachmentUrls.inlineUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[#3370ff] hover:underline"
              >
                <span>新标签页打开</span>
                <RiArrowRightUpLine className="h-3.5 w-3.5 shrink-0" />
              </a>
            </div>
            <iframe
              src={attachmentUrls.inlineUrl}
              title={filename}
              className="flex-1 w-full border-0 bg-white"
            />
          </div>
        ) : effectiveKind === 'binary' ? (
          <div className="flex-1 flex flex-col items-center justify-center p-6 text-center space-y-3">
            <div className="h-12 w-12 rounded-[12px] bg-[#eef4ff] flex items-center justify-center">
              <FileTypeIcon fileName={filename} kind={effectiveKind} size={24} />
            </div>
            <div className="space-y-1 max-w-xs">
              <div className="text-[13.5px] font-semibold text-[#1f2329] break-all">
                {filename}
              </div>
              <div className="text-[12px] text-[#8f959e]">
                大小 {formatFileSize(sizeBytes)} · 暂不支持应用内直接渲染此类格式
              </div>
            </div>
            {attachmentUrls && (
              <a
                href={attachmentUrls.downloadUrl}
                download={filename}
                className="inline-flex h-8 items-center gap-1.5 rounded-[6px] bg-[#3370ff] px-4 text-xs font-medium text-white hover:bg-[#245bdb] transition"
              >
                <Download className="h-3.5 w-3.5" />
                <span>下载到本地查看</span>
              </a>
            )}
          </div>
        ) : effectiveKind === 'markdown' && viewMode === 'rendered' ? (
          <div className="flex-1 overflow-y-auto bg-white px-4 py-3.5 select-text">
            {rawText.trim() ? (
              <MarkdownContent content={rawText} variant="bubble" />
            ) : (
              <div className="py-8 text-center text-xs text-[#8f959e]">
                文件为空
              </div>
            )}
          </div>
        ) : effectiveKind === 'csv' && viewMode === 'rendered' && parsedCsv ? (
          <div className="flex-1 overflow-auto bg-white select-text">
            {parsedCsv.headers.length === 0 ? (
              <div className="py-8 text-center text-xs text-[#8f959e]">
                表格内容为空
              </div>
            ) : (
              <table className="w-full border-collapse text-left text-[12px]">
                <thead className="sticky top-0 z-10 border-b border-[#dee0e3] bg-[#f5f6f7]">
                  <tr>
                    <th className="w-9 border-r border-[#eff0f1] px-2 py-1.5 text-center text-[10.5px] font-medium text-[#8f959e]">
                      #
                    </th>
                    {parsedCsv.headers.map((h, i) => (
                      <th
                        key={i}
                        className="px-3 py-1.5 font-semibold text-[#1f2329] whitespace-nowrap border-r border-[#eff0f1] last:border-r-0"
                      >
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#eff0f1]">
                  {parsedCsv.rows.map((row, rowIdx) => (
                    <tr key={rowIdx} className="hover:bg-[#f9fafb]">
                      <td className="border-r border-[#eff0f1] bg-[#fafbfc] px-2 py-1.5 text-center text-[10.5px] text-[#a0a6b1] tabular-nums">
                        {rowIdx + 1}
                      </td>
                      {row.map((cell, colIdx) => (
                        <td
                          key={colIdx}
                          className="min-w-[64px] max-w-[260px] border-r border-[#eff0f1] last:border-r-0 px-3 py-1.5 text-[#1f2329] align-top break-words"
                        >
                          {cell}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        ) : (
          <LineNumberedCodeView text={displayCodeText} />
        )}
      </div>

      {/* Footer: Jira linking only for Git repo files; all attachment actions live in right-click menu */}
      {target.kind === 'git' && (
        <div className="shrink-0 border-t border-[#eff0f1] bg-white px-3 py-2 flex items-center gap-1.5 text-xs">
          <select
            value={selectedIssueKey}
            onChange={(e) => setSelectedIssueKey(e.target.value)}
            className="h-7 rounded-[6px] border border-[#dee0e3] bg-white px-2 text-xs flex-1 min-w-0 max-w-[240px]"
          >
            {jiraIssues.map((iss) => (
              <option key={iss.id} value={iss.key}>
                {iss.key} · {iss.title}
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={!selectedIssueKey || linkingIssue}
            onClick={() => void handleLinkJira()}
            className="inline-flex h-7 items-center gap-1 rounded-[6px] border border-[#dee0e3] bg-white px-2.5 font-medium text-[#1f2329] hover:border-[#3370ff] hover:text-[#3370ff] disabled:opacity-45 cursor-pointer shrink-0 transition"
          >
            <Link2 className="h-3.5 w-3.5" />
            <span>
              {linkingIssue ? '关联中...' : linkStatus || '关联工单'}
            </span>
          </button>
        </div>
      )}

      <FileContextMenu
        position={menuPos}
        actions={contextActions}
        onClose={() => setMenuPos(null)}
      />
    </div>
  );
};
