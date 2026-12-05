import React from 'react';
import {
  Audio,
  BracketsYellow,
  CodeBlue,
  CodeOrange,
  CodeRed,
  Compressed,
  Csv,
  Database,
  Docker,
  Document,
  Drawio,
  Gif,
  Git,
  Go,
  Image,
  Java,
  Js,
  Markdown,
  Notebook,
  PDF,
  Python,
  Reactjs,
  Reactts,
  Rust,
  SVG,
  Shell,
  Text,
  TypeScript,
  Video,
  XML,
  Yaml,
} from '@react-symbols/icons/files';
import { Folder, FolderOpen } from '@react-symbols/icons/folders';
import type { PreviewKind } from '../utils/filePreview';

type SymbolIconComp = React.ComponentType<React.SVGProps<SVGSVGElement>>;

const EXTENSION_ICON_MAP: Record<string, SymbolIconComp> = {
  md: Markdown,
  mdx: Markdown,
  markdown: Markdown,
  pdf: PDF,
  png: Image,
  jpg: Image,
  jpeg: Image,
  webp: Image,
  ico: Image,
  bmp: Image,
  gif: Gif,
  svg: SVG,
  csv: Csv,
  tsv: Csv,
  xls: Csv,
  xlsx: Csv,
  json: BracketsYellow,
  jsonc: BracketsYellow,
  yaml: Yaml,
  yml: Yaml,
  xml: XML,
  html: CodeRed,
  htm: CodeRed,
  css: CodeBlue,
  scss: CodeBlue,
  less: CodeBlue,
  ts: TypeScript,
  tsx: Reactts,
  js: Js,
  mjs: Js,
  cjs: Js,
  jsx: Reactjs,
  py: Python,
  go: Go,
  rs: Rust,
  java: Java,
  sh: Shell,
  bash: Shell,
  zsh: Shell,
  sql: Database,
  prisma: Database,
  xmind: Drawio,
  drawio: Drawio,
  mm: Drawio,
  doc: Notebook,
  docx: Notebook,
  ppt: CodeOrange,
  pptx: CodeOrange,
  txt: Text,
  log: Text,
  rtf: Text,
  zip: Compressed,
  tar: Compressed,
  gz: Compressed,
  rar: Compressed,
  '7z': Compressed,
  mp3: Audio,
  wav: Audio,
  mp4: Video,
  mov: Video,
  webm: Video,
};

const BASENAME_ICON_MAP: Record<string, SymbolIconComp> = {
  dockerfile: Docker,
  '.gitignore': Git,
  '.gitattributes': Git,
};

const KIND_FALLBACK_ICON: Record<PreviewKind, SymbolIconComp> = {
  image: Image,
  pdf: PDF,
  markdown: Markdown,
  csv: Csv,
  json: BracketsYellow,
  code: CodeBlue,
  text: Text,
  binary: Document,
};

interface FileTypeIconProps {
  fileName?: string;
  kind?: PreviewKind;
  size?: number;
  className?: string;
}

/**
 * Standardized file-type vector icon backed by tree-shaken @react-symbols/icons.
 */
export const FileTypeIcon: React.FC<FileTypeIconProps> = ({
  fileName,
  kind,
  size = 16,
  className = 'shrink-0',
}) => {
  const lower = (fileName || '').trim().toLowerCase();
  const base = lower.split('/').pop() || lower;
  const ext = base.includes('.') ? base.split('.').pop() || '' : '';

  const IconComp =
    BASENAME_ICON_MAP[base] ||
    EXTENSION_ICON_MAP[ext] ||
    (kind ? KIND_FALLBACK_ICON[kind] : Document);

  return <IconComp width={size} height={size} className={className} />;
};

interface RepoFolderIconProps {
  open?: boolean;
  size?: number;
  className?: string;
}

/**
 * Standardized folder vector icon backed by @react-symbols/icons.
 */
export const RepoFolderIcon: React.FC<RepoFolderIconProps> = ({
  open = false,
  size = 15,
  className = 'shrink-0',
}) =>
  open ? (
    <FolderOpen width={size} height={size} className={className} />
  ) : (
    <Folder width={size} height={size} className={className} />
  );
