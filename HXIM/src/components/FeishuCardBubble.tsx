import React, { useState } from 'react';
import {
  CardAction,
  CardElement,
  CardSource,
  CardTheme,
  FeishuCard,
} from '../types/im';
import { openJiraExternalUrl } from '../services/jiraBridge';
import { MarkdownContent } from './MarkdownContent';
import { UI_BADGE_BASE_CLASS, UiBadge } from './UiBadge';
import { RiArrowRightUpLine, RiGitRepositoryLine } from '@remixicon/react';
import {
  AlertTriangle,
  Bell,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Kanban,
  Loader2,
  MessageSquare,
  Workflow,
  XCircle,
} from 'lucide-react';

interface FeishuCardBubbleProps {
  card: FeishuCard;
  standalone?: boolean;
  currentChatIssueKey?: string | null;
  onCardAction?: (cardId: string, action: CardAction) => Promise<void> | void;
  onOpenTicketSession?: (issueKey: string) => void;
}

const SIZE_WIDTH_CLASS: Record<NonNullable<FeishuCard['size']>, string> = {
  compact: 'w-[320px]',
  standard: 'w-[380px]',
  wide: 'w-[440px]',
};

const HEADER_THEME_STYLES: Record<
  CardTheme,
  {
    bg: string;
    border: string;
    title: string;
    tagBg: string;
    tagText: string;
    accent: string;
  }
> = {
  blue: {
    bg: 'bg-[#eef4ff]',
    border: 'border-[#3370ff]/10',
    title: 'text-[#1446b3]',
    tagBg: 'bg-white/90 border border-[#3370ff]/15',
    tagText: 'text-[#3370ff]',
    accent: 'text-[#3370ff]',
  },
  green: {
    bg: 'bg-[#eafaf0]',
    border: 'border-[#00b42a]/12',
    title: 'text-[#006622]',
    tagBg: 'bg-white/90 border border-[#00b42a]/15',
    tagText: 'text-[#008026]',
    accent: 'text-[#00b42a]',
  },
  orange: {
    bg: 'bg-[#fff5e6]',
    border: 'border-[#ff7d00]/12',
    title: 'text-[#9e4700]',
    tagBg: 'bg-white/90 border border-[#ff7d00]/20',
    tagText: 'text-[#c25700]',
    accent: 'text-[#ff7d00]',
  },
  red: {
    bg: 'bg-[#ffece8]',
    border: 'border-[#f54a45]/12',
    title: 'text-[#a1151e]',
    tagBg: 'bg-white/90 border border-[#f54a45]/20',
    tagText: 'text-[#d83931]',
    accent: 'text-[#f54a45]',
  },
  carmine: {
    bg: 'bg-[#ffe8f1]',
    border: 'border-[#e63973]/12',
    title: 'text-[#9e1948]',
    tagBg: 'bg-white/90 border border-[#e63973]/20',
    tagText: 'text-[#c22159]',
    accent: 'text-[#e63973]',
  },
  purple: {
    bg: 'bg-[#f4efff]',
    border: 'border-[#7f3bf5]/12',
    title: 'text-[#4d1db3]',
    tagBg: 'bg-white/90 border border-[#7f3bf5]/20',
    tagText: 'text-[#7f3bf5]',
    accent: 'text-[#7f3bf5]',
  },
  grey: {
    bg: 'bg-[#f5f6f7]',
    border: 'border-black/[0.06]',
    title: 'text-[#1f2329]',
    tagBg: 'bg-white border border-black/[0.06]',
    tagText: 'text-[#646a73]',
    accent: 'text-[#646a73]',
  },
};

const TONE_TEXT_CLASS: Record<
  'default' | 'blue' | 'green' | 'orange' | 'red',
  string
> = {
  default: 'text-[#1f2329]',
  blue: 'text-[#3370ff]',
  green: 'text-[#008026]',
  orange: 'text-[#c25700]',
  red: 'text-[#d83931]',
};

