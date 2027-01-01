import React, { useCallback, useEffect, useRef } from 'react';

export interface CropRect {
  /** Normalized 0..1 coordinates relative to media natural dimensions */
  x: number;
  y: number;
  w: number;
  h: number;
}

export const FULL_CROP: CropRect = { x: 0, y: 0, w: 1, h: 1 };

export const CROP_ASPECT_PRESETS: Array<{ label: string; ratio: number | null }> = [
  { label: 'Libre', ratio: null },
  { label: '1:1', ratio: 1 },
  { label: '4:3', ratio: 4 / 3 },
  { label: '16:9', ratio: 16 / 9 },
  { label: '9:16', ratio: 9 / 16 },
];

type DragHandle = 'move' | 'nw' | 'ne' | 'sw' | 'se' | 'n' | 's' | 'e' | 'w';

interface DragState {
  handle: DragHandle;
  startX: number;
  startY: number;
  containerW: number;
  containerH: number;
  startCrop: CropRect;
}

const MIN_NORM = 0.05;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function isFullCrop(crop: CropRect, epsilon = 0.002): boolean {
  return (
    Math.abs(crop.x) < epsilon &&
    Math.abs(crop.y) < epsilon &&
    Math.abs(crop.w - 1) < epsilon &&
    Math.abs(crop.h - 1) < epsilon
  );
}

/** Compute the largest centered crop rectangle matching targetRatio (pixel W/H) inside 0..1 */
export function computePresetCrop(
  mediaWidth: number,
  mediaHeight: number,
  targetRatio: number | null
): CropRect {
  if (!targetRatio || mediaWidth <= 0 || mediaHeight <= 0) {
    return { ...FULL_CROP };
  }
  const naturalRatio = mediaWidth / mediaHeight;
  if (targetRatio > naturalRatio) {
    const h = clamp(naturalRatio / targetRatio, MIN_NORM, 1);
    return { x: 0, y: (1 - h) / 2, w: 1, h };
  }
  const w = clamp(targetRatio / naturalRatio, MIN_NORM, 1);
  return { x: (1 - w) / 2, y: 0, w, h: 1 };
}

interface CropOverlayProps {
  crop: CropRect;
  onChange: (next: CropRect) => void;
  aspectRatio: number | null;
  mediaWidth: number;
  mediaHeight: number;
  disabled?: boolean;
}

