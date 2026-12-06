import React, { useEffect, useRef, useState } from 'react';
import { Check, Eraser, ImagePlus, PenTool, Trash2, Type, X } from 'lucide-react';
import type { SavedSignature } from '../types/files';

interface SignaturePadModalProps {
  savedSignatures: SavedSignature[];
  onClose: () => void;
  onSelectSignature: (dataUrl: string) => void;
  onSaveSignatureProfile: (sig: SavedSignature) => Promise<void>;
  onDeleteSignatureProfile: (id: string) => Promise<void>;
}

const INK_COLORS = [
  { label: 'Noir', value: '#0f172a' },
  { label: 'Bleu encre', value: '#1d4ed8' },
  { label: 'Rouge', value: '#b91c1c' },
];

export const SignaturePadModal: React.FC<SignaturePadModalProps> = ({
  savedSignatures,
  onClose,
  onSelectSignature,
  onSaveSignatureProfile,
  onDeleteSignatureProfile,
}) => {
  const [mode, setMode] = useState<'draw' | 'type' | 'saved'>(
    savedSignatures.length > 0 ? 'saved' : 'draw'
  );
  const [inkColor, setInkColor] = useState('#1d4ed8');
  const [typedName, setTypedName] = useState('');
  const [hasDrawn, setHasDrawn] = useState(false);
  const [saveProfile, setSaveProfile] = useState(true);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const isDrawingRef = useRef(false);
  const lastPointRef = useRef<{ x: number; y: number } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (mode !== 'draw') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = canvas.getBoundingClientRect();
    canvas.width = Math.max(300, Math.floor(rect.width * dpr));
    canvas.height = Math.max(160, Math.floor(rect.height * dpr));
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.scale(dpr, dpr);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
    }
    setHasDrawn(false);
  }, [mode]);

  const getPointerPos = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    isDrawingRef.current = true;
    lastPointRef.current = getPointerPos(e);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx || !lastPointRef.current) return;

    const current = getPointerPos(e);
    ctx.strokeStyle = inkColor;
    ctx.lineWidth = 2.8;
    ctx.beginPath();
    ctx.moveTo(lastPointRef.current.x, lastPointRef.current.y);
    ctx.lineTo(current.x, current.y);
    ctx.stroke();

    lastPointRef.current = current;
    setHasDrawn(true);
  };

  const handlePointerUp = () => {
    isDrawingRef.current = false;
    lastPointRef.current = null;
  };

  const clearCanvas = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    setHasDrawn(false);
  };

  const renderTypedSignatureDataUrl = (): string | null => {
    const text = typedName.trim();
    if (!text) return null;
    const offscreen = document.createElement('canvas');
    offscreen.width = 560;
    offscreen.height = 180;
    const ctx = offscreen.getContext('2d');
    if (!ctx) return null;
    ctx.clearRect(0, 0, offscreen.width, offscreen.height);
    ctx.fillStyle = inkColor;
    ctx.font = 'italic 54px Georgia, "Times New Roman", serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, offscreen.width / 2, offscreen.height / 2);
    return offscreen.toDataURL('image/png');
  };

  const trimTransparentCanvas = (sourceCanvas: HTMLCanvasElement): string => {
    return sourceCanvas.toDataURL('image/png');
  };

  const handleConfirm = async () => {
    let dataUrl: string | null = null;
    let sigKind: 'drawn' | 'typed' = 'drawn';
    let sigName = `Signature ${new Date().toLocaleDateString('fr-FR')}`;

    if (mode === 'draw') {
      if (!hasDrawn || !canvasRef.current) return;
      dataUrl = trimTransparentCanvas(canvasRef.current);
      sigKind = 'drawn';
    } else if (mode === 'type') {
      dataUrl = renderTypedSignatureDataUrl();
      if (!dataUrl) return;
      sigKind = 'typed';
      sigName = typedName.trim();
    }

    if (!dataUrl) return;

    if (saveProfile) {
      await onSaveSignatureProfile({
        id: `sig-${crypto.randomUUID()}`,
        name: sigName,
        dataUrl,
        kind: sigKind,
        createdAt: Date.now(),
      });
    }

    onSelectSignature(dataUrl);
  };

  const handleUploadImage = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      if (!result) return;
      await onSaveSignatureProfile({
        id: `sig-${crypto.randomUUID()}`,
        name: file.name.replace(/\.[^.]+$/, ''),
        dataUrl: result,
        kind: 'image',
        createdAt: Date.now(),
      });
      onSelectSignature(result);
    };
    reader.readAsDataURL(file);
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="w-full sm:max-w-lg bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
          <h2 className="text-base font-semibold text-slate-900">
            Ajouter une signature
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="min-w-[44px] min-h-[44px] -mr-2 flex items-center justify-center rounded-full text-slate-500 hover:bg-slate-100"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {/* Mode Tabs */}
          <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-xl">
            <button
              type="button"
              onClick={() => setMode('draw')}
              className={`h-10 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                mode === 'draw'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <PenTool className="w-3.5 h-3.5" />
              Dessiner
            </button>
            <button
              type="button"
              onClick={() => setMode('type')}
              className={`h-10 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                mode === 'type'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Type className="w-3.5 h-3.5" />
              Saisir
            </button>
            <button
              type="button"
              onClick={() => setMode('saved')}
              className={`h-10 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors ${
                mode === 'saved'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Enregistrées ({savedSignatures.length})
            </button>
          </div>

          {mode !== 'saved' && (
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="text-xs font-medium text-slate-500">Encre :</span>
                {INK_COLORS.map((c) => (
                  <button
                    key={c.value}
                    type="button"
                    onClick={() => setInkColor(c.value)}
                    title={c.label}
                    className={`w-7 h-7 rounded-full border-2 transition-transform ${
                      inkColor === c.value
                        ? 'border-sky-500 scale-110'
                        : 'border-slate-200'
                    }`}
                    style={{ backgroundColor: c.value }}
                  />
                ))}
              </div>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="text-xs font-medium text-sky-600 hover:text-sky-700 flex items-center gap-1.5 py-1.5 px-2.5 rounded-lg hover:bg-sky-50"
              >
                <ImagePlus className="w-4 h-4" />
                Importer PNG
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg"
                onChange={handleUploadImage}
                className="hidden"
              />
            </div>
          )}

          {mode === 'draw' && (
            <div className="space-y-2">
              <div className="relative rounded-xl border-2 border-dashed border-slate-300 bg-slate-50/70 overflow-hidden">
                <canvas
                  ref={canvasRef}
                  onPointerDown={handlePointerDown}
                  onPointerMove={handlePointerMove}
                  onPointerUp={handlePointerUp}
                  onPointerCancel={handlePointerUp}
                  className="w-full h-44 touch-none cursor-crosshair block"
                />
                {!hasDrawn && (
                  <span className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm text-slate-400">
                    Signez ici avec le doigt, le stylet ou la souris
                  </span>
                )}
              </div>
              <div className="flex items-center justify-between">
                <label className="flex items-center gap-2 text-xs text-slate-600 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={saveProfile}
                    onChange={(e) => setSaveProfile(e.target.checked)}
                    className="w-4 h-4 accent-sky-600 rounded"
                  />
                  Mémoriser pour mes prochains PDF
                </label>
                <button
                  type="button"
                  onClick={clearCanvas}
                  className="text-xs font-medium text-slate-600 hover:text-slate-900 flex items-center gap-1 py-1.5 px-2.5 rounded-lg hover:bg-slate-100"
                >
                  <Eraser className="w-3.5 h-3.5" />
                  Effacer
                </button>
              </div>
            </div>
          )}

          {mode === 'type' && (
            <div className="space-y-3">
              <input
                type="text"
                value={typedName}
                onChange={(e) => setTypedName(e.target.value)}
                placeholder="Votre nom complet (ex. Camille Laurent)"
                className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
              <div className="h-32 rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-center px-4 overflow-hidden">
                {typedName.trim() ? (
                  <span
                    className="text-4xl italic font-serif select-none truncate"
                    style={{ color: inkColor }}
                  >
                    {typedName}
                  </span>
                ) : (
                  <span className="text-sm text-slate-400">
                    Aperçu calligraphique de la signature
                  </span>
                )}
              </div>
              <label className="flex items-center gap-2 text-xs text-slate-600 cursor-pointer">
                <input
                  type="checkbox"
                  checked={saveProfile}
                  onChange={(e) => setSaveProfile(e.target.checked)}
                  className="w-4 h-4 accent-sky-600 rounded"
                />
                Mémoriser cette signature
              </label>
            </div>
          )}

          {mode === 'saved' && (
            <div className="space-y-2.5 max-h-72 overflow-y-auto pr-1">
              {savedSignatures.length === 0 ? (
                <div className="py-8 text-center space-y-3">
                  <p className="text-sm text-slate-500">
                    Aucune signature mémorisée. Dessinez ou saisissez votre signature pour la réutiliser sur vos prochains PDF.
                  </p>
                  <button
                    type="button"
                    onClick={() => setMode('draw')}
                    className="h-10 px-4 rounded-xl bg-sky-600 text-white text-xs font-semibold hover:bg-sky-700 inline-flex items-center gap-1.5"
                  >
                    <PenTool className="w-3.5 h-3.5" />
                    Créer ma signature
                  </button>
                </div>
              ) : (
                <>
                  {savedSignatures.map((sig) => (
                    <div
                      key={sig.id}
                      className="flex items-center justify-between gap-3 p-3 rounded-xl border border-slate-200 hover:border-sky-300 hover:bg-sky-50/40 transition-colors"
                    >
                      <button
                        type="button"
                        onClick={() => onSelectSignature(sig.dataUrl)}
                        className="flex-1 flex items-center gap-3 text-left min-w-0"
                      >
                        <div className="w-28 h-14 rounded-lg bg-white border border-slate-100 flex items-center justify-center p-1 shrink-0">
                          <img
                            src={sig.dataUrl}
                            alt={sig.name}
                            className="max-h-full max-w-full object-contain"
                          />
                        </div>
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-slate-900 truncate">
                            {sig.name}
                          </p>
                          <p className="text-xs text-slate-500">
                            Toucher pour placer sur le PDF
                          </p>
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteSignatureProfile(sig.id)}
                        aria-label="Supprimer cette signature"
                        className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={() => setMode('draw')}
                    className="w-full h-10 rounded-xl border border-dashed border-sky-300 text-sky-700 hover:bg-sky-50 text-xs font-semibold flex items-center justify-center gap-1.5"
                  >
                    <PenTool className="w-3.5 h-3.5" />
                    + Dessiner / mémoriser une nouvelle signature
                  </button>
                </>
              )}
            </div>
          )}

          {mode !== 'saved' && (
            <div className="flex items-center gap-3 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="flex-1 h-11 rounded-xl border border-slate-200 text-slate-700 text-sm font-medium hover:bg-slate-50"
              >
                Annuler
              </button>
              <button
                type="button"
                onClick={handleConfirm}
                disabled={mode === 'draw' ? !hasDrawn : !typedName.trim()}
                className="flex-1 h-11 rounded-xl bg-sky-600 text-white text-sm font-semibold hover:bg-sky-700 disabled:opacity-45 flex items-center justify-center gap-1.5"
              >
                <Check className="w-4 h-4" />
                Utiliser cette signature
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
