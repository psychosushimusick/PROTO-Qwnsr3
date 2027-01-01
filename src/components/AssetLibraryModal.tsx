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

  return null;
};
