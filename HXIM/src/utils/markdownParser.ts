export type TableAlignment = 'left' | 'center' | 'right' | null;

export type InlineToken =
  | { type: 'text'; value: string }
  | { type: 'code'; value: string }
  | { type: 'link'; label: InlineToken[]; href: string }
  | { type: 'strong'; children: InlineToken[] }
  | { type: 'em'; children: InlineToken[] }
  | { type: 'del'; children: InlineToken[] }
  | { type: 'mention'; value: string };

export interface MarkdownListItem {
  content: string;
  checked?: boolean;
  children?: MarkdownBlock[];
}

export type MarkdownBlock =
  | { type: 'heading'; level: 1 | 2 | 3 | 4 | 5 | 6; content: string }
  | { type: 'code'; language: string; code: string; closed: boolean }
  | {
      type: 'table';
      headers: string[];
      alignments: TableAlignment[];
      rows: string[][];
    }
  | { type: 'blockquote'; blocks: MarkdownBlock[] }
  | {
      type: 'list';
      ordered: boolean;
      start: number;
      items: MarkdownListItem[];
    }
  | { type: 'hr' }
  | { type: 'paragraph'; lines: string[] };

const FENCE_RE = /^\s{0,3}(`{3,}|~{3,})\s*([a-zA-Z0-9_+#.-]*)\s*$/;
const HR_RE = /^\s{0,3}(?:(\*\s*){3,}|(-\s*){3,}|(_\s*){3,})$/;
const HEADING_RE = /^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/;
const BLOCKQUOTE_RE = /^\s{0,3}>\s?(.*)$/;
const UL_RE = /^([ ]*)([-*+])\s+(.*)$/;
const OL_RE = /^([ ]*)(\d{1,9})[.)]\s+(.*)$/;
const TASK_RE = /^\[([ xX])\]\s+(.*)$/;

/**
 * Sanitizes Markdown link destinations so only safe HTTP(S), mailto, and relative paths render as clickable links.
 */
export function sanitizeMarkdownHref(rawHref: string): string | null {
  const trimmed = rawHref.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (
      parsed.protocol === 'http:' ||
      parsed.protocol === 'https:' ||
      parsed.protocol === 'mailto:'
    ) {
      return trimmed;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Splits a GFM pipe table row on unescaped `|` characters and unescapes `\|`.
 */
export function splitTableRow(line: string): string[] {
  const trimmed = line.trim();
  const cells: string[] = [];
  let current = '';
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i];
    if (ch === '\\' && trimmed[i + 1] === '|') {
      current += '|';
      i += 1;
      continue;
    }
    if (ch === '|') {
      cells.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  cells.push(current.trim());

  if (trimmed.startsWith('|') && cells.length > 0 && cells[0] === '') {
    cells.shift();
  }
  if (trimmed.endsWith('|') && cells.length > 0 && cells[cells.length - 1] === '') {
    cells.pop();
  }
  return cells;
}

export function parseTableDelimiter(line: string): TableAlignment[] | null {
  if (!line.includes('|')) return null;
  const cells = splitTableRow(line);
  if (cells.length === 0) return null;
  const alignments: TableAlignment[] = [];
  for (const cell of cells) {
    if (!/^:?-{1,}:?$/.test(cell)) {
      return null;
    }
    const left = cell.startsWith(':');
    const right = cell.endsWith(':');
    if (left && right) alignments.push('center');
    else if (right) alignments.push('right');
    else if (left) alignments.push('left');
    else alignments.push(null);
  }
  return alignments;
}

function startsBlockBoundary(lines: string[], idx: number): boolean {
  const line = lines[idx];
  if (!line.trim()) return true;
  if (FENCE_RE.test(line)) return true;
  if (HR_RE.test(line)) return true;
  if (HEADING_RE.test(line)) return true;
  if (BLOCKQUOTE_RE.test(line)) return true;
  if (UL_RE.test(line) || OL_RE.test(line)) return true;
  if (
    line.includes('|') &&
    idx + 1 < lines.length &&
    parseTableDelimiter(lines[idx + 1]) !== null
  ) {
    return true;
  }
  return false;
}

function normalizeTableRow(cells: string[], targetCols: number): string[] {
  if (cells.length === targetCols) return cells;
  if (cells.length > targetCols) return cells.slice(0, targetCols);
  return [...cells, ...Array(targetCols - cells.length).fill('')];
}

function parseListBlock(
  lines: string[],
  startIdx: number
): { block: MarkdownBlock; nextIdx: number } {
  const firstUl = lines[startIdx].match(UL_RE);
  const firstOl = lines[startIdx].match(OL_RE);
  const ordered = Boolean(firstOl);
  const baseIndent = (firstUl?.[1] ?? firstOl?.[1] ?? '').length;
  const startNum = firstOl ? Number.parseInt(firstOl[2], 10) : 1;
  const items: MarkdownListItem[] = [];
  let i = startIdx;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      // Allow a single blank line inside a multi-paragraph list if the next line continues this list
      let peek = i + 1;
      while (peek < lines.length && !lines[peek].trim()) peek += 1;
      if (peek >= lines.length) break;
      const nextMatch = ordered
        ? lines[peek].match(OL_RE)
        : lines[peek].match(UL_RE);
      if (!nextMatch || nextMatch[1].length !== baseIndent) break;
      i = peek;
      continue;
    }

    const sameUl = line.match(UL_RE);
    const sameOl = line.match(OL_RE);
    const activeMatch = ordered ? sameOl : sameUl;
    if (!activeMatch || activeMatch[1].length !== baseIndent) {
      break;
    }

    let rawContent = ordered ? activeMatch[3] : activeMatch[3];
    let checked: boolean | undefined;
    if (!ordered) {
      const taskMatch = rawContent.match(TASK_RE);
      if (taskMatch) {
        checked = taskMatch[1].toLowerCase() === 'x';
        rawContent = taskMatch[2];
      }
    }

    i += 1;
    const childLines: string[] = [];
    while (i < lines.length) {
      const subLine = lines[i];
      if (!subLine.trim()) {
        // Keep blank line only if nested content follows
        let peek = i + 1;
        while (peek < lines.length && !lines[peek].trim()) peek += 1;
        if (peek < lines.length) {
          const nextIndent = lines[peek].match(/^([ ]*)/)?.[1].length ?? 0;
          if (nextIndent > baseIndent) {
            childLines.push('');
            i += 1;
            continue;
          }
        }
        break;
      }

      if (
        FENCE_RE.test(subLine) ||
        HR_RE.test(subLine) ||
        HEADING_RE.test(subLine) ||
        BLOCKQUOTE_RE.test(subLine)
      ) {
        break;
      }

      const subIndent = subLine.match(/^([ ]*)/)?.[1].length ?? 0;
      const isSiblingSameList = ordered
        ? Boolean(subLine.match(OL_RE)?.[1].length === baseIndent)
        : Boolean(subLine.match(UL_RE)?.[1].length === baseIndent);
      const isOtherListAtBase = ordered
        ? Boolean(subLine.match(UL_RE)?.[1].length === baseIndent)
        : Boolean(subLine.match(OL_RE)?.[1].length === baseIndent);

      if (isSiblingSameList || isOtherListAtBase) break;
      if (subIndent <= baseIndent) break;

      childLines.push(subLine);
      i += 1;
    }

    let children: MarkdownBlock[] | undefined;
    if (childLines.length > 0) {
      const minChildIndent = childLines
        .filter((l) => l.trim().length > 0)
        .reduce(
          (min, l) => Math.min(min, l.match(/^([ ]*)/)?.[1].length ?? min),
          Infinity
        );
      const stripCount = Number.isFinite(minChildIndent) ? minChildIndent : 2;
      const dedented = childLines
        .map((l) => (l.length >= stripCount ? l.slice(stripCount) : l))
        .join('\n');
      children = parseMarkdownBlocks(dedented);
    }

    items.push({
      content: rawContent,
      ...(checked !== undefined ? { checked } : {}),
      ...(children && children.length > 0 ? { children } : {}),
    });
  }

  return {
    block: { type: 'list', ordered, start: startNum, items },
    nextIdx: i,
  };
}

/**
 * Parses GFM Markdown text into structured blocks (headings, pipe tables, code fences, blockquotes, lists, rules, paragraphs).
 * Gracefully handles unclosed fences or partial lines during live LLM streaming.
 */
export function parseMarkdownBlocks(input: string): MarkdownBlock[] {
  const normalized = input.replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');
  const blocks: MarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (!line.trim()) {
      i += 1;
      continue;
    }

    // 1. Fenced code block
    const fenceMatch = line.match(FENCE_RE);
    if (fenceMatch) {
      const fenceMarker = fenceMatch[1];
      const fenceChar = fenceMarker[0];
      const minLen = fenceMarker.length;
      const language = (fenceMatch[2] || '').trim();
      const codeLines: string[] = [];
      let closed = false;
      i += 1;

      while (i < lines.length) {
        const closeLine = lines[i].trim();
        if (
          closeLine.length >= minLen &&
          closeLine.split('').every((c) => c === fenceChar)
        ) {
          closed = true;
          i += 1;
          break;
        }
        codeLines.push(lines[i]);
        i += 1;
      }

      blocks.push({
        type: 'code',
        language,
        code: codeLines.join('\n'),
        closed,
      });
      continue;
    }

    // 2. Horizontal rule (check before unordered list)
    if (HR_RE.test(line)) {
      blocks.push({ type: 'hr' });
      i += 1;
      continue;
    }

    // 3. Heading
    const headingMatch = line.match(HEADING_RE);
    if (headingMatch) {
      blocks.push({
        type: 'heading',
        level: headingMatch[1].length as 1 | 2 | 3 | 4 | 5 | 6,
        content: headingMatch[2].trim(),
      });
      i += 1;
      continue;
    }

    // 4. GFM Pipe Table
    if (line.includes('|') && i + 1 < lines.length) {
      const alignments = parseTableDelimiter(lines[i + 1]);
      if (alignments) {
        const headers = splitTableRow(line);
        const colCount = Math.max(headers.length, alignments.length);
        const normalizedHeaders = normalizeTableRow(headers, colCount);
        const normalizedAligns =
          alignments.length >= colCount
            ? alignments.slice(0, colCount)
            : [
                ...alignments,
                ...Array<TableAlignment>(colCount - alignments.length).fill(null),
              ];
        const rows: string[][] = [];
        i += 2;

        while (i < lines.length) {
          const rowLine = lines[i];
          if (
            !rowLine.trim() ||
            !rowLine.includes('|') ||
            FENCE_RE.test(rowLine) ||
            HR_RE.test(rowLine) ||
            HEADING_RE.test(rowLine) ||
            BLOCKQUOTE_RE.test(rowLine)
          ) {
            break;
          }
          rows.push(normalizeTableRow(splitTableRow(rowLine), colCount));
          i += 1;
        }

        blocks.push({
          type: 'table',
          headers: normalizedHeaders,
          alignments: normalizedAligns,
          rows,
        });
        continue;
      }
    }

    // 5. Blockquote
    if (BLOCKQUOTE_RE.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length) {
        const qMatch = lines[i].match(BLOCKQUOTE_RE);
        if (!qMatch) break;
        quoteLines.push(qMatch[1]);
        i += 1;
      }
      blocks.push({
        type: 'blockquote',
        blocks: parseMarkdownBlocks(quoteLines.join('\n')),
      });
      continue;
    }

    // 6. Ordered / Unordered / Task List
    if (UL_RE.test(line) || OL_RE.test(line)) {
      const { block, nextIdx } = parseListBlock(lines, i);
      blocks.push(block);
      i = nextIdx;
      continue;
    }

    // 7. Paragraph
    const paraLines: string[] = [line];
    i += 1;
    while (i < lines.length && !startsBlockBoundary(lines, i)) {
      paraLines.push(lines[i]);
      i += 1;
    }
    blocks.push({ type: 'paragraph', lines: paraLines });
  }

  return blocks;
}

function isWordChar(ch: string | undefined): boolean {
  return Boolean(ch && /[a-zA-Z0-9_]/.test(ch));
}

function isEscapeTarget(ch: string | undefined): boolean {
  return Boolean(ch && /[*_`[\]()~|\\#+-]/.test(ch));
}

