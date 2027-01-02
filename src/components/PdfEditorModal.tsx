import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  ArrowLeft,
  Calendar,
  Check,
  Download,
  FileCheck2,
  Highlighter,
  MousePointer,
  PenTool,
  Plus,
  RotateCcw,
  Save,
  Stamp,
  Trash2,
  Type,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type {
  AcroFieldDescriptor,
  DrawStroke,
  FileEntry,
  PdfEditsState,
  SavedSignature,
  SignatureAnnotation,
  StampAnnotation,
  TextAnnotation,
} from '../types/files';
import { exportAnnotatedPdf, inspectAcroFields } from '../services/pdfEngine';
import { SignaturePadModal } from './SignaturePadModal';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

type EditorTool = 'read' | 'fill' | 'sign' | 'stamp' | 'highlight' | 'pen';
type StampKind = 'check' | 'cross' | 'date' | 'approved';

interface PdfEditorModalProps {
  entry: FileEntry;
  initialBytes: Uint8Array;
  savedSignatures: SavedSignature[];
  onClose: () => void;
  onOverwritePdf: (id: string, updatedBytes: Uint8Array) => Promise<void>;
  onSaveAsNewPdf: (name: string, parentId: string, bytes: Uint8Array) => Promise<void>;
  onExportPdf: (name: string, bytes: Uint8Array) => Promise<void>;
  onSaveSignatureProfile: (sig: SavedSignature) => Promise<void>;
  onDeleteSignatureProfile: (id: string) => Promise<void>;
  onDelete?: () => Promise<void> | void;
}

interface PageMeta {
  pageIndex: number;
  width: number;
  height: number;
}

