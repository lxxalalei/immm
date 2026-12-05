import React, { useMemo, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import {
  parseInlineTokens,
  parseMarkdownBlocks,
  type InlineToken,
  type MarkdownBlock,
  type TableAlignment,
} from '../utils/markdownParser';
import { openJiraExternalUrl } from '../services/jiraBridge';

export type MarkdownVariant = 'bubble' | 'card' | 'thread';

interface MarkdownContentProps {
  content: string;
  variant?: MarkdownVariant;
  trailingCursor?: boolean;
  className?: string;
  style?: React.CSSProperties;
}

const ALIGN_CLASS: Record<Exclude<TableAlignment, null>, string> = {
  left: 'text-left',
  center: 'text-center',
  right: 'text-right',
};

const STREAM_CURSOR = (
  <span
    aria-hidden="true"
    className="inline-block w-[2px] h-[14px] bg-[#3370ff] align-middle ml-1 animate-pulse"
  />
);

const CodeBlockView: React.FC<{
  language: string;
  code: string;
  variant: MarkdownVariant;
}> = ({ language, code, variant }) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    void navigator.clipboard?.writeText(code);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="my-1.5 overflow-hidden rounded-[8px] border border-[#dee0e3] bg-[#f8f9fb]">
      <div className="flex h-7 items-center justify-between border-b border-[#e5e6eb] bg-[#f2f3f5]/80 px-2.5 text-[11px] text-[#646a73]">
        <span className="font-mono lowercase truncate">
          {language || 'code'}
        </span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] text-[#646a73] hover:bg-black/[0.05] hover:text-[#1f2329] cursor-pointer"
        >
          {copied ? (
            <>
              <Check className="h-3 w-3 text-[#00a870]" />
              <span className="text-[#00a870]">已复制</span>
            </>
          ) : (
            <>
              <Copy className="h-3 w-3" />
              <span>复制</span>
            </>
          )}
        </button>
      </div>
      <pre
        className={`m-0 overflow-x-auto p-2.5 font-mono leading-[1.55] text-[#1f2329] ${
          variant === 'card' ? 'text-[11px]' : 'text-[12px]'
        }`}
      >
        <code>{code}</code>
      </pre>
    </div>
  );
};

const InlineTokenList: React.FC<{
  tokens: InlineToken[];
  variant: MarkdownVariant;
}> = ({ tokens, variant }) => {
  return (
    <>
      {tokens.map((token, idx) => {
        switch (token.type) {
          case 'text':
            return <React.Fragment key={idx}>{token.value}</React.Fragment>;
          case 'code':
            return (
              <code
                key={idx}
                className={`mx-0.5 rounded bg-black/[0.06] px-1 py-0.2 font-mono text-[#1f2329] ${
                  variant === 'card' ? 'text-[11px] text-[#3370ff]' : 'text-[12px]'
                }`}
              >
                {token.value}
              </code>
            );
          case 'strong':
            return (
              <strong key={idx} className="font-semibold text-[#1f2329]">
                <InlineTokenList tokens={token.children} variant={variant} />
              </strong>
            );
          case 'em':
            return (
              <em key={idx} className="italic">
                <InlineTokenList tokens={token.children} variant={variant} />
              </em>
            );
          case 'del':
            return (
              <del key={idx} className="line-through text-[#8f959e]">
                <InlineTokenList tokens={token.children} variant={variant} />
              </del>
            );
          case 'mention':
            return (
              <span key={idx} className="font-medium text-[#3370ff]">
                {token.value}
              </span>
            );
          case 'link': {
            const isExternal =
              token.href.startsWith('http://') ||
              token.href.startsWith('https://');
            return (
              <a
                key={idx}
                href={token.href}
                target={isExternal ? '_blank' : undefined}
                rel={isExternal ? 'noopener noreferrer' : undefined}
                onClick={(e) => {
                  const electronApi = (
                    window as unknown as {
                      electronAPI?: { openExternal?: (u: string) => void };
                    }
                  ).electronAPI;
                  if (isExternal && electronApi?.openExternal) {
                    e.preventDefault();
                    openJiraExternalUrl(token.href);
                  }
                }}
                className="text-[#3370ff] underline decoration-[#3370ff]/40 underline-offset-2 hover:decoration-[#3370ff] break-all"
              >
                <InlineTokenList tokens={token.label} variant={variant} />
              </a>
            );
          }
          default:
            return null;
        }
      })}
    </>
  );
};

