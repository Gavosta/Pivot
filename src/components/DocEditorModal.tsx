import React, { useEffect, useRef, useState } from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowLeft,
  Bold,
  CloudUpload,
  Download,
  FileText,
  Heading1,
  Heading2,
  Italic,
  List,
  ListOrdered,
  Save,
  Trash2,
  Underline,
} from 'lucide-react';
import { htmlToDocxBytes } from '../services/docEngine';

export type DocEditorTarget =
  | {
      source: 'local';
      fileId: string;
      name: string;
      parentId: string;
    }
  | {
      source: 'google-doc';
      documentId: string;
      name: string;
    };

interface DocEditorModalProps {
  target: DocEditorTarget;
  initialHtml: string;
  hasGoogleToken: boolean;
  onClose: () => void;
  onSaveLocalDocx: (
    fileId: string | null,
    name: string,
    parentId: string,
    bytes: Uint8Array
  ) => Promise<string | void>;
  onSaveGoogleDoc: (documentId: string, html: string) => Promise<void>;
  onUploadToGoogleDrive: (title: string, docxBytes: Uint8Array) => Promise<void>;
  onExportDocx: (name: string, bytes: Uint8Array) => Promise<void>;
  onRequestGoogleSignIn: () => Promise<boolean>;
  onDelete?: () => Promise<void> | void;
}

