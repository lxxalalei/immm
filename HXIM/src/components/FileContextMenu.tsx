import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';

export interface ContextMenuAction {
  id: string;
  label: string;
  icon?: React.ReactNode;
  onClick: () => void;
  dividerBefore?: boolean;
  disabled?: boolean;
}

interface FileContextMenuProps {
  position: { x: number; y: number } | null;
  actions: ContextMenuAction[];
  onClose: () => void;
}

/**
 * Lightweight desktop right-click context menu with automatic viewport clamping.
 */
export const FileContextMenu: React.FC<FileContextMenuProps> = ({
  position,
  actions,
  onClose,
}) => {
  const menuRef = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState<{ left: number; top: number } | null>(null);

  useLayoutEffect(() => {
    if (!position) {
      setCoords(null);
      return;
    }
    const el = menuRef.current;
    const width = el?.offsetWidth || 184;
    const height = el?.offsetHeight || Math.max(48, actions.length * 34 + 12);
    const left = Math.max(8, Math.min(position.x, window.innerWidth - width - 8));
    const top = Math.max(8, Math.min(position.y, window.innerHeight - height - 8));
    setCoords({ left, top });
  }, [position, actions.length]);

  useEffect(() => {
    if (!position) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const handleScroll = () => onClose();

    window.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKey);
    window.addEventListener('scroll', handleScroll, true);
    return () => {
      window.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKey);
      window.removeEventListener('scroll', handleScroll, true);
    };
  }, [position, onClose]);

  if (!position || actions.length === 0) return null;

  return (
    <div
      ref={menuRef}
      role="menu"
      style={{
        left: coords?.left ?? position.x,
        top: coords?.top ?? position.y,
      }}
      onContextMenu={(e) => e.preventDefault()}
      className="fixed z-[70] min-w-[172px] rounded-[8px] border border-[#e5e6eb] bg-white p-1 shadow-[0_8px_24px_rgba(31,35,41,0.12)] select-none"
    >
      {actions.map((act) => (
        <React.Fragment key={act.id}>
          {act.dividerBefore && (
            <div className="my-1 h-[1px] bg-[#eff0f1]" />
          )}
          <button
            type="button"
            role="menuitem"
            disabled={act.disabled}
            onClick={() => {
              if (act.disabled) return;
              onClose();
              act.onClick();
            }}
            className="w-full flex items-center gap-2 rounded-[6px] px-2.5 py-1.5 text-left text-[12px] text-[#1f2329] hover:bg-[#f2f3f5] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition"
          >
            {act.icon && (
              <span className="text-[#646a73] shrink-0">{act.icon}</span>
            )}
            <span className="truncate">{act.label}</span>
          </button>
        </React.Fragment>
      ))}
    </div>
  );
};
