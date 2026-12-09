import { useState, useEffect } from 'react';
import { Trash2, Loader2 } from 'lucide-react';
import ModalShell from './ModalShell';

/**
 * Shared confirmation modal for deleting media items (movies, shows, artists, albums, books, authors, files).
 */
export default function DeleteMediaModal({
  open,
  onClose,
  onConfirm,
  title,
  itemName,
  description,
  showDeleteFiles = true,
  deleteFilesLabel = 'Also delete all files from disk',
  confirmLabel = 'Delete',
  deleting = false,
}) {
  const [deleteFiles, setDeleteFiles] = useState(false);

  useEffect(() => {
    if (!open) setDeleteFiles(false);
  }, [open]);

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      size="md"
      title={title || `Delete ${itemName || ''}`}
      icon={<Trash2 className="w-5 h-5 text-rose-400" />}
    >
      <div className="space-y-4 text-sm text-slate-300">
        <p>
          Are you sure you want to remove <strong className="text-white">{itemName}</strong> from your library?
        </p>
        {description && (
          <p className="text-xs text-slate-400">{description}</p>
        )}

        {showDeleteFiles && (
          <label className="flex items-center gap-2.5 pt-2 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={deleteFiles}
              onChange={(e) => setDeleteFiles(e.target.checked)}
              className="w-4 h-4 rounded border-slate-700 bg-slate-900 text-rose-500 focus:ring-rose-500/30"
            />
            <span className="text-xs text-rose-300 font-medium">
              {deleteFilesLabel}
            </span>
          </label>
        )}

        <div className="flex justify-end gap-2 pt-4 border-t border-slate-800">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-400 hover:text-slate-200 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => onConfirm(deleteFiles)}
            disabled={deleting}
            className="px-4 py-2 rounded-xl text-xs font-bold bg-rose-500 hover:bg-rose-400 text-white flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
          >
            {deleting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
            {deleting ? 'Deleting...' : confirmLabel}
          </button>
        </div>
      </div>
    </ModalShell>
  );
}