export const DocEditorModal: React.FC<DocEditorModalProps> = ({
  target,
  initialHtml,
  hasGoogleToken,
  onClose,
  onSaveLocalDocx,
  onSaveGoogleDoc,
  onUploadToGoogleDrive,
  onExportDocx,
  onRequestGoogleSignIn,
  onDelete,
}) => {
  const editorRef = useRef<HTMLDivElement | null>(null);
  const [docTitle, setDocTitle] = useState(target.name);
  const [wordCount, setWordCount] = useState(0);
  const [charCount, setCharCount] = useState(0);
  const [saving, setSaving] = useState(false);
  const [deletingDoc, setDeletingDoc] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [confirmGoogleDialog, setConfirmGoogleDialog] = useState<{
    title: string;
    description: string;
    actionLabel: string;
    onConfirm: () => Promise<void>;
  } | null>(null);

  const showToast = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(null), 2800);
  };

  const updateCounts = () => {
    const text = editorRef.current?.innerText || '';
    const trimmed = text.trim();
    setCharCount(trimmed.length);
    setWordCount(trimmed ? trimmed.split(/\s+/).length : 0);
  };

  useEffect(() => {
    if (editorRef.current) {
      editorRef.current.innerHTML = initialHtml || '<p></p>';
      updateCounts();
    }
  }, [initialHtml]);

  const execFormat = (command: string, value?: string) => {
    editorRef.current?.focus();
    document.execCommand(command, false, value);
    updateCounts();
  };

  const getCurrentHtml = () => editorRef.current?.innerHTML || '<p></p>';

  const buildDocxFilename = () => {
    const clean = docTitle.trim() || 'Document';
    if (clean.toLowerCase().endsWith('.docx')) return clean;
    if (clean.toLowerCase().endsWith('.doc')) return `${clean}x`;
    return `${clean}.docx`;
  };

  const handleSaveLocally = async () => {
    setSaving(true);
    try {
      const docxBytes = await htmlToDocxBytes(getCurrentHtml());
      const finalName = buildDocxFilename();
      if (target.source === 'local') {
        await onSaveLocalDocx(target.fileId, finalName, target.parentId, docxBytes);
        showToast(`Document enregistré : ${finalName}`);
      } else {
        await onSaveLocalDocx(null, finalName, 'root-documents', docxBytes);
        showToast(`Copie locale enregistrée dans Documents : ${finalName}`);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Erreur lors de la sauvegarde.');
    } finally {
      setSaving(false);
    }
  };

  const handleExport = async () => {
    setSaving(true);
    try {
      const docxBytes = await htmlToDocxBytes(getCurrentHtml());
      await onExportDocx(buildDocxFilename(), docxBytes);
    } finally {
      setSaving(false);
    }
  };

  const handleSaveToGoogle = async () => {
    if (!hasGoogleToken) {
      const ok = await onRequestGoogleSignIn();
      if (!ok) return;
    }

    const html = getCurrentHtml();
    if (target.source === 'google-doc') {
      setConfirmGoogleDialog({
        title: 'Mettre à jour ce document Google Docs ?',
        description: `Les modifications apportées à « ${docTitle} » vont remplacer le contenu du document sur votre Google Drive.`,
        actionLabel: 'Confirmer la mise à jour',
        onConfirm: async () => {
          setSaving(true);
          try {
            await onSaveGoogleDoc(target.documentId, html);
            showToast('Google Doc mis à jour avec succès.');
          } catch (err) {
            showToast(err instanceof Error ? err.message : 'Erreur de mise à jour Google Docs.');
          } finally {
            setSaving(false);
          }
        },
      });
    } else {
      setConfirmGoogleDialog({
        title: 'Enregistrer sur Google Drive ?',
        description: `Un fichier Word « ${buildDocxFilename()} » contenant vos modifications sera enregistré dans votre Google Drive.`,
        actionLabel: 'Envoyer vers Google Drive',
        onConfirm: async () => {
          setSaving(true);
          try {
            const docxBytes = await htmlToDocxBytes(html);
            await onUploadToGoogleDrive(buildDocxFilename(), docxBytes);
            showToast('Document sauvegardé sur Google Drive.');
          } catch (err) {
            showToast(err instanceof Error ? err.message : 'Erreur lors de l’envoi sur Drive.');
          } finally {
            setSaving(false);
          }
        },
      });
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-100 flex flex-col">
      {/* Top Document Bar */}
      <div className="bg-white border-b border-slate-200 px-3 sm:px-5 pt-safe">
        <div className="h-14 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <button
              type="button"
              onClick={onClose}
              aria-label="Retour au gestionnaire"
              className="min-w-[44px] min-h-[44px] -ml-2 flex items-center justify-center rounded-xl text-slate-700 hover:bg-slate-100 shrink-0"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <div className="w-9 h-9 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
              <FileText className="w-5 h-5" />
            </div>
            <div className="min-w-0 flex-1">
              <input
                type="text"
                value={docTitle}
                onChange={(e) => setDocTitle(e.target.value)}
                disabled={target.source === 'google-doc'}
                className="w-full text-sm sm:text-base font-semibold text-slate-900 bg-transparent focus:outline-none focus:underline truncate"
              />
              <p className="text-[11px] text-slate-500 tabular-nums truncate">
                {target.source === 'google-doc' ? 'Google Docs' : 'Document Word (.docx)'} · {wordCount} mot{wordCount > 1 ? 's' : ''} · {charCount} car.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={saving}
              onClick={handleSaveLocally}
              className="h-10 px-3 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs sm:text-sm font-semibold flex items-center gap-1.5 whitespace-nowrap transition-colors"
            >
              <Save className="w-4 h-4" />
              <span className="hidden sm:inline">
                {target.source === 'google-doc' ? 'Copie .docx' : 'Enregistrer'}
              </span>
            </button>

            <button
              type="button"
              disabled={saving}
              onClick={handleSaveToGoogle}
              className="h-10 px-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs sm:text-sm font-semibold flex items-center gap-1.5 whitespace-nowrap transition-colors"
            >
              <CloudUpload className="w-4 h-4" />
              <span>{target.source === 'google-doc' ? 'Sauver Google' : 'Google Drive'}</span>
            </button>

            {onDelete && (
              <button
                type="button"
                disabled={saving || deletingDoc}
                onClick={() => setConfirmDeleteOpen(true)}
                aria-label="Supprimer le document"
                title="Supprimer"
                className="min-w-[40px] h-10 px-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 hover:bg-rose-100 flex items-center gap-1.5 text-xs font-semibold transition-colors"
              >
                <Trash2 className="w-4 h-4" />
                <span className="hidden sm:inline">Supprimer</span>
              </button>
            )}

            <button
              type="button"
              disabled={saving}
              onClick={handleExport}
              aria-label="Télécharger en .docx"
              className="min-w-[40px] h-10 px-2.5 rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 flex items-center justify-center"
            >
              <Download className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Rich Text Formatting Toolbar */}
        <div className="py-1.5 flex items-center gap-1 overflow-x-auto border-t border-slate-100">
          <button
            type="button"
            onMouseDown={(e) => {
              e.preventDefault();
              execFormat('formatBlock', '<h1>');
            }}
            title="Titre 1"
            className="min-w-[38px] h-9 px-2 rounded-lg text-slate-700 hover:bg-slate-100 flex items-center justify-center"
          >
            <Heading1 className="w-4 h-4" />
          </button>
          <button
            type="button"
            onMouseDown={(e) => {
              e.preventDefault();
              execFormat('formatBlock', '<h2>');
            }}
            title="Titre 2"
            className="min-w-[38px] h-9 px-2 rounded-lg text-slate-700 hover:bg-slate-100 flex items-center justify-center"
          >
            <Heading2 className="w-4 h-4" />
          </button>
          <button
            type="button"
            onMouseDown={(e) => {
              e.preventDefault();
              execFormat('formatBlock', '<p>');
            }}
            title="Paragraphe normal"
            className="h-9 px-2.5 rounded-lg text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap"
          >
            Texte
          </button>

          <div className="w-px h-5 bg-slate-200 mx-1 shrink-0" />

          <button
            type="button"
            onMouseDown={(e) => {
              e.preventDefault();
              execFormat('bold');
            }}
            title="Gras"
            className="min-w-[38px] h-9 rounded-lg text-slate-700 hover:bg-slate-100 flex items-center justify-center"
          >
            <Bold className="w-4 h-4" />
          </button>
          <button
            type="button"
            onMouseDown={(e) => {
              e.preventDefault();
              execFormat('italic');
            }}
            title="Italique"
            className="min-w-[38px] h-9 rounded-lg text-slate-700 hover:bg-slate-100 flex items-center justify-center"
          >
            <Italic className="w-4 h-4" />
          </button>
          <button
            type="button"
            onMouseDown={(e) => {
              e.preventDefault();
              execFormat('underline');
            }}
            title="Souligné"
            className="min-w-[38px] h-9 rounded-lg text-slate-700 hover:bg-slate-100 flex items-center justify-center"
          >
            <Underline className="w-4 h-4" />
          </button>

          <div className="w-px h-5 bg-slate-200 mx-1 shrink-0" />

          <button
            type="button"
            onMouseDown={(e) => {
              e.preventDefault();
              execFormat('insertUnorderedList');
            }}
            title="Liste à puces"
            className="min-w-[38px] h-9 rounded-lg text-slate-700 hover:bg-slate-100 flex items-center justify-center"
          >
            <List className="w-4 h-4" />
          </button>
          <button
            type="button"
            onMouseDown={(e) => {
              e.preventDefault();
              execFormat('insertOrderedList');
            }}
            title="Liste numérotée"
            className="min-w-[38px] h-9 rounded-lg text-slate-700 hover:bg-slate-100 flex items-center justify-center"
          >
            <ListOrdered className="w-4 h-4" />
          </button>

          <div className="w-px h-5 bg-slate-200 mx-1 shrink-0" />

          <button
            type="button"
            onMouseDown={(e) => {
              e.preventDefault();
              execFormat('justifyLeft');
            }}
            title="Aligner à gauche"
            className="min-w-[38px] h-9 rounded-lg text-slate-700 hover:bg-slate-100 flex items-center justify-center"
          >
            <AlignLeft className="w-4 h-4" />
          </button>
          <button
            type="button"
            onMouseDown={(e) => {
              e.preventDefault();
              execFormat('justifyCenter');
            }}
            title="Centrer"
            className="min-w-[38px] h-9 rounded-lg text-slate-700 hover:bg-slate-100 flex items-center justify-center"
          >
            <AlignCenter className="w-4 h-4" />
          </button>
          <button
            type="button"
            onMouseDown={(e) => {
              e.preventDefault();
              execFormat('justifyRight');
            }}
            title="Aligner à droite"
            className="min-w-[38px] h-9 rounded-lg text-slate-700 hover:bg-slate-100 flex items-center justify-center"
          >
            <AlignRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Document Page Canvas */}
      <div className="flex-1 overflow-y-auto p-3 sm:p-8">
        <div className="max-w-3xl mx-auto bg-white rounded-xl shadow-sm border border-slate-200 min-h-[75vh] p-6 sm:p-12">
          <div
            ref={editorRef}
            contentEditable
            suppressContentEditableWarning
            onInput={updateCounts}
            className="outline-none prose prose-slate max-w-none text-slate-800 leading-relaxed min-h-[65vh] [&_h1]:text-2xl [&_h1]:font-bold [&_h1]:text-slate-900 [&_h1]:mb-3 [&_h2]:text-lg [&_h2]:font-semibold [&_h2]:text-slate-900 [&_h2]:mt-5 [&_h2]:mb-2 [&_h3]:text-base [&_h3]:font-semibold [&_h3]:mt-4 [&_p]:mb-3 [&_ul]:list-disc [&_ul]:pl-6 [&_ul]:mb-3 [&_ol]:list-decimal [&_ol]:pl-6 [&_ol]:mb-3"
          />
        </div>
      </div>

      {/* Mandatory Confirmation Dialog for Google Workspace Mutation */}
      {confirmGoogleDialog && (
        <div className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl p-5 space-y-4">
            <h3 className="text-base font-semibold text-slate-900">
              {confirmGoogleDialog.title}
            </h3>
            <p className="text-sm text-slate-600">
              {confirmGoogleDialog.description}
            </p>
            <div className="flex items-center gap-3 pt-1">
              <button
                type="button"
                onClick={() => setConfirmGoogleDialog(null)}
                className="flex-1 h-11 rounded-xl border border-slate-200 text-slate-700 text-sm font-medium hover:bg-slate-50"
              >
                Annuler
              </button>
              <button
                type="button"
                onClick={async () => {
                  const fn = confirmGoogleDialog.onConfirm;
                  setConfirmGoogleDialog(null);
                  await fn();
                }}
                className="flex-1 h-11 rounded-xl bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700"
              >
                {confirmGoogleDialog.actionLabel}
              </button>
            </div>
          </div>
        </div>
      )}

      {confirmDeleteOpen && onDelete && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-white rounded-2xl shadow-2xl p-5 space-y-4">
            <h3 className="text-base font-semibold text-slate-900">
              Supprimer ce document ?
            </h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              Voulez-vous vraiment supprimer « {docTitle} » ?
            </p>
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                disabled={deletingDoc}
                onClick={() => setConfirmDeleteOpen(false)}
                className="flex-1 h-10 rounded-xl border border-slate-200 text-slate-700 text-xs font-semibold hover:bg-slate-50"
              >
                Annuler
              </button>
              <button
                type="button"
                disabled={deletingDoc}
                onClick={async () => {
                  setDeletingDoc(true);
                  try {
                    await onDelete();
                    setConfirmDeleteOpen(false);
                    onClose();
                  } finally {
                    setDeletingDoc(false);
                  }
                }}
                className="flex-1 h-10 rounded-xl bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700 disabled:opacity-60"
              >
                {deletingDoc ? 'Suppression...' : 'Supprimer'}
              </button>
            </div>
          </div>
        </div>
      )}

      {toastMsg && (
        <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-50 bg-slate-900 text-white text-xs sm:text-sm font-medium px-4 py-2.5 rounded-xl shadow-xl">
          {toastMsg}
        </div>
      )}
    </div>
  );
};