const RESOLVED_BANNER_STYLE: Record<string, { bg: string; text: string; icon: string }> = {
  green: { bg: 'bg-[#eafaf0]', text: 'text-[#006622]', icon: 'text-[#00b42a]' },
  blue: { bg: 'bg-[#ebf3ff]', text: 'text-[#1456f0]', icon: 'text-[#1456f0]' },
  orange: { bg: 'bg-[#fff4e5]', text: 'text-[#b25e09]', icon: 'text-[#f57c00]' },
  red: { bg: 'bg-[#ffece8]', text: 'text-[#cb2634]', icon: 'text-[#f53f3f]' },
  carmine: { bg: 'bg-[#ffece8]', text: 'text-[#cb2634]', icon: 'text-[#f53f3f]' },
  purple: { bg: 'bg-[#f5ecff]', text: 'text-[#6728c4]', icon: 'text-[#722ed1]' },
  grey: { bg: 'bg-[#f2f3f5]', text: 'text-[#4e5969]', icon: 'text-[#86909c]' },
};

function renderProviderIcon(provider: string) {
  switch (provider) {
    case 'jira':
      return <Kanban className="h-3 w-3 shrink-0" />;
    case 'git':
      return <RiGitRepositoryLine className="h-3 w-3 shrink-0" />;
    case 'ci':
      return <Workflow className="h-3 w-3 shrink-0" />;
    case 'alert':
      return <AlertTriangle className="h-3 w-3 shrink-0" />;
    case 'agent':
      return <Bot className="h-3 w-3 shrink-0" />;
    default:
      return <Bell className="h-3 w-3 shrink-0" />;
  }
}