function findClosingMarker(
  text: string,
  fromIdx: number,
  marker: string,
  requireBoundaryAfter = false
): number {
  let idx = text.indexOf(marker, fromIdx);
  while (idx !== -1) {
    if (text[idx - 1] !== '\\') {
      const prevChar = text[idx - 1];
      const nextChar = text[idx + marker.length];
      const okBefore = prevChar !== undefined && !/\s/.test(prevChar);
      const okAfter = !requireBoundaryAfter || !isWordChar(nextChar);
      if (okBefore && okAfter) return idx;
    }
    idx = text.indexOf(marker, idx + 1);
  }
  return -1;
}

function findMatchingBracket(text: string, openIdx: number): number {
  let depth = 0;
  for (let i = openIdx; i < text.length; i += 1) {
    if (text[i] === '\\') {
      i += 1;
      continue;
    }
    if (text[i] === '[') depth += 1;
    else if (text[i] === ']') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function parseLinkDestination(
  text: string,
  openParenIdx: number
): { url: string; closeIdx: number } | null {
  let depth = 0;
  for (let i = openParenIdx + 1; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '\\') {
      i += 1;
      continue;
    }
    if (ch === '(') {
      depth += 1;
    } else if (ch === ')') {
      if (depth === 0) {
        const rawInner = text.slice(openParenIdx + 1, i).trim();
        // Strip optional title suffix e.g. `https://... "title"`
        const spaceTitleIdx = rawInner.search(/\s+["']/);
        const url = (
          spaceTitleIdx >= 0 ? rawInner.slice(0, spaceTitleIdx) : rawInner
        ).replace(/^<|>$/g, '');
        return { url, closeIdx: i };
      }
      depth -= 1;
    } else if (ch === '\n') {
      return null;
    }
  }
  return null;
}

function pushText(tokens: InlineToken[], value: string) {
  if (!value) return;
  const last = tokens[tokens.length - 1];
  if (last && last.type === 'text') {
    last.value += value;
  } else {
    tokens.push({ type: 'text', value });
  }
}

/**
 * Parses inline Markdown tokens (inline code, links, autolinks, bold, italic, strikethrough, and `@mentions`)
 * while leaving snake_case identifiers and email addresses untouched.
 */
export function parseInlineTokens(text: string, depth = 0): InlineToken[] {
  const tokens: InlineToken[] = [];
  if (!text) return tokens;
  if (depth > 4) {
    return [{ type: 'text', value: text }];
  }

  let i = 0;
  while (i < text.length) {
    const ch = text[i];

    // Escaped character
    if (ch === '\\' && isEscapeTarget(text[i + 1])) {
      pushText(tokens, text[i + 1]);
      i += 2;
      continue;
    }

    // Inline code span (single or multi-backtick)
    if (ch === '`') {
      let tickLen = 1;
      while (text[i + tickLen] === '`') tickLen += 1;
      const opener = '`'.repeat(tickLen);
      let closeIdx = text.indexOf(opener, i + tickLen);
      while (
        closeIdx !== -1 &&
        (text[closeIdx - 1] === '`' || text[closeIdx + tickLen] === '`')
      ) {
        closeIdx = text.indexOf(opener, closeIdx + 1);
      }
      if (closeIdx !== -1) {
        const inner = text.slice(i + tickLen, closeIdx);
        tokens.push({
          type: 'code',
          value:
            inner.startsWith(' ') && inner.endsWith(' ') && inner.trim()
              ? inner.slice(1, -1)
              : inner,
        });
        i = closeIdx + tickLen;
        continue;
      }
      pushText(tokens, opener);
      i += tickLen;
      continue;
    }

    // Markdown link [label](url)
    if (ch === '[') {
      const closeBracket = findMatchingBracket(text, i);
      if (closeBracket !== -1 && text[closeBracket + 1] === '(') {
        const dest = parseLinkDestination(text, closeBracket + 1);
        if (dest) {
          const safeHref = sanitizeMarkdownHref(dest.url);
          const rawLabel = text.slice(i + 1, closeBracket);
          if (safeHref) {
            tokens.push({
              type: 'link',
              label: parseInlineTokens(rawLabel, depth + 1),
              href: safeHref,
            });
            i = dest.closeIdx + 1;
            continue;
          }
        }
      }
    }

    // Bold+Italic ***text***
    if (text.startsWith('***', i) && text[i + 3] && !/\s/.test(text[i + 3])) {
      const closeIdx = findClosingMarker(text, i + 3, '***');
      if (closeIdx !== -1) {
        tokens.push({
          type: 'strong',
          children: [
            {
              type: 'em',
              children: parseInlineTokens(text.slice(i + 3, closeIdx), depth + 1),
            },
          ],
        });
        i = closeIdx + 3;
        continue;
      }
    }

    // Bold **text**
    if (text.startsWith('**', i) && text[i + 2] && !/\s/.test(text[i + 2])) {
      const closeIdx = findClosingMarker(text, i + 2, '**');
      if (closeIdx !== -1) {
        tokens.push({
          type: 'strong',
          children: parseInlineTokens(text.slice(i + 2, closeIdx), depth + 1),
        });
        i = closeIdx + 2;
        continue;
      }
    }

    // Bold __text__ (boundary-guarded)
    if (
      text.startsWith('__', i) &&
      !isWordChar(text[i - 1]) &&
      text[i + 2] &&
      !/\s/.test(text[i + 2])
    ) {
      const closeIdx = findClosingMarker(text, i + 2, '__', true);
      if (closeIdx !== -1) {
        tokens.push({
          type: 'strong',
          children: parseInlineTokens(text.slice(i + 2, closeIdx), depth + 1),
        });
        i = closeIdx + 2;
        continue;
      }
    }

    // Strikethrough ~~text~~
    if (text.startsWith('~~', i) && text[i + 2] && !/\s/.test(text[i + 2])) {
      const closeIdx = findClosingMarker(text, i + 2, '~~');
      if (closeIdx !== -1) {
        tokens.push({
          type: 'del',
          children: parseInlineTokens(text.slice(i + 2, closeIdx), depth + 1),
        });
        i = closeIdx + 2;
        continue;
      }
    }

    // Italic *text*
    if (
      ch === '*' &&
      text[i + 1] !== '*' &&
      text[i + 1] &&
      !/\s/.test(text[i + 1])
    ) {
      const closeIdx = findClosingMarker(text, i + 1, '*');
      if (closeIdx !== -1 && text[closeIdx + 1] !== '*') {
        tokens.push({
          type: 'em',
          children: parseInlineTokens(text.slice(i + 1, closeIdx), depth + 1),
        });
        i = closeIdx + 1;
        continue;
      }
    }

    // Italic _text_ (boundary-guarded so snake_case like query_jira_issues stays intact)
    if (
      ch === '_' &&
      !isWordChar(text[i - 1]) &&
      text[i + 1] !== '_' &&
      text[i + 1] &&
      !/\s/.test(text[i + 1])
    ) {
      const closeIdx = findClosingMarker(text, i + 1, '_', true);
      if (closeIdx !== -1) {
        tokens.push({
          type: 'em',
          children: parseInlineTokens(text.slice(i + 1, closeIdx), depth + 1),
        });
        i = closeIdx + 1;
        continue;
      }
    }

    // Bare HTTP(S) autolink
    if (
      (text.startsWith('https://', i) || text.startsWith('http://', i)) &&
      (i === 0 || /[\s(>[\]：:，]/.test(text[i - 1]))
    ) {
      const rest = text.slice(i);
      const urlMatch = rest.match(/^https?:\/\/[^\s<>\]"']+[^\s<>\]"'.,;:!?)]/);
      if (urlMatch) {
        const href = sanitizeMarkdownHref(urlMatch[0]);
        if (href) {
          tokens.push({
            type: 'link',
            label: [{ type: 'text', value: urlMatch[0] }],
            href,
          });
          i += urlMatch[0].length;
          continue;
        }
      }
    }

    // @mention highlight (skip email addresses like dev@company.com)
    if (ch === '@' && !isWordChar(text[i - 1])) {
      const mentionMatch = text
        .slice(i)
        .match(/^@([^\s<>,;:!?()[\]{}"'`，。！？；：、」』）】]+)/);
      if (mentionMatch) {
        tokens.push({ type: 'mention', value: mentionMatch[0] });
        i += mentionMatch[0].length;
        continue;
      }
    }

    pushText(tokens, ch);
    i += 1;
  }

  return tokens;
}
