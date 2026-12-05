import React, { useEffect, useState } from 'react';
import {
  Download,
  MapPin,
  Maximize2,
  MessageSquarePlus,
  Minimize2,
  X,
} from 'lucide-react';
import { formatFileSize } from '../utils/filePreview';
import { FileContextMenu, type ContextMenuAction } from './FileContextMenu';

export interface LightboxImageTarget {
  filename: string;
  inlineUrl: string;
  downloadUrl: string;
  sizeBytes?: number;
  messageId?: string | null;
}

interface ImageLightboxModalProps {
  image: LightboxImageTarget | null;
  onClose: () => void;
  onScrollToMessage?: (messageId: string) => void;
  onInsertChatText?: (snippet: string) => void;
}

/**
 * Centered desktop lightbox modal for chat images and group image attachments.
 */
export const ImageLightboxModal: React.FC<ImageLightboxModalProps> = ({
  image,
  onClose,
  onScrollToMessage,
  onInsertChatText,
}) => {
  const [actualSize, setActualSize] = useState(false);
  const [menuPos, setMenuPos] = useState<{ x: number; y: number } | null>(null);

  useEffect(() => {
    setActualSize(false);
    setMenuPos(null);
  }, [image?.inlineUrl]);

  useEffect(() => {
    if (!image) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [image, onClose]);

  if (!image) return null;

  const contextActions: ContextMenuAction[] = [
    ...(image.messageId && onScrollToMessage
      ? [
          {
            id: 'locate',
            label: '定位到原消息',
            icon: <MapPin className="h-3.5 w-3.5" />,
            onClick: () => {
              onClose();
              onScrollToMessage(image.messageId!);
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
            onClick: () => {
              onInsertChatText(`\`${image.filename}\` `);
              onClose();
            },
          },
        ]
      : []),
    {
      id: 'download',
      label: '下载原图',
      icon: <Download className="h-3.5 w-3.5" />,
      dividerBefore: Boolean((image.messageId && onScrollToMessage) || onInsertChatText),
      onClick: () => {
        const a = document.createElement('a');
        a.href = image.downloadUrl;
        a.download = image.filename;
        a.click();
      },
    },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-black/75 backdrop-blur-[2px]"
      onClick={() => {
        setMenuPos(null);
        onClose();
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        setMenuPos({ x: e.clientX, y: e.clientY });
      }}
    >
      {/* Top toolbar */}
      <div
        className="flex h-13 shrink-0 items-center justify-between px-4 text-white bg-black/35 border-b border-white/10"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="truncate text-[13.5px] font-medium">
            {image.filename}
          </span>
          {image.sizeBytes !== undefined && (
            <span className="shrink-0 rounded bg-white/10 px-1.5 py-0.5 text-[11px] text-white/80 tabular-nums">
              {formatFileSize(image.sizeBytes)}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0 text-xs">
          <button
            type="button"
            onClick={() => setActualSize((v) => !v)}
            title={actualSize ? '适应窗口大小' : '查看 1:1 尺寸'}
            className="inline-flex h-8 items-center gap-1 rounded-[6px] bg-white/10 px-2.5 text-white/90 hover:bg-white/20 cursor-pointer transition"
          >
            {actualSize ? (
              <Minimize2 className="h-3.5 w-3.5" />
            ) : (
              <Maximize2 className="h-3.5 w-3.5" />
            )}
            <span>{actualSize ? '适应屏幕' : '原图比例'}</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            aria-label="关闭大图预览"
            className="ml-1 inline-flex h-8 w-8 items-center justify-center rounded-[6px] text-white/80 hover:bg-white/15 hover:text-white cursor-pointer transition"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Centered image stage */}
      <div
        className="flex-1 overflow-auto flex items-center justify-center p-6"
        onClick={() => {
          setMenuPos(null);
          onClose();
        }}
      >
        <img
          src={image.inlineUrl}
          alt={image.filename}
          onClick={(e) => e.stopPropagation()}
          className={
            actualSize
              ? 'max-w-none rounded-[6px] shadow-2xl bg-white'
              : 'max-h-full max-w-full object-contain rounded-[6px] shadow-2xl bg-white'
          }
        />
      </div>

      <FileContextMenu
        position={menuPos}
        actions={contextActions}
        onClose={() => setMenuPos(null)}
      />
    </div>
  );
};
