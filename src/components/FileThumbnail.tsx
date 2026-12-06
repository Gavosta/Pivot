import React, { useEffect, useRef, useState } from 'react';
import {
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
    }, [entry.id, entry.modifiedAt, entry.kind]);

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

    // Photo & PDF Page 1 real image preview
    if (thumb?.kind === 'image-url' && thumb.url) {
      if (entry.kind === 'video') {
        return (
          <div
            ref={containerRef}
            className={`relative overflow-hidden bg-slate-900 ring-1 ring-inset ring-slate-900/10 shrink-0 ${
              isMiniTile
                ? 'w-full h-20 sm:h-24 rounded-xl'
                : isTile
                ? 'w-full h-32 sm:h-36 rounded-xl'
                : 'w-11 h-11 rounded-xl'
            }`}
          >
            <img
              src={thumb.url}
              alt={entry.name}
              loading="lazy"
              decoding="async"
              className="w-full h-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-slate-950/45 via-slate-950/10 to-transparent flex items-center justify-center">
              <div
                className={`rounded-full bg-white/95 text-slate-900 flex items-center justify-center shadow-sm ${
                  isMiniTile ? 'w-6 h-6' : isTile ? 'w-9 h-9' : 'w-5 h-5'
                }`}
              >
                <Play
                  className={`${
                    isMiniTile
                      ? 'w-3 h-3 ml-0.5'
                      : isTile
                      ? 'w-4 h-4 ml-0.5'
                      : 'w-2.5 h-2.5 ml-0.5'
                  } fill-slate-900`}
                />
              </div>
            </div>
          </div>
        );
      }

      return (
        <div
          ref={containerRef}
          className={`relative overflow-hidden bg-slate-100 ring-1 ring-inset ring-slate-900/8 shrink-0 ${
            isMiniTile
              ? 'w-full h-20 sm:h-24 rounded-xl'
              : isTile
              ? 'w-full h-32 sm:h-36 rounded-xl'
              : 'w-11 h-11 rounded-xl'
          }`}
        >
          <img
            src={thumb.url}
            alt={entry.name}
            loading="lazy"
            decoding="async"
            className={`w-full h-full ${
              entry.kind === 'pdf' ? 'object-cover object-top bg-white' : 'object-cover'
            }`}
          />
          {entry.kind === 'pdf' && (
            <span
              className={`absolute bottom-1.5 right-1.5 font-bold uppercase tracking-wider bg-rose-600/95 text-white rounded shadow-xs ${
                isMiniTile
                  ? 'text-[8px] px-1 py-0.5'
                  : isTile
                  ? 'text-[9px] px-1.5 py-0.5'
                  : 'text-[7px] px-1 py-0.2'
              }`}
            >
              PDF
            </span>
          )}
        </div>
      );
    }

    // Word (.doc / .docx) & Text document miniature sheet preview
    if (thumb?.kind === 'doc-snippet') {
      const isWord = entry.kind === 'word';
      if (isCardTile) {
        return (
          <div
            ref={containerRef}
            className={`relative w-full bg-white ring-1 ring-inset ring-slate-200/90 overflow-hidden flex flex-col justify-between text-left ${
              isMiniTile ? 'h-20 sm:h-24 rounded-xl p-2' : 'h-32 sm:h-36 rounded-xl p-3'
            }`}
          >
            <div
              className={`absolute top-0 left-0 right-0 ${isMiniTile ? 'h-1' : 'h-1.5'} ${
                isWord ? 'bg-blue-600' : 'bg-sky-500'
              }`}
            />
            <div className={`${isMiniTile ? 'pt-0.5 space-y-0.5' : 'pt-1 space-y-1.5'} overflow-hidden`}>
              {thumb.title && (
                <p
                  className={`${
                    isMiniTile ? 'text-[9px]' : 'text-[11px]'
                  } font-semibold text-slate-900 truncate`}
                >
                  {thumb.title}
                </p>
              )}
              <div className={isMiniTile ? 'space-y-0.5' : 'space-y-1'}>
                {(thumb.lines || []).slice(0, isMiniTile ? 2 : 4).map((line, idx) => (
                  <p
                    key={idx}
                    className={`${
                      isMiniTile ? 'text-[8px]' : 'text-[10px]'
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
                  isMiniTile ? 'text-[8px] px-1 py-0.5' : 'text-[9px] px-1.5 py-0.5'
                } font-bold uppercase rounded text-white ${
                  isWord ? 'bg-blue-600' : 'bg-slate-600'
                }`}
              >
                {isWord ? 'DOC' : 'TXT'}
              </span>
            </div>
          </div>
        );
      }

      // Compact miniature sheet in List / Home card
      return (
        <div
          ref={containerRef}
          className="relative w-11 h-11 rounded-xl bg-white ring-1 ring-inset ring-slate-200/90 overflow-hidden p-1.5 flex flex-col justify-between shrink-0"
        >
          <div
            className={`absolute top-0 left-0 right-0 h-1 ${
              isWord ? 'bg-blue-600' : 'bg-sky-500'
            }`}
          />
          <div className="pt-0.5 space-y-0.5 overflow-hidden">
            <p className="text-[6px] font-bold text-slate-800 truncate leading-tight">
              {thumb.title}
            </p>
            <p className="text-[5.5px] text-slate-500 line-clamp-2 leading-tight">
              {(thumb.lines || []).join(' ')}
            </p>
          </div>
          <span
            className={`self-end text-[7px] font-bold uppercase px-1 rounded text-white ${
              isWord ? 'bg-blue-600' : 'bg-slate-500'
            }`}
          >
            {isWord ? 'DOC' : 'TXT'}
          </span>
        </div>
      );
    }

    // Fallback / Non-previewable icons (folders, audio, apk, archives, or while loading)
    const boxClass = isMiniTile
      ? 'w-full h-20 sm:h-24 rounded-xl flex items-center justify-center'
      : isTile
      ? 'w-full h-32 sm:h-36 rounded-xl flex items-center justify-center'
      : 'w-11 h-11 rounded-xl flex items-center justify-center shrink-0';
    const iconClass = isMiniTile ? 'w-7 h-7' : isTile ? 'w-10 h-10' : 'w-5 h-5';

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
          </div>
        );
      case 'word':
        return (
          <div
            ref={containerRef}
            className={`${boxClass} bg-gradient-to-br from-blue-50 to-indigo-50/70 text-blue-700 ring-1 ring-inset ring-blue-200/60`}
          >
            <FileText className={iconClass} strokeWidth={1.75} />
          </div>
        );
      case 'image':
        return (
          <div
            ref={containerRef}
            className={`${boxClass} bg-gradient-to-br from-violet-50 to-purple-50 text-violet-600 ring-1 ring-inset ring-violet-200/60`}
          >
            <ImageIcon className={iconClass} strokeWidth={1.75} />
          </div>
        );
      case 'audio':
        if (isCardTile) {
          return (
            <div
              ref={containerRef}
              className={`relative w-full ${
                isMiniTile ? 'h-20 sm:h-24 rounded-xl gap-1' : 'h-32 sm:h-36 rounded-xl gap-2'
              } bg-gradient-to-br from-teal-700 via-teal-800 to-slate-900 text-white flex flex-col items-center justify-center overflow-hidden ring-1 ring-inset ring-white/10`}
            >
              <div className={`flex items-end gap-1 ${isMiniTile ? 'h-6' : 'h-10'}`}>
                {[42, 78, 56, 94, 48, 84, 38].map((pct, i) => (
                  <span
                    key={i}
                    className={`${isMiniTile ? 'w-1' : 'w-1.5'} rounded-full bg-teal-300/90`}
                    style={{ height: `${pct}%` }}
                  />
                ))}
              </div>
              <span
                className={`${
                  isMiniTile ? 'text-[8px]' : 'text-[10px]'
                } font-semibold uppercase tracking-wider text-teal-100`}
              >
                Audio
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
          </div>
        );
      case 'apk':
        return (
          <div
            ref={containerRef}
            className={`${boxClass} bg-gradient-to-br from-lime-50 to-emerald-50 text-lime-700 ring-1 ring-inset ring-lime-200/70`}
          >
            <Package className={iconClass} strokeWidth={1.75} />
          </div>
        );
      case 'archive':
        return (
          <div
            ref={containerRef}
            className={`${boxClass} bg-slate-100 text-slate-600 ring-1 ring-inset ring-slate-200/80`}
          >
            <FileArchive className={iconClass} strokeWidth={1.75} />
          </div>
        );
      default:
        return (
          <div
            ref={containerRef}
            className={`${boxClass} bg-sky-50 text-sky-700 ring-1 ring-inset ring-sky-200/60`}
          >
            <FileText className={iconClass} strokeWidth={1.75} />
          </div>
        );
    }
  }
);

FileThumbnail.displayName = 'FileThumbnail';