export const FeishuCardBubble: React.FC<FeishuCardBubbleProps> = ({
  card,
  standalone = false,
  currentChatIssueKey,
  onCardAction,
  onOpenTicketSession,
}) => {
  const [busyActionId, setBusyActionId] = useState<string | null>(null);
  const [confirmingActionId, setConfirmingActionId] = useState<string | null>(
    null
  );
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [expandedBlocks, setExpandedBlocks] = useState<Record<number, boolean>>(
    {}
  );

  const theme = HEADER_THEME_STYLES[card.header.theme] ?? HEADER_THEME_STYLES.blue;
  const widthClass = SIZE_WIDTH_CLASS[card.size ?? 'standard'];
  const resolved = card.cardStatus?.isResolved;

  const resolvedSource: CardSource | null = card.source
    ? card.source
    : card.jiraKey
    ? { provider: 'multica', label: `任务 · ${card.jiraKey}`, url: card.jiraUrl }
    : card.jiraUrl
    ? { provider: 'multica', label: 'Multica 协同', url: card.jiraUrl }
    : null;

  const handleCopy = (key: string, text: string) => {
    void navigator.clipboard?.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1500);
  };

  const handleActionClick = async (action: CardAction) => {
    if (action.actionKey === 'OPEN_JIRA' || action.actionKey === 'OPEN_URL' || action.url) {
      const target = action.url || card.jiraUrl || resolvedSource?.url;
      if (target) openJiraExternalUrl(target);
      return;
    }
    if (!onCardAction || resolved || busyActionId) return;

    if (action.confirmText && confirmingActionId !== action.id) {
      setConfirmingActionId(action.id);
      return;
    }

    setConfirmingActionId(null);
    setBusyActionId(action.id);
    try {
      await onCardAction(card.id, action);
    } finally {
      setBusyActionId(null);
    }
  };

  const renderElement = (el: CardElement, idx: number) => {
    switch (el.type) {
      case 'markdown': {
        if (!el.content) return null;
        const isExpanded = Boolean(expandedBlocks[idx]);
        const needsClamp = Boolean(el.maxLines && el.maxLines > 0);
        return (
          <div key={idx} className="space-y-1">
            <div
              style={
                needsClamp && !isExpanded
                  ? {
                      display: '-webkit-box',
                      WebkitLineClamp: el.maxLines,
                      WebkitBoxOrient: 'vertical',
                      overflow: 'hidden',
                    }
                  : undefined
              }
            >
              <MarkdownContent content={el.content} variant="card" />
            </div>
            {needsClamp && el.content.length > 90 && (
              <button
                type="button"
                onClick={() =>
                  setExpandedBlocks((prev) => ({ ...prev, [idx]: !isExpanded }))
                }
                className="text-[11px] text-[#3370ff] hover:underline cursor-pointer"
              >
                {isExpanded ? '收起' : '展开全文'}
              </button>
            )}
          </div>
        );
      }

      case 'fields': {
        if (!el.fields || el.fields.length === 0) return null;
        const colsClass =
          el.columns === 1
            ? 'grid-cols-1'
            : el.columns === 3
            ? 'grid-cols-3'
            : 'grid-cols-2';
        return (
          <div
            key={idx}
            className={`grid ${colsClass} gap-x-3 gap-y-2 rounded-[8px] bg-[#f7f8fa] px-3 py-2.5 text-[12px]`}
          >
            {el.fields.map((field, fIdx) => {
              const copyId = `field-${idx}-${fIdx}`;
              const toneClass = TONE_TEXT_CLASS[field.tone ?? 'default'];
              return (
                <div key={fIdx} className="min-w-0">
                  <div className="text-[10.5px] text-[#8f959e]">{field.label}</div>
                  <div className="flex items-center gap-1 min-w-0">
                    <div className={`truncate font-medium ${toneClass}`}>
                      {field.value}
                    </div>
                    {field.copyable && (
                      <button
                        type="button"
                        onClick={() => handleCopy(copyId, field.value)}
                        title="复制"
                        className="text-[#8f959e] hover:text-[#3370ff] shrink-0 cursor-pointer"
                      >
                        {copiedKey === copyId ? (
                          <Check className="h-3 w-3 text-[#00b42a]" />
                        ) : (
                          <Copy className="h-3 w-3" />
                        )}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        );
      }

      case 'metrics': {
        if (!el.metrics || el.metrics.length === 0) return null;
        const gridCols =
          el.metrics.length >= 4
            ? 'grid-cols-4'
            : el.metrics.length === 3
            ? 'grid-cols-3'
            : 'grid-cols-2';
        return (
          <div key={idx} className={`grid ${gridCols} gap-2`}>
            {el.metrics.map((m, mIdx) => {
              const toneClass = TONE_TEXT_CLASS[m.tone ?? 'default'];
              return (
                <div
                  key={mIdx}
                  className="rounded-[8px] bg-[#f7f8fa] px-2.5 py-2 min-w-0"
                >
                  <div className="text-[10.5px] text-[#8f959e] truncate">
                    {m.label}
                  </div>
                  <div className="flex items-baseline gap-1 mt-0.5">
                    <span
                      className={`text-[16px] font-semibold tabular-nums leading-tight ${toneClass}`}
                    >
                      {m.value}
                    </span>
                    {m.delta && (
                      <span className="text-[10px] text-[#8f959e] truncate">
                        {m.delta}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        );
      }

      case 'steps': {
        if (!el.steps || el.steps.length === 0) return null;
        return (
          <div
            key={idx}
            className="rounded-[8px] bg-[#f7f8fa] px-3 py-2.5 space-y-2"
          >
            {el.steps.map((step, sIdx) => (
              <div
                key={sIdx}
                className="flex items-start justify-between gap-2 text-[12px]"
              >
                <div className="flex items-start gap-2 min-w-0">
                  {step.status === 'success' ? (
                    <CheckCircle2 className="h-3.5 w-3.5 text-[#00b42a] shrink-0 mt-0.5" />
                  ) : step.status === 'running' ? (
                    <Loader2 className="h-3.5 w-3.5 text-[#3370ff] animate-spin shrink-0 mt-0.5" />
                  ) : step.status === 'failed' ? (
                    <XCircle className="h-3.5 w-3.5 text-[#f54a45] shrink-0 mt-0.5" />
                  ) : (
                    <span className="h-3.5 w-3.5 rounded-full border border-[#c9cdd4] shrink-0 mt-0.5" />
                  )}
                  <span className="text-[#1f2329] font-medium truncate">
                    {step.label}
                  </span>
                </div>
                {step.detail && (
                  <span className="text-[11px] text-[#8f959e] shrink-0">
                    {step.detail}
                  </span>
                )}
              </div>
            ))}
          </div>
        );
      }

      case 'code': {
        if (!el.content) return null;
        const copyId = `code-${idx}`;
        return (
          <div
            key={idx}
            className="overflow-hidden rounded-[8px] border border-black/[0.06] bg-[#f7f8fa]"
          >
            <div className="flex items-center justify-between px-2.5 py-1 border-b border-black/[0.05] text-[10.5px] text-[#8f959e]">
              <span className="font-mono uppercase">
                {el.language || 'log'}
              </span>
              <button
                type="button"
                onClick={() => handleCopy(copyId, el.content || '')}
                className="inline-flex items-center gap-1 hover:text-[#1f2329] cursor-pointer"
              >
                {copiedKey === copyId ? (
                  <>
                    <Check className="h-3 w-3 text-[#00b42a]" />
                    <span className="text-[#008026]">已复制</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3" />
                    <span>复制</span>
                  </>
                )}
              </button>
            </div>
            <pre className="max-h-36 overflow-y-auto px-2.5 py-2 font-mono text-[11px] leading-relaxed text-[#1f2329] whitespace-pre-wrap break-all">
              {el.content}
            </pre>
          </div>
        );
      }

      case 'collapsible': {
        if (!el.content) return null;
        const open = expandedBlocks[idx] ?? Boolean(el.defaultOpen);
        return (
          <div
            key={idx}
            className="rounded-[8px] bg-[#f7f8fa] px-2.5 py-2 text-[12px]"
          >
            <button
              type="button"
              onClick={() =>
                setExpandedBlocks((prev) => ({ ...prev, [idx]: !open }))
              }
              className="w-full flex items-center justify-between text-left font-medium text-[#4e5969] hover:text-[#1f2329] cursor-pointer"
            >
              <span>{el.title || '查看详情'}</span>
              {open ? (
                <ChevronDown className="h-3.5 w-3.5 text-[#8f959e]" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5 text-[#8f959e]" />
              )}
            </button>
            {open && (
              <div className="mt-2 pt-2 border-t border-black/[0.05]">
                <MarkdownContent content={el.content} variant="card" />
              </div>
            )}
          </div>
        );
      }

      case 'divider':
        return <div key={idx} className="h-[1px] bg-black/[0.05]" />;

      case 'note':
        return el.content ? (
          <div key={idx} className="text-[11px] text-[#8f959e]">
            {el.content}
          </div>
        ) : null;

      case 'context': {
        if (!el.items || el.items.length === 0) return null;
        return (
          <div
            key={idx}
            className="flex flex-wrap items-center gap-x-2 gap-y-0.5 pt-1 text-[11px] text-[#8f959e]"
          >
            {el.items.map((item, cIdx) => (
              <React.Fragment key={cIdx}>
                {cIdx > 0 && <span className="opacity-50">·</span>}
                <span>
                  {item.label}
                  {item.value ? ` ${item.value}` : ''}
                </span>
              </React.Fragment>
            ))}
          </div>
        );
      }

      case 'actions': {
        if (!el.actions || el.actions.length === 0) return null;
        return (
          <div
            key={idx}
            className="flex flex-wrap items-center gap-2 pt-2 border-t border-black/[0.05]"
          >
            {el.actions.map((action) => {
              const isExternal =
                action.actionKey === 'OPEN_JIRA' ||
                action.actionKey === 'OPEN_URL' ||
                Boolean(action.url);
              const isBusy = busyActionId === action.id;
              const isConfirming = confirmingActionId === action.id;
              const disabled = (!isExternal && resolved) || isBusy;

              let btnStyle =
                'bg-[#f5f6f7] hover:bg-[#eceef0] text-[#1f2329] border border-transparent';
              if (action.style === 'primary') {
                btnStyle =
                  'bg-[#3370ff] hover:bg-[#245bdb] text-white border border-transparent';
              } else if (action.style === 'danger') {
                btnStyle = isConfirming
                  ? 'bg-[#d83931] text-white border border-transparent'
                  : 'bg-white hover:bg-[#ffece8] text-[#d83931] border border-[#f54a45]/35';
              }

              return (
                <button
                  key={action.id}
                  type="button"
                  disabled={disabled}
                  onClick={() => handleActionClick(action)}
                  className={`inline-flex h-7 items-center gap-1 rounded-[6px] px-2.5 text-[12px] font-medium transition cursor-pointer disabled:cursor-not-allowed disabled:opacity-45 ${btnStyle}`}
                >
                  {isBusy && <Loader2 className="h-3 w-3 animate-spin" />}
                  <span>
                    {isConfirming ? action.confirmText : action.text}
                  </span>
                  {isExternal && (
                    <RiArrowRightUpLine className="h-3.5 w-3.5 opacity-75 shrink-0" />
                  )}
                </button>
              );
            })}
            {confirmingActionId && (
              <button
                type="button"
                onClick={() => setConfirmingActionId(null)}
                className="text-[11px] text-[#8f959e] hover:text-[#1f2329] cursor-pointer"
              >
                取消
              </button>
            )}
          </div>
        );
      }

      default:
        return null;
    }
  };

  return (
    <div
      className={`${
        standalone ? 'mt-1' : 'mt-2'
      } ${widthClass} max-w-full overflow-hidden rounded-[10px] border border-black/[0.06] bg-white shadow-[0_2px_8px_rgba(31,35,41,0.05)]`}
    >
      {/* Structured Header Strip */}
      <div
        className={`border-b px-3.5 py-2.5 space-y-1 ${theme.bg} ${theme.border}`}
      >
        {resolvedSource && (
          <div className="flex items-center justify-between gap-2">
            {resolvedSource.url ? (
              <button
                type="button"
                onClick={() => openJiraExternalUrl(resolvedSource.url!)}
                className={`inline-flex items-center gap-1 text-[10.5px] font-medium ${theme.accent} hover:underline cursor-pointer`}
              >
                {renderProviderIcon(resolvedSource.provider)}
                <span>{resolvedSource.label}</span>
              </button>
            ) : (
              <span
                className={`inline-flex items-center gap-1 text-[10.5px] font-medium ${theme.accent}`}
              >
                {renderProviderIcon(resolvedSource.provider)}
                <span>{resolvedSource.label}</span>
              </span>
            )}
            {card.jiraKey &&
              onOpenTicketSession &&
              card.jiraKey.toUpperCase() !==
                (currentChatIssueKey || '').toUpperCase() && (
                <button
                  type="button"
                  onClick={() => onOpenTicketSession(card.jiraKey!)}
                  title={`打开 ${card.jiraKey} 专属工单会话`}
                  className={`${UI_BADGE_BASE_CLASS} bg-white/90 hover:bg-white border border-black/[0.08] text-[#3370ff] cursor-pointer transition`}
                >
                  <MessageSquare className="h-3 w-3 shrink-0" />
                  <span>工单会话</span>
                </button>
              )}
          </div>
        )}

        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <div className={`text-[13px] font-semibold leading-snug ${theme.title}`}>
              {card.header.title}
            </div>
            {card.header.subtitle && (
              <div className="text-[11px] text-[#646a73] mt-0.5 truncate">
                {card.header.subtitle}
              </div>
            )}
          </div>
          {card.header.tag && (
            <UiBadge tone="custom" className={`${theme.tagBg} ${theme.tagText}`}>
              {card.header.tag}
            </UiBadge>
          )}
        </div>
      </div>

      {/* Body Elements */}
      <div className="space-y-2.5 px-3.5 py-3 text-[12.5px] text-[#1f2329]">
        {card.elements.map((el, idx) => renderElement(el, idx))}

        {resolved && (() => {
          const rStyle = RESOLVED_BANNER_STYLE[card.cardStatus?.resolvedTheme || card.header.theme || 'green'] || RESOLVED_BANNER_STYLE.green;
          return (
          <div className={`flex items-center justify-between gap-2 rounded-[6px] px-2.5 py-1.5 text-[11px] ${rStyle.bg} ${rStyle.text}`}>
            <div className="flex items-center gap-1.5 font-medium min-w-0">
              <CheckCircle2 className={`h-3.5 w-3.5 shrink-0 ${rStyle.icon}`} />
              <span className="truncate">
                {card.cardStatus?.resolvedText || '已处理'}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {card.jiraKey && card.jiraUrl && (
                <button
                  type="button"
                  onClick={() => openJiraExternalUrl(card.jiraUrl!)}
                  className="inline-flex items-center gap-0.5 font-mono font-semibold text-[#3370ff] hover:underline cursor-pointer"
                >
                  <span>{card.jiraKey}</span>
                  <RiArrowRightUpLine className="h-3 w-3 shrink-0" />
                </button>
              )}
              {card.cardStatus?.resolvedTime && (
                <span className="text-[10.5px] text-[#646a73]">
                  {card.cardStatus.resolvedTime}
                </span>
              )}
            </div>
          </div>
          );
        })()}
      </div>
    </div>
  );
};