export const PdfEditorModal: React.FC<PdfEditorModalProps> = ({
  entry,
  initialBytes,
  savedSignatures,
  onClose,
  onOverwritePdf,
  onSaveAsNewPdf,
  onExportPdf,
  onSaveSignatureProfile,
  onDeleteSignatureProfile,
  onDelete,
}) => {
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deletingFile, setDeletingFile] = useState(false);
  const [pdfDocProxy, setPdfDocProxy] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [pagesMeta, setPagesMeta] = useState<PageMeta[]>([]);
  const [acroFields, setAcroFields] = useState<AcroFieldDescriptor[]>([]);
  const [zoom, setZoom] = useState<number>(1);
  const [tool, setTool] = useState<EditorTool>('fill');
  const [stampPreset, setStampPreset] = useState<StampKind>('check');
  const [textColor, setTextColor] = useState('#0f172a');
  const [fontSize, setFontSize] = useState(13);
  const [penColor, setPenColor] = useState('#1d4ed8');

  const [edits, setEdits] = useState<PdfEditsState>({
    acroValues: {},
    texts: [],
    stamps: [],
    signatures: [],
    strokes: [],
  });

  const [pendingSigUrl, setPendingSigUrl] = useState<string | null>(null);
  const [sigPadOpen, setSigPadOpen] = useState(false);
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [activePage, setActivePage] = useState(1);

  const canvasRefs = useRef<Record<number, HTMLCanvasElement | null>>({});
  const activeStrokeRef = useRef<DrawStroke | null>(null);
  const dragStateRef = useRef<{
    kind: 'text' | 'stamp' | 'signature' | 'sig-resize';
    id: string;
    pageIndex: number;
    startClientX: number;
    startClientY: number;
    origXRatio: number;
    origYRatio: number;
    origWRatio?: number;
    origHRatio?: number;
    containerW: number;
    containerH: number;
  } | null>(null);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(null), 2600);
  }, []);

  // Load PDF document via pdfjs-dist and inspect AcroForm via pdf-lib
  useEffect(() => {
    let cancelled = false;
    let loadingTask: pdfjsLib.PDFDocumentLoadingTask | null = null;

    async function load() {
      try {
        setLoadError(null);
        const bytesCopy = new Uint8Array(initialBytes.byteLength);
        bytesCopy.set(initialBytes);

        loadingTask = pdfjsLib.getDocument({ data: bytesCopy.slice() });
        const [{ fields }, proxy] = await Promise.all([
          inspectAcroFields(bytesCopy),
          loadingTask.promise,
        ]);

        if (cancelled) {
          await loadingTask.destroy();
          return;
        }
        setPdfDocProxy(proxy);
        setAcroFields(fields);

        const initialAcro: Record<string, string | boolean> = {};
        for (const f of fields) {
          initialAcro[f.name] = f.value;
        }
        setEdits((prev) => ({
          ...prev,
          acroValues: { ...initialAcro, ...prev.acroValues },
        }));

        const metas: PageMeta[] = [];
        for (let i = 1; i <= proxy.numPages; i++) {
          const page = await proxy.getPage(i);
          const vp = page.getViewport({ scale: 1 });
          metas.push({
            pageIndex: i - 1,
            width: vp.width,
            height: vp.height,
          });
        }
        if (!cancelled) {
          setPagesMeta(metas);
          // Default to optimal responsive zoom on small screens
          if (window.innerWidth < 680 && metas[0]) {
            const fitScale = Math.max(0.55, Math.min(1, (window.innerWidth - 32) / metas[0].width));
            setZoom(Number(fitScale.toFixed(2)));
          }
        }
      } catch (err) {
        if (!cancelled) {
          setLoadError(
            err instanceof Error
              ? err.message
              : 'Impossible d’ouvrir ce fichier PDF.'
          );
        }
      }
    }

    load();
    return () => {
      cancelled = true;
      if (loadingTask) {
        loadingTask.destroy().catch(() => {});
      }
    };
  }, [initialBytes]);

  // Render each page canvas whenever pdfDocProxy or zoom changes
  useEffect(() => {
    if (!pdfDocProxy || pagesMeta.length === 0) return;
    let cancelled = false;

    async function renderAll() {
      if (!pdfDocProxy) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);

      for (const meta of pagesMeta) {
        if (cancelled) return;
        const canvas = canvasRefs.current[meta.pageIndex];
        if (!canvas) continue;
        const page = await pdfDocProxy.getPage(meta.pageIndex + 1);
        const viewport = page.getViewport({ scale: zoom });
        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;

        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        }

        const renderTask = page.render({
          canvas,
          viewport,
          annotationMode: pdfjsLib.AnnotationMode.ENABLE_FORMS,
        });
        await renderTask.promise.catch(() => {});
      }
    }

    renderAll();
    return () => {
      cancelled = true;
    };
  }, [pdfDocProxy, pagesMeta, zoom]);

  const handlePageOverlayClick = (
    e: React.MouseEvent<HTMLDivElement>,
    pageIndex: number
  ) => {
    if ((e.target as HTMLElement).closest('[data-annotation-item="true"]')) {
      return;
    }

    const rect = e.currentTarget.getBoundingClientRect();
    const xRatio = Math.max(0.02, Math.min(0.92, (e.clientX - rect.left) / rect.width));
    const yRatio = Math.max(0.02, Math.min(0.94, (e.clientY - rect.top) / rect.height));
    setActivePage(pageIndex + 1);

    if (tool === 'fill') {
      const id = `txt-${crypto.randomUUID()}`;
      const newText: TextAnnotation = {
        id,
        pageIndex,
        xRatio,
        yRatio,
        text: 'Texte...',
        fontSize,
        color: textColor,
      };
      setEdits((prev) => ({ ...prev, texts: [...prev.texts, newText] }));
      setSelectedItemId(id);
    } else if (tool === 'stamp') {
      const id = `stp-${crypto.randomUUID()}`;
      const today = new Date().toLocaleDateString('fr-FR');
      const label =
        stampPreset === 'check'
          ? '✓'
          : stampPreset === 'cross'
          ? '✗'
          : stampPreset === 'date'
          ? today
          : 'APPROUVÉ';
      const color =
        stampPreset === 'cross'
          ? '#dc2626'
          : stampPreset === 'approved'
          ? '#059669'
          : '#0f172a';
      const newStamp: StampAnnotation = {
        id,
        pageIndex,
        xRatio,
        yRatio,
        kind: stampPreset,
        label,
        color,
      };
      setEdits((prev) => ({ ...prev, stamps: [...prev.stamps, newStamp] }));
      setSelectedItemId(id);
    } else if (tool === 'sign' && pendingSigUrl) {
      const id = `sig-${crypto.randomUUID()}`;
      const newSig: SignatureAnnotation = {
        id,
        pageIndex,
        xRatio: Math.max(0.02, Math.min(0.7, xRatio - 0.12)),
        yRatio: Math.max(0.02, Math.min(0.88, yRatio - 0.04)),
        wRatio: 0.26,
        hRatio: 0.085,
        dataUrl: pendingSigUrl,
      };
      setEdits((prev) => ({ ...prev, signatures: [...prev.signatures, newSig] }));
      setSelectedItemId(id);
      setPendingSigUrl(null);
      setTool('read');
      showToast('Signature apposée. Glissez pour ajuster la position.');
    } else {
      setSelectedItemId(null);
    }
  };

  // Freehand Pen / Highlight drawing
  const handleDrawPointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    pageIndex: number
  ) => {
    if (tool !== 'pen' && tool !== 'highlight') return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const rect = e.currentTarget.getBoundingClientRect();
    const xRatio = (e.clientX - rect.left) / rect.width;
    const yRatio = (e.clientY - rect.top) / rect.height;

    const stroke: DrawStroke = {
      id: `stk-${crypto.randomUUID()}`,
      pageIndex,
      points: [{ xRatio, yRatio }],
      color: tool === 'highlight' ? '#facc15' : penColor,
      width: tool === 'highlight' ? 16 : 2.5,
      isHighlight: tool === 'highlight',
    };
    activeStrokeRef.current = stroke;
    setEdits((prev) => ({ ...prev, strokes: [...prev.strokes, stroke] }));
  };

  const handleDrawPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!activeStrokeRef.current) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const xRatio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const yRatio = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    const activeId = activeStrokeRef.current.id;

    setEdits((prev) => ({
      ...prev,
      strokes: prev.strokes.map((s) =>
        s.id === activeId ? { ...s, points: [...s.points, { xRatio, yRatio }] } : s
      ),
    }));
  };

  const handleDrawPointerUp = () => {
    activeStrokeRef.current = null;
  };

  // Drag / resize overlay elements
  const startDrag = (
    e: React.PointerEvent,
    params: {
      kind: 'text' | 'stamp' | 'signature' | 'sig-resize';
      id: string;
      pageIndex: number;
      origXRatio: number;
      origYRatio: number;
      origWRatio?: number;
      origHRatio?: number;
    }
  ) => {
    e.stopPropagation();
    const pageContainer = (e.currentTarget as HTMLElement).closest(
      '[data-page-overlay="true"]'
    );
    if (!pageContainer) return;
    const rect = pageContainer.getBoundingClientRect();
    setSelectedItemId(params.id);
    dragStateRef.current = {
      ...params,
      startClientX: e.clientX,
      startClientY: e.clientY,
      containerW: rect.width,
      containerH: rect.height,
    };
  };

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const d = dragStateRef.current;
      if (!d) return;
      const dx = (e.clientX - d.startClientX) / d.containerW;
      const dy = (e.clientY - d.startClientY) / d.containerH;

      if (d.kind === 'text') {
        setEdits((prev) => ({
          ...prev,
          texts: prev.texts.map((t) =>
            t.id === d.id
              ? {
                  ...t,
                  xRatio: Math.max(0.01, Math.min(0.92, d.origXRatio + dx)),
                  yRatio: Math.max(0.01, Math.min(0.95, d.origYRatio + dy)),
                }
              : t
          ),
        }));
      } else if (d.kind === 'stamp') {
        setEdits((prev) => ({
          ...prev,
          stamps: prev.stamps.map((s) =>
            s.id === d.id
              ? {
                  ...s,
                  xRatio: Math.max(0.01, Math.min(0.92, d.origXRatio + dx)),
                  yRatio: Math.max(0.01, Math.min(0.95, d.origYRatio + dy)),
                }
              : s
          ),
        }));
      } else if (d.kind === 'signature') {
        setEdits((prev) => ({
          ...prev,
          signatures: prev.signatures.map((sig) =>
            sig.id === d.id
              ? {
                  ...sig,
                  xRatio: Math.max(0.01, Math.min(0.9, d.origXRatio + dx)),
                  yRatio: Math.max(0.01, Math.min(0.94, d.origYRatio + dy)),
                }
              : sig
          ),
        }));
      } else if (d.kind === 'sig-resize') {
        setEdits((prev) => ({
          ...prev,
          signatures: prev.signatures.map((sig) =>
            sig.id === d.id
              ? {
                  ...sig,
                  wRatio: Math.max(0.08, Math.min(0.75, (d.origWRatio || 0.25) + dx)),
                  hRatio: Math.max(0.035, Math.min(0.4, (d.origHRatio || 0.08) + dy)),
                }
              : sig
          ),
        }));
      }
    };

    const onUp = () => {
      dragStateRef.current = null;
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, []);

  const deleteAnnotation = (id: string) => {
    setEdits((prev) => ({
      ...prev,
      texts: prev.texts.filter((t) => t.id !== id),
      stamps: prev.stamps.filter((s) => s.id !== id),
      signatures: prev.signatures.filter((sig) => sig.id !== id),
    }));
    if (selectedItemId === id) setSelectedItemId(null);
  };

  const undoLastStroke = () => {
    setEdits((prev) => ({
      ...prev,
      strokes: prev.strokes.slice(0, -1),
    }));
  };

  const handleSaveOverwrite = async () => {
    setSaving(true);
    try {
      const outBytes = await exportAnnotatedPdf(initialBytes, edits, false);
      await onOverwritePdf(entry.id, outBytes);
      setEdits((prev) => ({
        ...prev,
        texts: [],
        stamps: [],
        signatures: [],
        strokes: [],
      }));
      setSelectedItemId(null);
      showToast('Modifications enregistrées sur le fichier source.');
    } catch (err) {
      showToast(
        err instanceof Error
          ? err.message
          : 'Impossible d’enregistrer les modifications sur ce PDF.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleSaveSignedCopy = async () => {
    setSaving(true);
    try {
      const outBytes = await exportAnnotatedPdf(initialBytes, edits, true);
      await onOverwritePdf(entry.id, outBytes);
      setEdits({
        acroValues: {},
        texts: [],
        stamps: [],
        signatures: [],
        strokes: [],
      });
      setSelectedItemId(null);
      showToast('PDF finalisé et enregistré directement sur le fichier source.');
    } catch (err) {
      showToast(
        err instanceof Error
          ? err.message
          : 'Impossible de finaliser ce PDF.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleExport = async () => {
    setSaving(true);
    try {
      const outBytes = await exportAnnotatedPdf(initialBytes, edits, true);
      await onExportPdf(entry.name, outBytes);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-40 bg-slate-900 flex flex-col">
      {/* Top Studio Header */}
      <div className="bg-slate-950 text-white border-b border-slate-800 px-3 sm:px-5 pt-safe">
        <div className="h-14 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={onClose}
              aria-label="Retour au gestionnaire"
              className="min-w-[44px] min-h-[44px] -ml-2 flex items-center justify-center rounded-xl hover:bg-slate-800 transition-colors shrink-0"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-semibold truncate">
                {entry.name}
              </h2>
              <p className="text-[11px] text-slate-400 tabular-nums">
                Page {activePage} / {pagesMeta.length || 1}
                {acroFields.length > 0
                  ? ` · ${acroFields.length} champ${acroFields.length > 1 ? 's' : ''} détecté${acroFields.length > 1 ? 's' : ''}`
                  : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <div className="hidden md:flex items-center gap-1 bg-slate-900 rounded-xl p-1 border border-slate-800 mr-2">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.15).toFixed(2))))}
                aria-label="Dézoomer"
                className="w-8 h-8 flex items-center justify-center rounded-lg hover:bg-slate-800"
              >
                <ZoomOut className="w-4 h-4" />
              </button>
              <span className="text-xs font-mono tabular-nums px-1.5">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(2.2, Number((z + 0.15).toFixed(2))))}
                aria-label="Zoomer"
                className="w-8 h-8 flex items-center justify-center rounded-lg hover:bg-slate-800"
              >
                <ZoomIn className="w-4 h-4" />
              </button>
            </div>

            <button
              type="button"
              disabled={saving}
              onClick={handleSaveOverwrite}
              className="h-10 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs sm:text-sm font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <Save className="w-4 h-4 text-sky-400" />
              <span className="hidden sm:inline">Enregistrer</span>
            </button>

            <button
              type="button"
              disabled={saving}
              onClick={handleSaveSignedCopy}
              className="h-10 px-3 rounded-xl bg-sky-600 hover:bg-sky-500 text-xs sm:text-sm font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <FileCheck2 className="w-4 h-4" />
              <span>Finaliser PDF</span>
            </button>

            {onDelete && (
              <button
                type="button"
                disabled={saving || deletingFile}
                onClick={() => setConfirmDeleteOpen(true)}
                aria-label="Supprimer le PDF"
                title="Supprimer"
                className="min-w-[40px] h-10 px-2.5 rounded-xl bg-rose-950/70 border border-rose-700/70 text-rose-200 hover:bg-rose-700 hover:text-white flex items-center gap-1.5 text-xs font-semibold transition-colors"
              >
                <Trash2 className="w-4 h-4" />
                <span className="hidden sm:inline">Supprimer</span>
              </button>
            )}

            <button
              type="button"
              disabled={saving}
              onClick={handleExport}
              aria-label="Exporter ou partager le PDF"
              className="min-w-[40px] h-10 px-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 flex items-center justify-center transition-colors"
            >
              <Download className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Editing Tools Bar */}
        <div className="py-2 flex items-center gap-2 overflow-x-auto no-scrollbar border-t border-slate-800/80">
          <button
            type="button"
            onClick={() => setTool('read')}
            className={`h-9 px-3 rounded-lg text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
              tool === 'read'
                ? 'bg-sky-600 text-white'
                : 'bg-slate-900 text-slate-300 hover:bg-slate-800'
            }`}
          >
            <MousePointer className="w-3.5 h-3.5" />
            Lire
          </button>

          <button
            type="button"
            onClick={() => setTool('fill')}
            className={`h-9 px-3 rounded-lg text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
              tool === 'fill'
                ? 'bg-sky-600 text-white'
                : 'bg-slate-900 text-slate-300 hover:bg-slate-800'
            }`}
          >
            <Type className="w-3.5 h-3.5" />
            Remplir / Texte
          </button>

          <button
            type="button"
            onClick={() => {
              setTool('sign');
              setSigPadOpen(true);
            }}
            className={`h-9 px-3 rounded-lg text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
              tool === 'sign'
                ? 'bg-indigo-600 text-white'
                : 'bg-slate-900 text-slate-300 hover:bg-slate-800'
            }`}
          >
            <PenTool className="w-3.5 h-3.5" />
            Signer
          </button>

          <button
            type="button"
            onClick={() => setTool('stamp')}
            className={`h-9 px-3 rounded-lg text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
              tool === 'stamp'
                ? 'bg-emerald-600 text-white'
                : 'bg-slate-900 text-slate-300 hover:bg-slate-800'
            }`}
          >
            <Stamp className="w-3.5 h-3.5" />
            Tampons
          </button>

          <button
            type="button"
            onClick={() => setTool('highlight')}
            className={`h-9 px-3 rounded-lg text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
              tool === 'highlight'
                ? 'bg-amber-500 text-slate-950'
                : 'bg-slate-900 text-slate-300 hover:bg-slate-800'
            }`}
          >
            <Highlighter className="w-3.5 h-3.5" />
            Surligner
          </button>

          <button
            type="button"
            onClick={() => setTool('pen')}
            className={`h-9 px-3 rounded-lg text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
              tool === 'pen'
                ? 'bg-blue-600 text-white'
                : 'bg-slate-900 text-slate-300 hover:bg-slate-800'
            }`}
          >
            <PenTool className="w-3.5 h-3.5" />
            Stylo
          </button>

          {/* Contextual Sub-options */}
          {tool === 'fill' && (
            <div className="flex items-center gap-2 pl-2 border-l border-slate-800 shrink-0">
              <select
                value={fontSize}
                onChange={(e) => setFontSize(Number(e.target.value))}
                className="h-8 bg-slate-900 border border-slate-700 rounded-lg px-2 text-xs text-slate-200"
              >
                <option value={10}>10 pt</option>
                <option value={13}>13 pt</option>
                <option value={16}>16 pt</option>
                <option value={20}>20 pt</option>
              </select>
              {['#0f172a', '#1d4ed8', '#b91c1c'].map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setTextColor(c)}
                  className={`w-6 h-6 rounded-full border-2 ${
                    textColor === c ? 'border-white scale-110' : 'border-slate-700'
                  }`}
                  style={{ backgroundColor: c }}
                />
              ))}
            </div>
          )}

          {tool === 'stamp' && (
            <div className="flex items-center gap-1.5 pl-2 border-l border-slate-800 shrink-0">
              <button
                type="button"
                onClick={() => setStampPreset('check')}
                className={`h-8 px-2.5 rounded-lg text-xs flex items-center gap-1 ${
                  stampPreset === 'check' ? 'bg-white text-slate-900' : 'bg-slate-800 text-slate-300'
                }`}
              >
                <Check className="w-3.5 h-3.5" /> Cocher
              </button>
              <button
                type="button"
                onClick={() => setStampPreset('cross')}
                className={`h-8 px-2.5 rounded-lg text-xs flex items-center gap-1 ${
                  stampPreset === 'cross' ? 'bg-white text-slate-900' : 'bg-slate-800 text-slate-300'
                }`}
              >
                <X className="w-3.5 h-3.5" /> Croix
              </button>
              <button
                type="button"
                onClick={() => setStampPreset('date')}
                className={`h-8 px-2.5 rounded-lg text-xs flex items-center gap-1 ${
                  stampPreset === 'date' ? 'bg-white text-slate-900' : 'bg-slate-800 text-slate-300'
                }`}
              >
                <Calendar className="w-3.5 h-3.5" /> Date
              </button>
              <button
                type="button"
                onClick={() => setStampPreset('approved')}
                className={`h-8 px-2.5 rounded-lg text-xs ${
                  stampPreset === 'approved' ? 'bg-white text-slate-900' : 'bg-slate-800 text-slate-300'
                }`}
              >
                Approuvé
              </button>
            </div>
          )}

          {(tool === 'pen' || tool === 'highlight') && edits.strokes.length > 0 && (
            <button
              type="button"
              onClick={undoLastStroke}
              className="h-8 px-2.5 rounded-lg bg-slate-800 text-slate-200 text-xs flex items-center gap-1 shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Annuler trait
            </button>
          )}

          {tool === 'pen' && (
            <div className="flex items-center gap-1.5 pl-2 border-l border-slate-800 shrink-0">
              {['#1d4ed8', '#dc2626', '#0f172a'].map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setPenColor(c)}
                  className={`w-6 h-6 rounded-full border-2 ${
                    penColor === c ? 'border-white scale-110' : 'border-slate-700'
                  }`}
                  style={{ backgroundColor: c }}
                />
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Contextual Helper Strip */}
      <div className="bg-slate-800/90 text-slate-200 text-xs px-4 py-1.5 flex items-center justify-between gap-2">
        <span className="truncate">
          {tool === 'read' && 'Mode lecture — Faites défiler les pages du document.'}
          {tool === 'fill' &&
            'Remplissez directement les zones bleues du formulaire ou touchez n’importe où pour ajouter du texte.'}
          {tool === 'sign' &&
            (pendingSigUrl
              ? 'Touchez l’endroit du PDF où vous souhaitez apposer votre signature.'
              : 'Choisissez ou dessinez une signature à apposer.')}
          {tool === 'stamp' &&
            'Touchez la page pour poser le tampon sélectionné (✓, ✗, Date, Approuvé).'}
          {tool === 'highlight' && 'Glissez sur le texte pour surligner en jaune.'}
          {tool === 'pen' && 'Tracez librement vos annotations manuscrites sur la page.'}
        </span>

        {tool === 'sign' && !pendingSigUrl && (
          <button
            type="button"
            onClick={() => setSigPadOpen(true)}
            className="px-2.5 py-1 rounded bg-indigo-500 text-white font-medium shrink-0 flex items-center gap-1"
          >
            <Plus className="w-3.5 h-3.5" /> Signature
          </button>
        )}
      </div>

      {/* Scrollable Document Viewport */}
      <div className="flex-1 overflow-auto bg-slate-800 p-3 sm:p-6">
        {loadError ? (
          <div className="max-w-md mx-auto mt-12 bg-white rounded-2xl p-6 text-center space-y-3">
            <p className="text-base font-semibold text-slate-900">
              Erreur de lecture PDF
            </p>
            <p className="text-sm text-slate-600">{loadError}</p>
            <button
              type="button"
              onClick={onClose}
              className="h-10 px-5 rounded-xl bg-slate-900 text-white text-sm font-medium"
            >
              Fermer
            </button>
          </div>
        ) : (
          <div className="flex flex-col items-center gap-6 pb-16">
            {pagesMeta.map((meta) => {
              const pageW = Math.floor(meta.width * zoom);
              const pageH = Math.floor(meta.height * zoom);
              const pageAcro = acroFields.filter((f) => f.pageIndex === meta.pageIndex);
              const pageTexts = edits.texts.filter((t) => t.pageIndex === meta.pageIndex);
              const pageStamps = edits.stamps.filter((s) => s.pageIndex === meta.pageIndex);
              const pageSigs = edits.signatures.filter((s) => s.pageIndex === meta.pageIndex);
              const pageStrokes = edits.strokes.filter((s) => s.pageIndex === meta.pageIndex);

              return (
                <div
                  key={meta.pageIndex}
                  className="relative bg-white shadow-2xl rounded-sm overflow-hidden"
                  style={{ width: pageW, height: pageH }}
                >
                  <canvas
                    ref={(el) => {
                      canvasRefs.current[meta.pageIndex] = el;
                    }}
                    className="block"
                  />

                  {/* Freehand SVG Strokes Layer */}
                  <svg
                    viewBox="0 0 100 100"
                    preserveAspectRatio="none"
                    className="absolute inset-0 w-full h-full pointer-events-none"
                  >
                    {pageStrokes.map((stroke) => {
                      const d = stroke.points
                        .map(
                          (pt, idx) =>
                            `${idx === 0 ? 'M' : 'L'} ${(pt.xRatio * 100).toFixed(2)} ${(
                              pt.yRatio * 100
                            ).toFixed(2)}`
                        )
                        .join(' ');
                      return (
                        <path
                          key={stroke.id}
                          d={d}
                          fill="none"
                          stroke={stroke.color}
                          strokeOpacity={stroke.isHighlight ? 0.42 : 0.92}
                          strokeWidth={stroke.isHighlight ? 2.4 : 0.45}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      );
                    })}
                  </svg>

                  {/* Interactive Overlay Layer */}
                  <div
                    data-page-overlay="true"
                    onClick={(e) => handlePageOverlayClick(e, meta.pageIndex)}
                    onPointerDown={(e) => handleDrawPointerDown(e, meta.pageIndex)}
                    onPointerMove={handleDrawPointerMove}
                    onPointerUp={handleDrawPointerUp}
                    className={`absolute inset-0 ${
                      tool === 'pen' || tool === 'highlight'
                        ? 'touch-none cursor-crosshair'
                        : tool === 'fill' || tool === 'stamp' || (tool === 'sign' && pendingSigUrl)
                        ? 'cursor-copy'
                        : 'cursor-default'
                    }`}
                  >
                    {/* Real AcroForm Interactive Fields */}
                    {pageAcro.map((field) => {
                      const val = edits.acroValues[field.name];
                      const style: React.CSSProperties = {
                        left: `${field.xRatio * 100}%`,
                        top: `${field.yRatio * 100}%`,
                        width: `${field.wRatio * 100}%`,
                        height: `${field.hRatio * 100}%`,
                      };

                      if (field.kind === 'checkbox') {
                        return (
                          <label
                            key={field.name}
                            data-annotation-item="true"
                            style={style}
                            className="absolute flex items-center justify-center bg-sky-100/60 hover:bg-sky-200/70 border border-sky-400/70 rounded-xs cursor-pointer"
                          >
                            <input
                              type="checkbox"
                              checked={Boolean(val)}
                              onChange={(e) =>
                                setEdits((prev) => ({
                                  ...prev,
                                  acroValues: {
                                    ...prev.acroValues,
                                    [field.name]: e.target.checked,
                                  },
                                }))
                              }
                              className="w-full h-full accent-sky-600 cursor-pointer"
                            />
                          </label>
                        );
                      }

                      if (field.kind === 'dropdown' && field.options) {
                        return (
                          <select
                            key={field.name}
                            data-annotation-item="true"
                            style={style}
                            value={typeof val === 'string' ? val : ''}
                            onChange={(e) =>
                              setEdits((prev) => ({
                                ...prev,
                                acroValues: {
                                  ...prev.acroValues,
                                  [field.name]: e.target.value,
                                },
                              }))
                            }
                            className="absolute bg-sky-50/85 border border-sky-400/70 text-slate-900 text-xs px-1 rounded-xs focus:outline-none focus:ring-2 focus:ring-sky-500"
                          >
                            <option value="">Sélectionner...</option>
                            {field.options.map((opt) => (
                              <option key={opt} value={opt}>
                                {opt}
                              </option>
                            ))}
                          </select>
                        );
                      }

                      return (
                        <input
                          key={field.name}
                          type="text"
                          data-annotation-item="true"
                          style={{
                            ...style,
                            fontSize: `${Math.max(10, Math.round(11 * zoom))}px`,
                          }}
                          value={typeof val === 'string' ? val : ''}
                          placeholder={field.name.replace(/_/g, ' ')}
                          onChange={(e) =>
                            setEdits((prev) => ({
                              ...prev,
                              acroValues: {
                                ...prev.acroValues,
                                [field.name]: e.target.value,
                              },
                            }))
                          }
                          className="absolute bg-sky-50/75 hover:bg-sky-100/80 focus:bg-white border border-sky-400/60 focus:border-sky-600 text-slate-900 px-1.5 rounded-xs focus:outline-none transition-colors"
                        />
                      );
                    })}

                    {/* Placed Free-Form Text Boxes */}
                    {pageTexts.map((t) => {
                      const isSelected = selectedItemId === t.id;
                      return (
                        <div
                          key={t.id}
                          data-annotation-item="true"
                          style={{
                            left: `${t.xRatio * 100}%`,
                            top: `${t.yRatio * 100}%`,
                          }}
                          onPointerDown={(e) =>
                            startDrag(e, {
                              kind: 'text',
                              id: t.id,
                              pageIndex: meta.pageIndex,
                              origXRatio: t.xRatio,
                              origYRatio: t.yRatio,
                            })
                          }
                          className={`absolute group cursor-move ${
                            isSelected
                              ? 'ring-2 ring-sky-500 bg-white/95 rounded px-1'
                              : 'hover:ring-1 hover:ring-sky-400 rounded px-0.5'
                          }`}
                        >
                          <input
                            type="text"
                            value={t.text}
                            onChange={(e) =>
                              setEdits((prev) => ({
                                ...prev,
                                texts: prev.texts.map((item) =>
                                  item.id === t.id ? { ...item, text: e.target.value } : item
                                ),
                              }))
                            }
                            style={{
                              fontSize: `${Math.round(t.fontSize * zoom)}px`,
                              color: t.color,
                              width: `${Math.max(90, t.text.length * t.fontSize * 0.62 * zoom)}px`,
                            }}
                            className="bg-transparent font-medium focus:outline-none"
                          />
                          {isSelected && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                deleteAnnotation(t.id);
                              }}
                              aria-label="Supprimer texte"
                              className="absolute -top-3 -right-3 w-6 h-6 rounded-full bg-rose-600 text-white flex items-center justify-center shadow"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      );
                    })}

                    {/* Placed Stamps */}
                    {pageStamps.map((s) => {
                      const isSelected = selectedItemId === s.id;
                      return (
                        <div
                          key={s.id}
                          data-annotation-item="true"
                          style={{
                            left: `${s.xRatio * 100}%`,
                            top: `${s.yRatio * 100}%`,
                            color: s.color,
                          }}
                          onPointerDown={(e) =>
                            startDrag(e, {
                              kind: 'stamp',
                              id: s.id,
                              pageIndex: meta.pageIndex,
                              origXRatio: s.xRatio,
                              origYRatio: s.yRatio,
                            })
                          }
                          className={`absolute select-none cursor-move font-bold ${
                            s.kind === 'approved'
                              ? 'border-2 border-emerald-600 px-2 py-0.5 rounded text-xs tracking-wider'
                              : 'text-base'
                          } ${isSelected ? 'ring-2 ring-sky-500 rounded' : ''}`}
                        >
                          {s.label}
                          {isSelected && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                deleteAnnotation(s.id);
                              }}
                              aria-label="Supprimer tampon"
                              className="absolute -top-3 -right-3 w-6 h-6 rounded-full bg-rose-600 text-white flex items-center justify-center shadow"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      );
                    })}

                    {/* Placed Signatures (Draggable & Resizable) */}
                    {pageSigs.map((sig) => {
                      const isSelected = selectedItemId === sig.id;
                      return (
                        <div
                          key={sig.id}
                          data-annotation-item="true"
                          style={{
                            left: `${sig.xRatio * 100}%`,
                            top: `${sig.yRatio * 100}%`,
                            width: `${sig.wRatio * 100}%`,
                            height: `${sig.hRatio * 100}%`,
                          }}
                          onPointerDown={(e) =>
                            startDrag(e, {
                              kind: 'signature',
                              id: sig.id,
                              pageIndex: meta.pageIndex,
                              origXRatio: sig.xRatio,
                              origYRatio: sig.yRatio,
                            })
                          }
                          className={`absolute cursor-move select-none ${
                            isSelected
                              ? 'ring-2 ring-indigo-500 bg-indigo-50/20 rounded'
                              : 'hover:ring-1 hover:ring-indigo-400 rounded'
                          }`}
                        >
                          <img
                            src={sig.dataUrl}
                            alt="Signature apposée"
                            draggable={false}
                            className="w-full h-full object-contain pointer-events-none"
                          />
                          {isSelected && (
                            <>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  deleteAnnotation(sig.id);
                                }}
                                aria-label="Supprimer la signature"
                                className="absolute -top-3 -right-3 w-6 h-6 rounded-full bg-rose-600 text-white flex items-center justify-center shadow"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                              <div
                                onPointerDown={(e) =>
                                  startDrag(e, {
                                    kind: 'sig-resize',
                                    id: sig.id,
                                    pageIndex: meta.pageIndex,
                                    origXRatio: sig.xRatio,
                                    origYRatio: sig.yRatio,
                                    origWRatio: sig.wRatio,
                                    origHRatio: sig.hRatio,
                                  })
                                }
                                title="Redimensionner"
                                className="absolute -bottom-2 -right-2 w-5 h-5 rounded-full bg-indigo-600 border-2 border-white cursor-nwse-resize shadow"
                              />
                            </>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Floating Mobile Zoom Controls */}
      <div className="md:hidden fixed bottom-4 right-4 z-30 flex items-center gap-1 bg-slate-950/90 text-white rounded-full px-2 py-1 shadow-lg border border-slate-700">
        <button
          type="button"
          onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.15).toFixed(2))))}
          aria-label="Dézoomer"
          className="w-9 h-9 flex items-center justify-center"
        >
          <ZoomOut className="w-4 h-4" />
        </button>
        <span className="text-xs font-mono tabular-nums px-1">
          {Math.round(zoom * 100)}%
        </span>
        <button
          type="button"
          onClick={() => setZoom((z) => Math.min(2.2, Number((z + 0.15).toFixed(2))))}
          aria-label="Zoomer"
          className="w-9 h-9 flex items-center justify-center"
        >
          <ZoomIn className="w-4 h-4" />
        </button>
      </div>

      {toastMsg && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 bg-slate-950 text-white text-xs sm:text-sm font-medium px-4 py-2.5 rounded-xl shadow-xl border border-slate-700">
          {toastMsg}
        </div>
      )}

      {sigPadOpen && (
        <SignaturePadModal
          savedSignatures={savedSignatures}
          onClose={() => setSigPadOpen(false)}
          onSelectSignature={(dataUrl) => {
            setPendingSigUrl(dataUrl);
            setSigPadOpen(false);
            setTool('sign');
            showToast('Touchez le document PDF pour placer votre signature.');
          }}
          onSaveSignatureProfile={onSaveSignatureProfile}
          onDeleteSignatureProfile={onDeleteSignatureProfile}
        />
      )}

      {confirmDeleteOpen && onDelete && (
        <div className="fixed inset-0 z-[60] bg-slate-950/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-white text-slate-900 rounded-2xl shadow-2xl p-5 space-y-4">
            <h3 className="text-base font-semibold text-slate-900">
              Supprimer ce fichier ?
            </h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              Voulez-vous vraiment supprimer « {entry.name} » ?
            </p>
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                disabled={deletingFile}
                onClick={() => setConfirmDeleteOpen(false)}
                className="flex-1 h-10 rounded-xl border border-slate-200 text-slate-700 text-xs font-semibold hover:bg-slate-50"
              >
                Annuler
              </button>
              <button
                type="button"
                disabled={deletingFile}
                onClick={async () => {
                  setDeletingFile(true);
                  try {
                    await onDelete();
                    setConfirmDeleteOpen(false);
                    onClose();
                  } finally {
                    setDeletingFile(false);
                  }
                }}
                className="flex-1 h-10 rounded-xl bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700 disabled:opacity-60"
              >
                {deletingFile ? 'Suppression...' : 'Supprimer'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