const InlineText: React.FC<{
  text: string;
  variant: MarkdownVariant;
  trailingCursor?: boolean;
}> = ({ text, variant, trailingCursor }) => {
  const tokens = useMemo(() => parseInlineTokens(text), [text]);
  return (
    <>
      <InlineTokenList tokens={tokens} variant={variant} />
      {trailingCursor ? STREAM_CURSOR : null}
    </>
  );
};

const MarkdownBlockList: React.FC<{
  blocks: MarkdownBlock[];
  variant: MarkdownVariant;
  trailingCursor?: boolean;
}> = ({ blocks, variant, trailingCursor }) => {
  return (
    <>
      {blocks.map((block, idx) => {
        const showCursorHere = Boolean(trailingCursor) && idx === blocks.length - 1;
        return (
          <MarkdownBlockView
            key={idx}
            block={block}
            variant={variant}
            trailingCursor={showCursorHere}
          />
        );
      })}
    </>
  );
};

const MarkdownBlockView: React.FC<{
  block: MarkdownBlock;
  variant: MarkdownVariant;
  trailingCursor?: boolean;
}> = ({ block, variant, trailingCursor }) => {
  switch (block.type) {
    case 'heading': {
      const sizeClass =
        variant === 'card'
          ? 'text-[13px] font-semibold text-[#1f2329] mt-2 first:mt-0 mb-1'
          : block.level === 1
          ? 'text-[15.5px] font-semibold text-[#1f2329] mt-2.5 first:mt-0 mb-1'
          : block.level === 2
          ? 'text-[14.5px] font-semibold text-[#1f2329] mt-2.5 first:mt-0 mb-1'
          : 'text-[13.5px] font-semibold text-[#1f2329] mt-2 first:mt-0 mb-0.5';
      return (
        <div role="heading" aria-level={block.level} className={sizeClass}>
          <InlineText
            text={block.content}
            variant={variant}
            trailingCursor={trailingCursor}
          />
        </div>
      );
    }

    case 'code':
      return (
        <div>
          <CodeBlockView
            language={block.language}
            code={block.code}
            variant={variant}
          />
          {trailingCursor ? STREAM_CURSOR : null}
        </div>
      );

    case 'hr':
      return <hr className="my-2 border-t border-black/[0.08]" />;

    case 'blockquote':
      return (
        <blockquote className="my-1.5 rounded-r-[6px] border-l-[3px] border-[#3370ff]/45 bg-[#f7f8fa] px-3 py-1.5 text-[#4e5969] space-y-1">
          <MarkdownBlockList
            blocks={block.blocks}
            variant={variant}
            trailingCursor={trailingCursor}
          />
        </blockquote>
      );

    case 'table':
      return (
        <div className="my-2 overflow-x-auto rounded-[8px] border border-[#dee0e3] bg-white">
          <table className="w-full border-collapse text-left text-[12px]">
            <thead className="border-b border-[#dee0e3] bg-[#f5f6f7]">
              <tr>
                {block.headers.map((header, colIdx) => {
                  const align = block.alignments[colIdx];
                  return (
                    <th
                      key={colIdx}
                      className={`px-2.5 py-1.5 font-semibold text-[#1f2329] whitespace-nowrap ${
                        align ? ALIGN_CLASS[align] : 'text-left'
                      }`}
                    >
                      <InlineText text={header} variant={variant} />
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#eff0f1]">
              {block.rows.map((row, rowIdx) => (
                <tr key={rowIdx} className="hover:bg-[#f9fafb]">
                  {row.map((cell, colIdx) => {
                    const align = block.alignments[colIdx];
                    const isLastCell =
                      Boolean(trailingCursor) &&
                      rowIdx === block.rows.length - 1 &&
                      colIdx === row.length - 1;
                    return (
                      <td
                        key={colIdx}
                        className={`min-w-[64px] max-w-[260px] px-2.5 py-1.5 align-top text-[#1f2329] break-words ${
                          align ? ALIGN_CLASS[align] : 'text-left'
                        }`}
                      >
                        <InlineText
                          text={cell}
                          variant={variant}
                          trailingCursor={isLastCell}
                        />
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );

    case 'list': {
      const ListTag = block.ordered ? 'ol' : 'ul';
      const hasTasks = block.items.some((it) => it.checked !== undefined);
      return (
        <ListTag
          start={block.ordered ? block.start : undefined}
          className={`my-1 space-y-1 ${
            hasTasks
              ? 'list-none pl-1'
              : block.ordered
              ? 'list-decimal pl-5'
              : 'list-disc pl-5'
          }`}
        >
          {block.items.map((item, idx) => {
            const isLastItem = Boolean(trailingCursor) && idx === block.items.length - 1;
            const hasChildren = Boolean(item.children && item.children.length > 0);
            return (
              <li key={idx} className="leading-[1.55]">
                <div className={item.checked !== undefined ? 'flex items-start gap-1.5' : ''}>
                  {item.checked !== undefined && (
                    <span
                      aria-hidden="true"
                      className={`mt-1 inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[3px] border text-[9px] ${
                        item.checked
                          ? 'border-[#3370ff] bg-[#3370ff] text-white'
                          : 'border-[#c9cdd4] bg-white text-transparent'
                      }`}
                    >
                      ✓
                    </span>
                  )}
                  <span className="min-w-0">
                    <InlineText
                      text={item.content}
                      variant={variant}
                      trailingCursor={isLastItem && !hasChildren}
                    />
                  </span>
                </div>
                {hasChildren && (
                  <div className="mt-1 space-y-1">
                    <MarkdownBlockList
                      blocks={item.children!}
                      variant={variant}
                      trailingCursor={isLastItem}
                    />
                  </div>
                )}
              </li>
            );
          })}
        </ListTag>
      );
    }

    case 'paragraph':
      return (
        <p className="m-0 break-words leading-[1.6]">
          {block.lines.map((line, lineIdx) => {
            const isLastLine =
              Boolean(trailingCursor) && lineIdx === block.lines.length - 1;
            return (
              <React.Fragment key={lineIdx}>
                {lineIdx > 0 && <br />}
                <InlineText
                  text={line}
                  variant={variant}
                  trailingCursor={isLastLine}
                />
              </React.Fragment>
            );
          })}
        </p>
      );

    default:
      return null;
  }
};

/**
 * Safe React-native GFM Markdown renderer for HXIM bubbles, live streaming replies, thread drawers, and Feishu cards.
 */
export const MarkdownContent: React.FC<MarkdownContentProps> = ({
  content,
  variant = 'bubble',
  trailingCursor = false,
  className = '',
  style,
}) => {
  const blocks = useMemo(() => parseMarkdownBlocks(content), [content]);
  const spacingClass =
    variant === 'bubble'
      ? 'space-y-1.5 text-[13.5px] text-[#1f2329]'
      : variant === 'thread'
      ? 'space-y-1 text-[12px] text-[#4e5969]'
      : 'space-y-1 text-[12.5px] text-[#4e5969]';

  return (
    <div className={`${spacingClass} ${className}`.trim()} style={style}>
      <MarkdownBlockList
        blocks={blocks}
        variant={variant}
        trailingCursor={trailingCursor}
      />
    </div>
  );
};
