import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ChevronRight,
  Folder,
  FolderOpen,
  Music,
  RefreshCw,
  Search,
  Upload,
  Volume2,
  X,
} from 'lucide-react';
import type { LibraryClipEntry } from '../types/hardware';
import type { LoopKind } from '../types/loop';
import { fetchCanvasLibrary } from '../utils/workspaceApi';

export interface AssetLibraryModalProps {
  isOpen: boolean;
  folderName: string;
  targetLoopName: string;
  targetKind: LoopKind;
  onClose: () => void;
  onSelectAsset: (entry: LibraryClipEntry) => void | Promise<void>;
  onImportFromDisk?: () => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function getFolderPath(entry: LibraryClipEntry): string {
  if (entry.folderPath) return entry.folderPath;
  const parts = entry.assetPath.replace(/^assets\//, '').split('/');
  if (parts.length <= 1) return entry.category;
  return parts.slice(0, -1).join('/');
}

export const AssetLibraryModal: React.FC<AssetLibraryModalProps> = ({
  isOpen,
  folderName,
  targetLoopName,
  targetKind,
  onClose,
  onSelectAsset,
  onImportFromDisk,
}) => {
  const [entries, setEntries] = useState<LibraryClipEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [currentFolder, setCurrentFolder] = useState<string>('');
  const [busyPath, setBusyPath] = useState<string | null>(null);

  const loadLibrary = async () => {
    if (!folderName) return;
    setLoading(true);
    setError(null);
    try {
      const list = await fetchCanvasLibrary(folderName);
      setEntries(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load asset library');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    setSearch('');
    setCurrentFolder('');
    void loadLibrary();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, folderName, targetKind]);

  // Filter strictly by the selected loop's data type
  const kindFiltered = useMemo(() => {
    return entries.filter((e) => e.kind === targetKind);
  }, [entries, targetKind]);

  // Search-filtered items (when searching, show flat matches across all subfolders)
  const searchQuery = search.trim().toLowerCase();
  const matchingEntries = useMemo(() => {
    if (!searchQuery) return kindFiltered;
    return kindFiltered.filter(
      (e) =>
        e.fileName.toLowerCase().includes(searchQuery) ||
        e.assetPath.toLowerCase().includes(searchQuery) ||
        getFolderPath(e).toLowerCase().includes(searchQuery),
    );
  }, [kindFiltered, searchQuery]);

  // Compute immediate child folders and files at currentFolder
  const { childFolders, filesInCurrentFolder } = useMemo(() => {
    if (searchQuery) {
      return { childFolders: [] as string[], filesInCurrentFolder: matchingEntries };
    }
    const prefix = currentFolder ? `${currentFolder}/` : '';
    const folderSet = new Set<string>();
    const directFiles: LibraryClipEntry[] = [];

    for (const entry of kindFiltered) {
      const fp = getFolderPath(entry);
      if (fp === currentFolder) {
        directFiles.push(entry);
      } else if (!currentFolder) {
        const topSegment = fp.split('/')[0];
        if (topSegment) folderSet.add(topSegment);
      } else if (fp.startsWith(prefix)) {
        const rest = fp.slice(prefix.length);
        const nextSegment = rest.split('/')[0];
        if (nextSegment) folderSet.add(`${currentFolder}/${nextSegment}`);
      }
    }

    return {
      childFolders: Array.from(folderSet).sort(),
      filesInCurrentFolder: directFiles,
    };
  }, [kindFiltered, matchingEntries, currentFolder, searchQuery]);

  // If at root and there is only 1 top-level folder and no root files, auto-enter it for convenience?
  // No—keep root hierarchy browsable, and also show all files when in root or allow clicking folders.
  const breadcrumbs = useMemo(() => {
    if (!currentFolder) return [] as Array<{ label: string; path: string }>;
    const segs = currentFolder.split('/');
    return segs.map((seg, idx) => ({
      label: seg,
      path: segs.slice(0, idx + 1).join('/'),
    }));
  }, [currentFolder]);

  if (!isOpen) return null;

  const kindLabel =
    targetKind === 'audio' ? 'Audio Samples' : targetKind === 'midi' ? 'MIDI Files' : 'Curve Data';
  const KindIcon = targetKind === 'audio' ? Volume2 : targetKind === 'midi' ? Music : Activity;
  const accentColor =
    targetKind === 'audio' ? '#38bdf8' : targetKind === 'midi' ? '#c084fc' : '#34d399';

  const handleSelect = async (entry: LibraryClipEntry) => {
    setBusyPath(entry.assetPath);
    try {
      await onSelectAsset(entry);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load asset into loop');
    } finally {
      setBusyPath(null);
    }
  };

  return (
    <div
      data-testid="asset-library-modal"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-sm p-0 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-2xl max-h-[90dvh] sm:max-h-[84dvh] flex flex-col rounded-t-2xl sm:rounded-2xl border border-white/15 bg-zinc-950/95 shadow-2xl overflow-hidden text-zinc-100 overscroll-contain-panel safe-bottom">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-white/10 bg-zinc-900/70">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
              style={{ backgroundColor: `${accentColor}20`, color: accentColor }}
            >
              <KindIcon className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold tracking-tight text-white">
                  Browse Asset Library
                </h2>
                <span
                  data-testid="asset-library-filter-badge"
                  className="px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-wider"
                  style={{ backgroundColor: `${accentColor}25`, color: accentColor }}
                >
                  {kindLabel}
                </span>
              </div>
              <p className="text-xs text-zinc-400 truncate">
                Loading into <span className="text-zinc-200 font-medium">{targetLoopName}</span> · Canvas:{' '}
                <span className="font-mono text-zinc-300">{folderName}</span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {onImportFromDisk && (
              <button
                type="button"
                data-testid="asset-library-import-disk-btn"
                onClick={() => {
                  onClose();
                  onImportFromDisk();
                }}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white/10 hover:bg-white/15 text-zinc-100 transition-colors"
              >
                <Upload className="w-3.5 h-3.5" />
                Import File…
              </button>
            )}
            <button
              type="button"
              onClick={() => void loadLibrary()}
              title="Refresh library"
              className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10 transition-colors"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              data-testid="asset-library-close-btn"
              onClick={onClose}
              title="Close"
              className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-white/10 transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Search + Breadcrumbs */}
        <div className="px-5 py-3 border-b border-white/10 bg-zinc-900/40 space-y-2.5">
          <div className="relative">
            <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              data-testid="asset-library-search-input"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={`Search ${kindLabel.toLowerCase()} in ${folderName}…`}
              className="w-full pl-9 pr-3 py-2 rounded-lg bg-zinc-950 border border-white/10 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-white/30"
            />
          </div>

          <div
            data-testid="asset-library-breadcrumbs"
            className="flex items-center flex-wrap gap-1 text-xs text-zinc-400"
          >
            <button
              type="button"
              onClick={() => setCurrentFolder('')}
              className={`px-2 py-0.5 rounded hover:bg-white/10 transition-colors ${
                !currentFolder ? 'text-white font-medium bg-white/10' : 'text-zinc-400'
              }`}
            >
              assets
            </button>
            {breadcrumbs.map((crumb) => (
              <React.Fragment key={crumb.path}>
                <ChevronRight className="w-3.5 h-3.5 text-zinc-600" />
                <button
                  type="button"
                  onClick={() => setCurrentFolder(crumb.path)}
                  className={`px-2 py-0.5 rounded hover:bg-white/10 transition-colors ${
                    currentFolder === crumb.path ? 'text-white font-medium bg-white/10' : 'text-zinc-400'
                  }`}
                >
                  {crumb.label}
                </button>
              </React.Fragment>
            ))}
          </div>
        </div>

        {/* Body: Folders & Assets */}
        <div className="flex-1 overflow-y-auto p-4 space-y-2">
          {error && (
            <div className="px-3 py-2 rounded-lg bg-red-500/15 border border-red-500/30 text-xs text-red-200">
              {error}
            </div>
          )}

          {loading ? (
            <div className="py-12 text-center text-xs text-zinc-400">Scanning canvas asset folders…</div>
          ) : childFolders.length === 0 && filesInCurrentFolder.length === 0 ? (
            <div className="py-12 text-center space-y-2">
              <p className="text-sm text-zinc-300 font-medium">
                No {kindLabel.toLowerCase()} found{currentFolder ? ` in ${currentFolder}` : ''}.
              </p>
              <p className="text-xs text-zinc-500">
                Import a file from disk or place files inside this canvas&apos;s <code className="text-zinc-300">assets/</code> folder.
              </p>
            </div>
          ) : (
            <div className="space-y-1.5">
              {/* Subfolders */}
              {childFolders.map((folder) => {
                const label = folder.split('/').pop() ?? folder;
                const count = kindFiltered.filter((e) => {
                  const fp = getFolderPath(e);
                  return fp === folder || fp.startsWith(`${folder}/`);
                }).length;
                return (
                  <button
                    key={folder}
                    type="button"
                    data-testid={`asset-library-folder-${label}`}
                    onClick={() => setCurrentFolder(folder)}
                    className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl bg-zinc-900/60 hover:bg-zinc-800/80 border border-white/5 hover:border-white/15 transition-colors text-left"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Folder className="w-4 h-4 text-amber-400 shrink-0" />
                      <span className="text-xs font-medium text-zinc-100 truncate">{label}</span>
                    </div>
                    <div className="flex items-center gap-2 text-[11px] text-zinc-400 shrink-0">
                      <span>{count} {count === 1 ? 'item' : 'items'}</span>
                      <ChevronRight className="w-3.5 h-3.5 text-zinc-500" />
                    </div>
                  </button>
                );
              })}

              {/* Asset Files */}
              {filesInCurrentFolder.map((entry) => {
                const isBusy = busyPath === entry.assetPath;
                return (
                  <button
                    key={entry.assetPath}
                    type="button"
                    disabled={isBusy}
                    data-testid={`asset-library-item-${entry.fileName}`}
                    onClick={() => void handleSelect(entry)}
                    className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl bg-zinc-900/40 hover:bg-zinc-800/90 border border-white/5 hover:border-white/20 transition-colors text-left disabled:opacity-50"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <KindIcon className="w-4 h-4 shrink-0" style={{ color: accentColor }} />
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-zinc-100 truncate">{entry.fileName}</div>
                        <div className="text-[10px] text-zinc-500 font-mono truncate">
                          {getFolderPath(entry)} · {formatBytes(entry.sizeBytes)}
                        </div>
                      </div>
                    </div>
                    <span
                      className="px-2.5 py-1 rounded-lg text-[11px] font-medium shrink-0"
                      style={{ backgroundColor: `${accentColor}20`, color: accentColor }}
                    >
                      {isBusy ? 'Loading…' : 'Load'}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-2.5 border-t border-white/10 bg-zinc-900/50 flex items-center justify-between text-[11px] text-zinc-400">
          <div className="flex items-center gap-1.5">
            <FolderOpen className="w-3.5 h-3.5 text-zinc-500" />
            <span>
              {kindFiltered.length} compatible {kindFiltered.length === 1 ? 'asset' : 'assets'} in canvas
            </span>
          </div>
          <span>Click any asset to load directly into {targetLoopName}</span>
        </div>
      </div>
    </div>
  );
};
