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

  return null;
};
