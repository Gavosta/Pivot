import React, { useEffect, useRef, useState } from 'react';
import {
  Disc3,
  FileArchive,
  FileAudio,
  FileText,
  FileVideo,
  Folder,
  Image as ImageIcon,
  Package,
  Play,
} from 'lucide-react';
import type { FileEntry } from '../types/files';
import {
  getCachedThumbnailSync,
  getOrCreateThumbnail,
  type ThumbnailData,
} from '../services/thumbnailService';

interface FileThumbnailProps {
  entry: FileEntry;
  variant?: 'compact' | 'tile' | 'mini-tile';
}

const PREVIEWABLE_KINDS = new Set<FileEntry['kind']>([
  'image',
  'pdf',
  'word',
  'video',
  'audio',
  'document',
]);

export const FileThumbnail: React.FC<FileThumbnailProps> = React.memo(
  ({ entry, variant = 'compact' }) => {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const [thumb, setThumb] = useState<ThumbnailData | null>(() =>
      PREVIEWABLE_KINDS.has(entry.kind) ? getCachedThumbnailSync(entry) : null
    );
    const [isVisible, setIsVisible] = useState<boolean>(() =>
      Boolean(getCachedThumbnailSync(entry))
    );

    useEffect(() => {
      if (!PREVIEWABLE_KINDS.has(entry.kind)) {
        setThumb(null);
        return;
      }
      const syncHit = getCachedThumbnailSync(entry);
      if (syncHit) {
        setThumb(syncHit);
        setIsVisible(true);
        return;
      }
      setThumb(null);
      const el = containerRef.current;
      if (!el || typeof IntersectionObserver === 'undefined') {
        setIsVisible(true);
        return;
      }

      const observer = new IntersectionObserver(
        (entries) => {
          for (const item of entries) {
            if (item.isIntersecting) {
              setIsVisible(true);
              observer.disconnect();
              break;
            }
          }
        },
        { rootMargin: '220px' }
      );
      observer.observe(el);
      return () => observer.disconnect();
    }, [
      entry.id,
      entry.modifiedAt,
      entry.kind,
      entry.devicePath,
      entry.deviceUri,
      entry.size,
    ]);

    useEffect(() => {
      if (!isVisible || !PREVIEWABLE_KINDS.has(entry.kind)) return;
      const syncHit = getCachedThumbnailSync(entry);
      if (syncHit) {
        setThumb(syncHit);
        return;
      }
      let active = true;
      getOrCreateThumbnail(entry).then((res) => {
        if (active && res) setThumb(res);
      });
      return () => {
        active = false;
      };
    }, [isVisible, entry]);

    const isTile = variant === 'tile';
    const isMiniTile = variant === 'mini-tile';
    const isCardTile = isTile || isMiniTile;

    const extBadge = (() => {
      const dot = entry.name.lastIndexOf('.');
      if (dot > 0 && dot < entry.name.length - 1) {
        const rawExt = entry.name.slice(dot + 1).toUpperCase();
        if (rawExt === 'TORRENT') return 'TORRENT';
        return rawExt.slice(0, 4);
      }
      return '';
    })();

    // Photo & PDF Page 1 real image preview
    if (thumb?.kind === 'image-url' && thumb.url) {
      if (entry.kind === 'video') {
        return (
          <div
            ref={containerRef}
            className={`relative overflow-hidden bg-slate-900 ring-1 ring-inset ring-slate-900/10 shrink-0 ${
              isMiniTile
                ? 'w-full h-14 sm:h-16 rounded-lg'
                : isTile
                ? 'w-full h-20 sm:h-24 rounded-lg'
                : 'w-9 h-9 rounded-lg'
            }`}
          >
            <img
              src={thumb.url}
              alt={entry.name}
              loading="lazy"
              decoding="async"
              draggable={false}
              onError={() => setThumb(null)}
              className="w-full h-full object-cover select-none pointer-events-none"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-slate-950/45 via-slate-950/10 to-transparent flex items-center justify-center">
              <div
                className={`rounded-full bg-white/95 text-slate-900 flex items-center justify-center shadow-sm ${
                  isMiniTile ? 'w-5 h-5' : isTile ? 'w-7 h-7' : 'w-4 h-4'
                }`}
              >
                <Play
                  className={`${
                    isMiniTile
                      ? 'w-2.5 h-2.5 ml-0.5'
                      : isTile
                      ? 'w-3.5 h-3.5 ml-0.5'
                      : 'w-2 h-2 ml-0.5'
                  } fill-slate-900`}
                />
              </div>
            </div>
            {isCardTile && extBadge && (
              <span
                className={`absolute bottom-1 right-1 font-bold uppercase tracking-wider bg-slate-950/80 text-white rounded ${
                  isMiniTile ? 'text-[7px] px-1' : 'text-[8px] px-1 py-0.5'
                }`}
              >
                {extBadge}
              </span>
            )}
          </div>
        );
      }

      return (
        <div
          ref={containerRef}
          className={`relative overflow-hidden bg-slate-100 ring-1 ring-inset ring-slate-900/8 shrink-0 ${
            isMiniTile
              ? 'w-full h-14 sm:h-16 rounded-lg'
              : isTile
              ? 'w-full h-20 sm:h-24 rounded-lg'
              : 'w-9 h-9 rounded-lg'
          }`}
        >
          <img
            src={thumb.url}
            alt={entry.name}
            loading="lazy"
            decoding="async"
            draggable={false}
            onError={() => setThumb(null)}
            className={`w-full h-full select-none pointer-events-none ${
              entry.kind === 'pdf' ? 'object-cover object-top bg-white' : 'object-cover'
            }`}
          />
          {entry.kind === 'audio' ? (
            <>
              <span
                className={`absolute bottom-0.5 right-0.5 rounded-full bg-slate-950/85 text-teal-300 flex items-center justify-center shadow-xs ${
                  isMiniTile ? 'w-4 h-4' : isTile ? 'w-5 h-5' : 'w-3.5 h-3.5'
                }`}
              >
                <Disc3 className={isMiniTile ? 'w-2.5 h-2.5' : isTile ? 'w-3 h-3' : 'w-2.5 h-2.5'} />
              </span>
              {isCardTile && extBadge && (
                <span
                  className={`absolute bottom-1 left-1 font-bold uppercase tracking-wider bg-slate-950/75 text-white rounded ${
                    isMiniTile ? 'text-[7px] px-1' : 'text-[8px] px-1 py-0.5'
                  }`}
                >
                  {extBadge}
                </span>
              )}
            </>
          ) : entry.kind === 'pdf' ? (
            <span
              className={`absolute bottom-1 right-1 font-bold uppercase tracking-wider bg-rose-600/95 text-white rounded shadow-xs ${
                isMiniTile
                  ? 'text-[7px] px-1 py-0.2'
                  : isTile
                  ? 'text-[8px] px-1 py-0.5'
                  : 'text-[6.5px] px-0.5'
              }`}
            >
              PDF
            </span>
          ) : (
            isCardTile &&
            extBadge && (
              <span
                className={`absolute bottom-1 right-1 font-bold uppercase tracking-wider bg-slate-900/70 text-white rounded ${
                  isMiniTile ? 'text-[7px] px-1' : 'text-[8px] px-1 py-0.5'
                }`}
              >
                {extBadge}
              </span>
            )
          )}
        </div>
      );
    }

    // Word (.doc / .docx) & Text document miniature sheet preview
    if (thumb?.kind === 'doc-snippet') {
      const isWord = entry.kind === 'word';
      const badgeLabel = thumb.formatBadge || (isWord ? 'DOC' : extBadge || 'TXT');
      if (isCardTile) {
        return (
          <div
            ref={containerRef}
            className={`relative w-full bg-white ring-1 ring-inset ring-slate-200/90 overflow-hidden flex flex-col justify-between text-left ${
              isMiniTile ? 'h-14 sm:h-16 rounded-lg p-1.5' : 'h-20 sm:h-24 rounded-lg p-2'
            }`}
          >
            <div
              className={`absolute top-0 left-0 right-0 h-1 ${
                isWord ? 'bg-blue-600' : 'bg-sky-500'
              }`}
            />
            <div className={`${isMiniTile ? 'pt-0.5 space-y-0.5' : 'pt-0.5 space-y-1'} overflow-hidden`}>
              {thumb.title && (
                <p
                  className={`${
                    isMiniTile ? 'text-[8px]' : 'text-[10px]'
                  } font-semibold text-slate-900 truncate`}
                >
                  {thumb.title}
                </p>
              )}
              <div className="space-y-0.5">
                {(thumb.lines || []).slice(0, isMiniTile ? 1 : 3).map((line, idx) => (
                  <p
                    key={idx}
                    className={`${
                      isMiniTile ? 'text-[7px]' : 'text-[9px]'
                    } leading-snug text-slate-600 line-clamp-1`}
                  >
                    {line}
                  </p>
                ))}
              </div>
            </div>
            <div className="flex items-center justify-end pt-0.5">
              <span
                className={`${
                  isMiniTile ? 'text-[7px] px-1' : 'text-[8px] px-1.5 py-0.5'
                } font-bold uppercase rounded text-white ${
                  badgeLabel.length > 5 ? 'tracking-normal' : 'tracking-wider'
                } ${
                  isWord ? 'bg-blue-600' : 'bg-slate-600'
                }`}
              >
                {badgeLabel}
              </span>
            </div>
          </div>
        );
      }

      // Compact miniature sheet in List / Home card
      return (
        <div
          ref={containerRef}
          className="relative w-9 h-9 rounded-lg bg-white ring-1 ring-inset ring-slate-200/90 overflow-hidden p-1 flex flex-col justify-between shrink-0"
        >
          <div
            className={`absolute top-0 left-0 right-0 h-0.5 ${
              isWord ? 'bg-blue-600' : 'bg-sky-500'
            }`}
          />
          <div className="pt-0.5 space-y-0.5 overflow-hidden">
            <p className="text-[5.5px] font-bold text-slate-800 truncate leading-tight">
              {thumb.title}
            </p>
            <p className="text-[5px] text-slate-500 line-clamp-1 leading-tight">
              {(thumb.lines || []).join(' ')}
            </p>
          </div>
          <span
            className={`self-end text-[6px] font-bold uppercase px-1 rounded text-white ${
              isWord ? 'bg-blue-600' : 'bg-slate-500'
            }`}
          >
            {badgeLabel === 'TORRENT' ? 'TORRENT' : badgeLabel.slice(0, 3)}
          </span>
        </div>
      );
    }

    // Fallback / Non-previewable icons (folders, audio, apk, archives, or while loading)
    const boxClass = isMiniTile
      ? 'relative w-full h-14 sm:h-16 rounded-lg flex flex-col items-center justify-center gap-0.5'
      : isTile
      ? 'relative w-full h-20 sm:h-24 rounded-lg flex flex-col items-center justify-center gap-1'
      : 'relative w-9 h-9 rounded-lg flex items-center justify-center shrink-0';
    const iconClass = isMiniTile ? 'w-5 h-5' : isTile ? 'w-7 h-7' : 'w-4 h-4';

    const renderBadge = (bgClass: string, label: string) =>
      label ? (
        <span
          className={`${
            isCardTile
              ? `${label.length > 5 ? 'text-[7.5px] px-1.5 tracking-normal' : 'text-[8px] px-1.5'} py-0.5 font-bold uppercase rounded text-white`
              : 'absolute -bottom-0.5 -right-0.5 text-[6px] px-0.5 font-bold uppercase rounded text-white'
          } ${bgClass}`}
        >
          {isCardTile
            ? label
            : label === 'TORRENT'
            ? 'TORRENT'
            : label.slice(0, 3)}
        </span>
      ) : null;

    switch (entry.kind) {
      case 'folder':
        return (
          <div
            ref={containerRef}
            className={`${boxClass} bg-gradient-to-br from-amber-50 to-orange-50/70 text-amber-600 ring-1 ring-inset ring-amber-200/60`}
          >
            <Folder className={`${iconClass} fill-amber-400/30`} strokeWidth={1.75} />
          </div>
        );
      case 'pdf':
        return (
          <div
            ref={containerRef}
            className={`${boxClass} bg-gradient-to-br from-rose-50 to-rose-100/60 text-rose-600 ring-1 ring-inset ring-rose-200/60`}
          >
            <FileText className={iconClass} strokeWidth={1.75} />
            {renderBadge('bg-rose-600', 'PDF')}
          </div>
        );
      case 'word':
        return (
          <div
            ref={containerRef}
            className={`${boxClass} bg-gradient-to-br from-blue-50 to-indigo-50/70 text-blue-700 ring-1 ring-inset ring-blue-200/60`}
          >
            <FileText className={iconClass} strokeWidth={1.75} />
            {renderBadge('bg-blue-600', extBadge || 'DOC')}
          </div>
        );
      case 'image':
        return (
          <div
            ref={containerRef}
            className={`${boxClass} bg-gradient-to-br from-violet-50 to-purple-50 text-violet-600 ring-1 ring-inset ring-violet-200/60`}
          >
            <ImageIcon className={iconClass} strokeWidth={1.75} />
            {renderBadge('bg-violet-600', extBadge || 'IMG')}
          </div>
        );
      case 'audio':
        if (isCardTile) {
          return (
            <div
              ref={containerRef}
              className={`relative w-full ${
                isMiniTile ? 'h-14 sm:h-16 rounded-lg gap-0.5' : 'h-20 sm:h-24 rounded-lg gap-1.5'
              } bg-gradient-to-br from-teal-700 via-teal-800 to-slate-900 text-white flex flex-col items-center justify-center overflow-hidden ring-1 ring-inset ring-white/10`}
            >
              <div className={`flex items-end gap-0.5 ${isMiniTile ? 'h-4' : 'h-6'}`}>
                {[42, 78, 56, 94, 48, 84, 38].map((pct, i) => (
                  <span
                    key={i}
                    className="w-1 rounded-full bg-teal-300/90"
                    style={{ height: `${pct}%` }}
                  />
                ))}
              </div>
              <span
                className={`${
                  isMiniTile ? 'text-[7px]' : 'text-[9px]'
                } font-semibold uppercase tracking-wider text-teal-100`}
              >
                {extBadge || 'Audio'}
              </span>
            </div>
          );
        }
        return (
          <div
            ref={containerRef}
            className={`${boxClass} bg-teal-50 text-teal-700 ring-1 ring-inset ring-teal-200/60`}
          >
            <FileAudio className={iconClass} strokeWidth={1.75} />
          </div>
        );
      case 'video':
        return (
          <div
            ref={containerRef}
            className={`${boxClass} bg-gradient-to-br from-red-50 to-rose-50 text-red-600 ring-1 ring-inset ring-red-200/60`}
          >
            <FileVideo className={iconClass} strokeWidth={1.75} />
            {renderBadge('bg-rose-600', extBadge || 'VID')}
          </div>
        );
      case 'apk':
        return (
          <div
            ref={containerRef}
            className={`${boxClass} bg-gradient-to-br from-lime-50 to-emerald-50 text-lime-700 ring-1 ring-inset ring-lime-200/70`}
          >
            <Package className={iconClass} strokeWidth={1.75} />
            {renderBadge('bg-lime-600', 'APK')}
          </div>
        );
      case 'archive':
        return (
          <div
            ref={containerRef}
            className={`${boxClass} bg-slate-100 text-slate-600 ring-1 ring-inset ring-slate-200/80`}
          >
            <FileArchive className={iconClass} strokeWidth={1.75} />
            {renderBadge('bg-amber-600', extBadge || 'ZIP')}
          </div>
        );
      default:
        return (
          <div
            ref={containerRef}
            className={`${boxClass} bg-sky-50 text-sky-700 ring-1 ring-inset ring-sky-200/60`}
          >
            <FileText className={iconClass} strokeWidth={1.75} />
            {renderBadge('bg-slate-600', extBadge)}
          </div>
        );
    }
  }
);

FileThumbnail.displayName = 'FileThumbnail';
