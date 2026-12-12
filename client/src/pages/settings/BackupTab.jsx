import { useState, useRef } from 'react';
import api from '../../lib/api';
import { Download, RefreshCw, FileUp, X, Database, Trash2, AlertTriangle, ShieldAlert, Check } from 'lucide-react';
import { customAlert, customConfirm } from '../../utils/alerts';
import ModalShell from '../../components/shared/ModalShell';
import Button from '../../components/shared/Button';
import {
  SettingsSection,
  SettingRow,
  AdvancedSection,
} from '../../components/settings/layout';

export default function BackupTab() {
  const [backingUp, setBackingUp] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [restoreFile, setRestoreFile] = useState(null);
  const fileInputRef = useRef(null);

  // Purge state
  const [purgeModalOpen, setPurgeModalOpen] = useState(false);
  const [purging, setPurging] = useState(false);
  const [purgeMode, setPurgeMode] = useState('library'); // 'library' | 'full'
  const [confirmText, setConfirmText] = useState('');

  const handleBackup = async () => {
    setBackingUp(true);
    try {
      const res = await api.get('/settings/backup', { responseType: 'blob' });
      const url = window.URL.createObjectURL(new Blob([res.data]));
      const link = document.createElement('a');
      link.href = url;
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      link.setAttribute('download', `atlas-backup-${timestamp}.sqlite`);
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
      customAlert('Database backup downloaded successfully');
    } catch (err) {
      console.error('Backup failed:', err);
      customAlert('Failed to create database backup', 'error');
    } finally {
      setBackingUp(false);
    }
  };

  const handleRestore = async () => {
    if (!restoreFile) {
      customAlert('Please select a backup file first', 'warning');
      return;
    }

    const confirmed = await customConfirm(
      'This will replace the current database with the backup file. A safety copy of your current database will be saved. Continue?',
      { title: 'Restore Database', confirmText: 'Restore', cancelText: 'Cancel', type: 'warning' }
    );
    if (!confirmed) return;

    setRestoring(true);
    const reader = new FileReader();
    reader.onload = async (e) => {
      try {
        const base64 = e.target.result.split(',')[1];
        const res = await api.post('/settings/restore', { data: base64, filename: restoreFile.name });
        await customAlert(res.data.message || 'Database restored successfully.', 'success');
        setRestoreFile(null);
        if (fileInputRef.current) fileInputRef.current.value = '';
        window.location.reload();
      } catch (err) {
        console.error('Restore failed', err);
        customAlert(err.response?.data?.message || 'Failed to restore database', 'error');
      } finally {
        setRestoring(false);
      }
    };
    reader.onerror = () => {
      customAlert('Failed to read the selected file', 'error');
      setRestoring(false);
    };
    reader.readAsDataURL(restoreFile);
  };

  const isPurgeConfirmed = confirmText.trim().toUpperCase() === 'PURGE';

  const handlePurge = async () => {
    if (purgeMode === 'full' && !isPurgeConfirmed) {
      customAlert('Please type PURGE to confirm full database reset', 'warning');
      return;
    }

    setPurging(true);
    try {
      const res = await api.post('/settings/database/purge', { mode: purgeMode });
      if (res.data.status === 'success') {
        setPurgeModalOpen(false);
        await customAlert(res.data.message || 'Database purged successfully.', 'success');

        if (purgeMode === 'full') {
          // Clear session and redirect to setup
          localStorage.removeItem('atlas_token');
          localStorage.removeItem('atlas_user');
          sessionStorage.removeItem('atlas_setup_step');
          window.location.href = '/setup';
        } else {
          // Reload page to reflect empty library
          window.location.reload();
        }
      }
    } catch (err) {
      console.error('Purge failed:', err);
      customAlert(err.response?.data?.message || 'Failed to purge database', 'error');
    } finally {
      setPurging(false);
    }
  };

  return (
    <>
      <SettingsSection
        title="Database & Backups"
        icon={Database}
        description="Export snapshots of your library and settings, or restore from a previous backup."
        divided
      >
        <SettingRow
          title="Download Backup"
          description="Download a complete snapshot of your Atlas database for safekeeping."
          icon={Download}
        >
          <Button
            variant="primary"
            size="sm"
            icon={backingUp ? RefreshCw : Download}
            loading={backingUp}
            onClick={handleBackup}
          >
            {backingUp ? 'Downloading...' : 'Download Backup'}
          </Button>
        </SettingRow>

        <SettingRow
          title="Restore Backup"
          description="Restore from a previous .sqlite or .db snapshot. A safety backup is created automatically."
          icon={RefreshCw}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".sqlite,.db"
            className="hidden"
            onChange={(e) => {
              if (e.target.files && e.target.files[0]) {
                setRestoreFile(e.target.files[0]);
              }
            }}
          />
          {!restoreFile ? (
            <Button
              variant="secondary"
              size="sm"
              icon={FileUp}
              onClick={() => fileInputRef.current?.click()}
            >
              Select Restore File
            </Button>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="primary"
                size="sm"
                icon={RefreshCw}
                loading={restoring}
                onClick={handleRestore}
              >
                {restoring ? 'Restoring...' : 'Restore'}
              </Button>
              <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#0b111a] border border-[#1c2d46] text-xs text-amber-300">
                <span className="truncate max-w-[140px]" title={restoreFile.name}>
                  {restoreFile.name}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setRestoreFile(null);
                    if (fileInputRef.current) fileInputRef.current.value = '';
                  }}
                  className="text-slate-400 hover:text-rose-400"
                  title="Clear selected file"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}
        </SettingRow>

        <div className="pt-3">
          <AdvancedSection
            title="Danger Zone — Purge Database"
            description="Clear media database records and history, or perform a full factory reset."
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <p className="text-xs text-slate-400">
                Purging removes database records without deleting your media files on disk.
              </p>
              <Button
                variant="danger"
                size="sm"
                icon={Trash2}
                onClick={() => {
                  setConfirmText('');
                  setPurgeMode('library');
                  setPurgeModalOpen(true);
                }}
              >
                Purge Database
              </Button>
            </div>
          </AdvancedSection>
        </div>
      </SettingsSection>

      {/* Purge Confirmation Modal */}
      {purgeModalOpen && (
        <ModalShell
          open={purgeModalOpen}
          onClose={() => setPurgeModalOpen(false)}
          size="md"
          title="Purge Database"
          icon={<AlertTriangle className="w-5 h-5 text-rose-400" />}
          footer={
            <div className="flex items-center justify-end gap-3 w-full">
              <button
                type="button"
                onClick={() => setPurgeModalOpen(false)}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-300 hover:text-white bg-slate-800/80 hover:bg-slate-700 transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handlePurge}
                disabled={purging || (purgeMode === 'full' && !isPurgeConfirmed)}
                className="flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold text-white bg-rose-600 hover:bg-rose-500 transition-colors disabled:opacity-50 cursor-pointer shadow-lg shadow-rose-950/40"
              >
                {purging ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                <span>{purging ? 'Purging...' : purgeMode === 'full' ? 'Confirm Factory Reset' : 'Purge Library'}</span>
              </button>
            </div>
          }
        >
          <div className="space-y-4">
            <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/20 text-rose-300 text-xs space-y-2">
              <div className="flex items-start gap-2.5">
                <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
                <div>
                  <strong>Safety Notice:</strong> A complete backup snapshot of your current database will be saved automatically before purging.
                </div>
              </div>
              <div className="text-[11px] text-slate-300 pl-6.5 leading-relaxed">
                <strong>Your media files are safe:</strong> Purging only removes database records inside Atlas. It will <strong>never delete or modify any actual video, show, movie, or music files</strong> on your disks or storage drives.
              </div>
            </div>

            <div className="space-y-2.5">
              <label className="block text-xs font-bold text-slate-400 uppercase tracking-wider">
                Select Purge Scope
              </label>

              {/* Mode Option 1: Library & History */}
              <div 
                onClick={() => setPurgeMode('library')}
                className={`p-3.5 rounded-xl border transition-all cursor-pointer ${
                  purgeMode === 'library' 
                    ? 'bg-cyan-500/10 border-cyan-500/50 text-slate-200' 
                    : 'bg-[#090f1d] border-[#1c2d46] text-slate-400 hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between mb-1">
                  <span className="text-xs font-bold text-white flex items-center gap-1.5">
                    {purgeMode === 'library' && <Check className="w-3.5 h-3.5 text-cyan-400" />}
                    Purge Library & History Only
                  </span>
                  <span className="text-[10px] font-semibold text-cyan-400 bg-cyan-500/15 px-2 py-0.5 rounded">Recommended</span>
                </div>
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  Removes movies, shows, music, episodes, requests, watch history, and logs from the Atlas database. <strong>Files on disk are untouched.</strong> Preserves user accounts, server settings, indexers, and quality profiles.
                </p>
              </div>

              {/* Mode Option 2: Full Factory Reset */}
              <div 
                onClick={() => setPurgeMode('full')}
                className={`p-3.5 rounded-xl border transition-all cursor-pointer ${
                  purgeMode === 'full' 
                    ? 'bg-rose-500/10 border-rose-500/50 text-slate-200' 
                    : 'bg-[#090f1d] border-[#1c2d46] text-slate-400 hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between mb-1">
                  <span className="text-xs font-bold text-rose-300 flex items-center gap-1.5">
                    {purgeMode === 'full' && <Check className="w-3.5 h-3.5 text-rose-400" />}
                    Full Factory Reset (Purge All)
                  </span>
                  <span className="text-[10px] font-semibold text-rose-400 bg-rose-500/15 px-2 py-0.5 rounded">Wipes All</span>
                </div>
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  Completely wipes all database records including users and settings (media files on disk are untouched). Atlas will restart into the first-time setup wizard.
                </p>
              </div>
            </div>

            {/* Type PURGE confirmation for Full Factory Reset */}
            {purgeMode === 'full' && (
              <div className="pt-2 animate-fade-in">
                <label className="block text-xs font-bold text-rose-400 uppercase tracking-wider mb-1.5">
                  Type <span className="underline">PURGE</span> to confirm factory reset:
                </label>
                <input
                  type="text"
                  value={confirmText}
                  onChange={(e) => setConfirmText(e.target.value.toUpperCase())}
                  placeholder="PURGE"
                  className="w-full bg-[#0c1624] border border-rose-500/40 rounded-xl px-3.5 py-2 text-sm text-slate-200 placeholder:text-slate-600 focus:outline-none focus:border-rose-500 focus:ring-1 focus:ring-rose-500/50 uppercase font-mono"
                />
              </div>
            )}
          </div>
        </ModalShell>
      )}
    </>
  );
}
