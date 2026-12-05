export type PreviewKind =
  | 'image'
  | 'pdf'
  | 'markdown'
  | 'csv'
  | 'json'
  | 'code'
  | 'text'
  | 'binary';

const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|bmp|ico)$/i;
const PDF_EXT_RE = /\.pdf$/i;
const MARKDOWN_EXT_RE = /\.(md|mdx|markdown)$/i;
const CSV_EXT_RE = /\.(csv|tsv)$/i;
const JSON_EXT_RE = /\.json$/i;
const CODE_EXT_RE =
  /\.(ts|tsx|js|jsx|mjs|cjs|py|go|rs|java|kt|swift|rb|php|c|cpp|cc|h|hpp|cs|sql|sh|bash|zsh|ps1|css|scss|less|html|htm|xml|svg|ya?ml|toml|ini|conf|prisma|graphql|gql|vue|svelte)$/i;
const TEXT_EXT_RE = /\.(txt|log|env|gitignore|dockerignore|editorconfig)$/i;
const TEXT_BASENAMES = new Set([
  'dockerfile',
  'makefile',
  'readme',
  'license',
  'changelog',
  '.gitignore',
  '.env',
]);

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '1 KB';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.max(1, Math.round(kb))} KB`;
  return `${(kb / 1024).toFixed(1)} MB`;
}

export function isImageFile(filename: string, mimeType?: string): boolean {
  const mime = (mimeType || '').toLowerCase();
  if (mime.startsWith('image/') && mime !== 'image/svg+xml') return true;
  return IMAGE_EXT_RE.test(filename);
}

/**
 * Classifies an attachment or repository file into an appropriate in-app preview mode.
 */
export function classifyPreviewFile(
  filename: string,
  mimeType?: string,
  forceBinary = false
): PreviewKind {
  if (forceBinary) {
    if (isImageFile(filename, mimeType)) return 'image';
    if (PDF_EXT_RE.test(filename) || mimeType?.toLowerCase() === 'application/pdf') {
      return 'pdf';
    }
    return 'binary';
  }

  const lowerName = filename.trim().toLowerCase();
  const baseName = lowerName.split('/').pop() || lowerName;
  const mime = (mimeType || '').toLowerCase();

  if (isImageFile(lowerName, mime)) return 'image';
  if (PDF_EXT_RE.test(lowerName) || mime === 'application/pdf') return 'pdf';
  if (
    MARKDOWN_EXT_RE.test(lowerName) ||
    mime === 'text/markdown' ||
    mime === 'text/x-markdown'
  ) {
    return 'markdown';
  }
  if (
    CSV_EXT_RE.test(lowerName) ||
    mime === 'text/csv' ||
    mime === 'text/tab-separated-values'
  ) {
    return 'csv';
  }
  if (JSON_EXT_RE.test(lowerName) || mime === 'application/json') return 'json';
  if (CODE_EXT_RE.test(lowerName)) return 'code';
  if (
    TEXT_EXT_RE.test(lowerName) ||
    TEXT_BASENAMES.has(baseName) ||
    mime.startsWith('text/')
  ) {
    return 'text';
  }
  return 'binary';
}

/**
 * Formats JSON strings cleanly while preserving original text if invalid JSON.
 */
export function formatJsonSafely(raw: string): {
  formatted: string;
  valid: boolean;
} {
  try {
    const parsed = JSON.parse(raw);
    return {
      formatted: JSON.stringify(parsed, null, 2),
      valid: true,
    };
  } catch {
    return { formatted: raw, valid: false };
  }
}

/**
 * Parses CSV or TSV content (supporting RFC 4180 quoted fields and escaped quotes) into rows of strings.
 */
export function parseDelimitedTable(
  raw: string,
  delimiter: ',' | '\t' = ','
): { headers: string[]; rows: string[][] } {
  const normalized = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trimEnd();
  if (!normalized) return { headers: [], rows: [] };

  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized[i];
    if (inQuotes) {
      if (ch === '"' && normalized[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\n') {
      row.push(cell.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  row.push(cell.trim());
  if (row.some((c) => c.length > 0)) rows.push(row);
  if (rows.length === 0) return { headers: [], rows: [] };

  const headers = rows[0];
  const colCount = headers.length;
  const bodyRows = rows.slice(1).map((r) => {
    if (r.length === colCount) return r;
    if (r.length > colCount) return r.slice(0, colCount);
    return [...r, ...Array(colCount - r.length).fill('')];
  });

  return { headers, rows: bodyRows };
}