export const CropOverlay: React.FC<CropOverlayProps> = ({
  crop,
  onChange,
  aspectRatio,
  mediaWidth,
  mediaHeight,
  disabled = false,
}) => {
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<DragState | null>(null);

  const applyDrag = useCallback(
    (clientX: number, clientY: number) => {
      const drag = dragRef.current;
      if (!drag) return;
      const dx = (clientX - drag.startX) / Math.max(1, drag.containerW);
      const dy = (clientY - drag.startY) / Math.max(1, drag.containerH);
      const sc = drag.startCrop;
      const naturalRatio = mediaWidth > 0 && mediaHeight > 0 ? mediaWidth / mediaHeight : 1;
      // Normalized w/h ratio that yields pixel ratio === aspectRatio
      const normRatio = aspectRatio ? aspectRatio / naturalRatio : null;

      if (drag.handle === 'move') {
        onChange({
          x: clamp(sc.x + dx, 0, 1 - sc.w),
          y: clamp(sc.y + dy, 0, 1 - sc.h),
          w: sc.w,
          h: sc.h,
        });
        return;
      }

      let left = sc.x;
      let right = sc.x + sc.w;
      let top = sc.y;
      let bottom = sc.y + sc.h;

      if (drag.handle.includes('w')) left = clamp(sc.x + dx, 0, right - MIN_NORM);
      if (drag.handle.includes('e')) right = clamp(sc.x + sc.w + dx, left + MIN_NORM, 1);
      if (drag.handle.includes('n')) top = clamp(sc.y + dy, 0, bottom - MIN_NORM);
      if (drag.handle.includes('s')) bottom = clamp(sc.y + sc.h + dy, top + MIN_NORM, 1);

      let w = right - left;
      let h = bottom - top;

      if (normRatio && normRatio > 0) {
        const isHorizontalEdge = drag.handle === 'e' || drag.handle === 'w';
        const isVerticalEdge = drag.handle === 'n' || drag.handle === 's';

        if (isHorizontalEdge) {
          h = w / normRatio;
          const cy = sc.y + sc.h / 2;
          top = cy - h / 2;
          bottom = cy + h / 2;
          if (top < 0 || bottom > 1 || h < MIN_NORM) {
            const maxH = Math.min(1, 2 * Math.min(cy, 1 - cy));
            h = clamp(h, MIN_NORM, Math.max(MIN_NORM, maxH));
            w = h * normRatio;
            if (drag.handle === 'w') {
              right = sc.x + sc.w;
              left = right - w;
            } else {
              left = sc.x;
              right = left + w;
            }
            top = clamp(cy - h / 2, 0, 1 - h);
            bottom = top + h;
          }
        } else if (isVerticalEdge) {
          w = h * normRatio;
          const cx = sc.x + sc.w / 2;
          left = cx - w / 2;
          right = cx + w / 2;
          if (left < 0 || right > 1 || w < MIN_NORM) {
            const maxW = Math.min(1, 2 * Math.min(cx, 1 - cx));
            w = clamp(w, MIN_NORM, Math.max(MIN_NORM, maxW));
            h = w / normRatio;
            if (drag.handle === 'n') {
              bottom = sc.y + sc.h;
              top = bottom - h;
            } else {
              top = sc.y;
              bottom = top + h;
            }
            left = clamp(cx - w / 2, 0, 1 - w);
            right = left + w;
          }
        } else {
          // Corner handle: anchor the opposite corner
          const anchorLeft = drag.handle.includes('e');
          const anchorTop = drag.handle.includes('s');
          const anchorX = anchorLeft ? sc.x : sc.x + sc.w;
          const anchorY = anchorTop ? sc.y : sc.y + sc.h;
          const maxW = anchorLeft ? 1 - anchorX : anchorX;
          const maxH = anchorTop ? 1 - anchorY : anchorY;

          if (Math.abs(dx) >= Math.abs(dy)) {
            w = clamp(w, MIN_NORM, Math.min(maxW, maxH * normRatio));
            h = w / normRatio;
          } else {
            h = clamp(h, MIN_NORM, Math.min(maxH, maxW / normRatio));
            w = h * normRatio;
          }
          if (h < MIN_NORM) {
            h = MIN_NORM;
            w = Math.min(maxW, h * normRatio);
          }
          if (w < MIN_NORM) {
            w = MIN_NORM;
            h = Math.min(maxH, w / normRatio);
          }
          left = anchorLeft ? anchorX : anchorX - w;
          right = anchorLeft ? anchorX + w : anchorX;
          top = anchorTop ? anchorY : anchorY - h;
          bottom = anchorTop ? anchorY + h : anchorY;
        }
      }

      onChange({
        x: clamp(left, 0, 1 - MIN_NORM),
        y: clamp(top, 0, 1 - MIN_NORM),
        w: clamp(right - left, MIN_NORM, 1 - clamp(left, 0, 1 - MIN_NORM)),
        h: clamp(bottom - top, MIN_NORM, 1 - clamp(top, 0, 1 - MIN_NORM)),
      });
    },
    [aspectRatio, mediaHeight, mediaWidth, onChange]
  );

  useEffect(() => {
    const handleMove = (e: PointerEvent) => {
      if (!dragRef.current) return;
      e.preventDefault();
      applyDrag(e.clientX, e.clientY);
    };
    const handleUp = () => {
      dragRef.current = null;
    };
    window.addEventListener('pointermove', handleMove, { passive: false });
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
    };
  }, [applyDrag]);

  const startDrag = (handle: DragHandle) => (e: React.PointerEvent) => {
    if (disabled) return;
    const el = overlayRef.current;
    if (!el) return;
    e.preventDefault();
    e.stopPropagation();
    const rect = el.getBoundingClientRect();
    dragRef.current = {
      handle,
      startX: e.clientX,
      startY: e.clientY,
      containerW: rect.width,
      containerH: rect.height,
      startCrop: { ...crop },
    };
  };

  const leftPct = crop.x * 100;
  const topPct = crop.y * 100;
  const widthPct = crop.w * 100;
  const heightPct = crop.h * 100;
  const rightPct = (1 - (crop.x + crop.w)) * 100;
  const bottomPct = (1 - (crop.y + crop.h)) * 100;

  return (
    <div
      ref={overlayRef}
      className="absolute inset-0 select-none touch-none overflow-hidden"
      aria-label="Zone de recadrage"
    >
      {/* Dimmed exterior regions */}
      <div
        className="pointer-events-none absolute left-0 right-0 top-0 bg-slate-950/60"
        style={{ height: `${topPct}%` }}
      />
      <div
        className="pointer-events-none absolute bottom-0 left-0 right-0 bg-slate-950/60"
        style={{ height: `${bottomPct}%` }}
      />
      <div
        className="pointer-events-none absolute left-0 bg-slate-950/60"
        style={{ top: `${topPct}%`, height: `${heightPct}%`, width: `${leftPct}%` }}
      />
      <div
        className="pointer-events-none absolute right-0 bg-slate-950/60"
        style={{ top: `${topPct}%`, height: `${heightPct}%`, width: `${rightPct}%` }}
      />

      {/* Interactive crop selection box */}
      <div
        onPointerDown={startDrag('move')}
        className={`absolute border-2 border-sky-400 shadow-[0_0_0_1px_rgba(255,255,255,0.45)] ${
          disabled ? 'pointer-events-none' : 'cursor-move'
        }`}
        style={{
          left: `${leftPct}%`,
          top: `${topPct}%`,
          width: `${widthPct}%`,
          height: `${heightPct}%`,
        }}
      >
        {/* Rule-of-thirds guides */}
        <div className="pointer-events-none absolute inset-y-0 left-1/3 w-px bg-white/40" />
        <div className="pointer-events-none absolute inset-y-0 left-2/3 w-px bg-white/40" />
        <div className="pointer-events-none absolute inset-x-0 top-1/3 h-px bg-white/40" />
        <div className="pointer-events-none absolute inset-x-0 top-2/3 h-px bg-white/40" />

        {/* Corner handles */}
        <button
          type="button"
          tabIndex={-1}
          aria-label="Redimensionner coin haut gauche"
          onPointerDown={startDrag('nw')}
          className="absolute -left-2.5 -top-2.5 h-6 w-6 cursor-nwse-resize touch-none p-1"
        >
          <span className="block h-full w-full rounded-tl-sm border-l-[3px] border-t-[3px] border-white shadow-sm" />
        </button>
        <button
          type="button"
          tabIndex={-1}
          aria-label="Redimensionner coin haut droit"
          onPointerDown={startDrag('ne')}
          className="absolute -right-2.5 -top-2.5 h-6 w-6 cursor-nesw-resize touch-none p-1"
        >
          <span className="block h-full w-full rounded-tr-sm border-r-[3px] border-t-[3px] border-white shadow-sm" />
        </button>
        <button
          type="button"
          tabIndex={-1}
          aria-label="Redimensionner coin bas gauche"
          onPointerDown={startDrag('sw')}
          className="absolute -bottom-2.5 -left-2.5 h-6 w-6 cursor-nesw-resize touch-none p-1"
        >
          <span className="block h-full w-full rounded-bl-sm border-b-[3px] border-l-[3px] border-white shadow-sm" />
        </button>
        <button
          type="button"
          tabIndex={-1}
          aria-label="Redimensionner coin bas droit"
          onPointerDown={startDrag('se')}
          className="absolute -bottom-2.5 -right-2.5 h-6 w-6 cursor-nwse-resize touch-none p-1"
        >
          <span className="block h-full w-full rounded-br-sm border-b-[3px] border-r-[3px] border-white shadow-sm" />
        </button>

        {/* Edge handles */}
        <button
          type="button"
          tabIndex={-1}
          aria-label="Redimensionner bord supérieur"
          onPointerDown={startDrag('n')}
          className="absolute -top-2 left-1/2 flex h-4 w-10 -translate-x-1/2 cursor-ns-resize touch-none items-center justify-center"
        >
          <span className="h-1 w-7 rounded-full bg-white shadow-sm" />
        </button>
        <button
          type="button"
          tabIndex={-1}
          aria-label="Redimensionner bord inférieur"
          onPointerDown={startDrag('s')}
          className="absolute -bottom-2 left-1/2 flex h-4 w-10 -translate-x-1/2 cursor-ns-resize touch-none items-center justify-center"
        >
          <span className="h-1 w-7 rounded-full bg-white shadow-sm" />
        </button>
        <button
          type="button"
          tabIndex={-1}
          aria-label="Redimensionner bord gauche"
          onPointerDown={startDrag('w')}
          className="absolute -left-2 top-1/2 flex h-10 w-4 -translate-y-1/2 cursor-ew-resize touch-none items-center justify-center"
        >
          <span className="h-7 w-1 rounded-full bg-white shadow-sm" />
        </button>
        <button
          type="button"
          tabIndex={-1}
          aria-label="Redimensionner bord droit"
          onPointerDown={startDrag('e')}
          className="absolute -right-2 top-1/2 flex h-10 w-4 -translate-y-1/2 cursor-ew-resize touch-none items-center justify-center"
        >
          <span className="h-7 w-1 rounded-full bg-white shadow-sm" />
        </button>
      </div>
    </div>
  );
};
