import React, { useEffect, useState } from 'react';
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
import { getOrCreateThumbnail, type ThumbnailData } from '../services/thumbnailService';

interface FileThumbnailProps {
  entry: FileEntry;
  variant?: 'compact' | 'tile';
}

export const FileThumbnail: React.FC<FileThumbnailProps> = ({
  entry,
  variant = 'compact',
}) => {
  const [thumb, setThumb] = useState<ThumbnailData | null>(null);

  useEffect(() => {
    let active = true;
    setThumb(null);

    if (
      entry.kind === 'image' ||
      entry.kind === 'pdf' ||
      entry.kind === 'word' ||
      entry.kind === 'video' ||
      entry.kind === 'document'
    ) {
      getOrCreateThumbnail(entry).then((res) => {
        if (active && res) setThumb(res);
      });
    }

    return () => {
      active = false;
    };
  }, [entry.id, entry.modifiedAt, entry.kind]);

  const isTile = variant === 'tile';

  // Photo & PDF Page 1 real image preview
  if (thumb?.kind === 'image-url' && thumb.url) {
    if (entry.kind === 'video') {
      return (
        <div
          className={`relative overflow-hidden bg-slate-900 border border-slate-200 shrink-0 ${
            isTile ? 'w-full h-32 sm:h-36 rounded-xl' : 'w-11 h-11 rounded-xl'
          }`}
        >
          <img
            src={thumb.url}
            alt={entry.name}
            className="w-full h-full object-cover"
          />
          <div className="absolute inset-0 bg-black/25 flex items-center justify-center">
            <div
              className={`rounded-full bg-white/90 text-slate-900 flex items-center justify-center shadow ${
                isTile ? 'w-9 h-9' : 'w-5 h-5'
              }`}
            >
              <Play
                className={`${isTile ? 'w-4 h-4 ml-0.5' : 'w-2.5 h-2.5 ml-0.5'} fill-slate-900`}
              />
            </div>
          </div>
        </div>
      );
    }

    return (
      <div
        className={`relative overflow-hidden bg-slate-100 border border-slate-200 shrink-0 ${
          isTile ? 'w-full h-32 sm:h-36 rounded-xl' : 'w-11 h-11 rounded-xl'
        }`}
      >
        <img
          src={thumb.url}
          alt={entry.name}
          className={`w-full h-full ${
            entry.kind === 'pdf' ? 'object-cover object-top bg-white' : 'object-cover'
          }`}
        />
        {entry.kind === 'pdf' && (
          <span
            className={`absolute bottom-1 right-1 font-bold uppercase tracking-wider bg-rose-600 text-white rounded ${
              isTile ? 'text-[10px] px-1.5 py-0.5' : 'text-[8px] px-1 py-0.2'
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
    if (isTile) {
      return (
        <div className="relative w-full h-32 sm:h-36 rounded-xl bg-white border border-slate-200 overflow-hidden p-3 flex flex-col justify-between text-left">
          <div
            className={`absolute top-0 left-0 right-0 h-1.5 ${
              isWord ? 'bg-blue-600' : 'bg-sky-500'
            }`}
          />
          <div className="pt-1 space-y-1.5 overflow-hidden">
            {thumb.title && (
              <p className="text-[11px] font-bold text-slate-900 truncate">
                {thumb.title}
              </p>
            )}
            <div className="space-y-1">
              {(thumb.lines || []).slice(0, 4).map((line, idx) => (
                <p
                  key={idx}
                  className="text-[10px] leading-snug text-slate-600 line-clamp-1"
                >
                  {line}
                </p>
              ))}
            </div>
          </div>
          <div className="flex items-center justify-end pt-1">
            <span
              className={`text-[10px] font-bold uppercase px-1.5 py-0.5 rounded text-white ${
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
      <div className="relative w-11 h-11 rounded-xl bg-white border border-slate-200 overflow-hidden p-1.5 flex flex-col justify-between shrink-0">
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
  const boxClass = isTile
    ? 'w-full h-32 sm:h-36 rounded-xl flex items-center justify-center'
    : 'w-11 h-11 rounded-xl flex items-center justify-center shrink-0';
  const iconClass = isTile ? 'w-11 h-11' : 'w-5 h-5';

  switch (entry.kind) {
    case 'folder':
      return (
        <div className={`${boxClass} bg-amber-50 text-amber-600`}>
          <Folder className={`${iconClass} fill-amber-500/25`} />
        </div>
      );
    case 'pdf':
      return (
        <div className={`${boxClass} bg-rose-50 text-rose-600`}>
          <FileText className={iconClass} />
        </div>
      );
    case 'word':
      return (
        <div className={`${boxClass} bg-blue-50 text-blue-700`}>
          <FileText className={iconClass} />
        </div>
      );
    case 'image':
      return (
        <div className={`${boxClass} bg-purple-50 text-purple-600`}>
          <ImageIcon className={iconClass} />
        </div>
      );
    case 'audio':
      if (isTile) {
        return (
          <div className="relative w-full h-32 sm:h-36 rounded-xl bg-gradient-to-br from-teal-700 to-slate-900 text-white flex flex-col items-center justify-center gap-2 overflow-hidden">
            <div className="flex items-end gap-1 h-10">
              {[45, 80, 60, 95, 50, 85, 40].map((pct, i) => (
                <span
                  key={i}
                  className="w-1.5 rounded-full bg-teal-300/90"
                  style={{ height: `${pct}%` }}
                />
              ))}
            </div>
            <span className="text-[10px] font-semibold uppercase tracking-wider text-teal-100">
              Audio
            </span>
          </div>
        );
      }
      return (
        <div className={`${boxClass} bg-teal-50 text-teal-600`}>
          <FileAudio className={iconClass} />
        </div>
      );
    case 'video':
      return (
        <div className={`${boxClass} bg-red-50 text-red-600`}>
          <FileVideo className={iconClass} />
        </div>
      );
    case 'apk':
      return (
        <div className={`${boxClass} bg-lime-100 text-lime-700`}>
          <Package className={iconClass} />
        </div>
      );
    case 'archive':
      return (
        <div className={`${boxClass} bg-slate-100 text-slate-600`}>
          <FileArchive className={iconClass} />
        </div>
      );
    default:
      return (
        <div className={`${boxClass} bg-sky-50 text-sky-700`}>
          <FileText className={iconClass} />
        </div>
      );
  }
};
