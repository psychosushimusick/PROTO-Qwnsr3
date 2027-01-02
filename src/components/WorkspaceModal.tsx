import React, { useEffect, useState } from 'react';
import { X, Folder, FileCode2, Music, AudioWaveform, Mic, Check, Copy, Plus, Spline } from 'lucide-react';
import type { StudioCanvas } from '../types/loop';
import {
  fetchCanvasYamlDetail,
  fetchWorkspaceInfo,
  selectWorkspace,
  type WorkspaceInfo,
} from '../utils/workspaceApi';
import { useHoverLabelActions } from './HoverLabelContext';

interface WorkspaceModalProps {
  open: boolean;
  activeCanvas?: StudioCanvas | null;
  onClose: () => void;
  onWorkspaceChanged: () => void;
}

export const WorkspaceModal: React.FC<WorkspaceModalProps> = React.memo(({
  open,
  activeCanvas,
  onClose,
  onWorkspaceChanged,
}) => {
  const { bindHover } = useHoverLabelActions();
  const [info, setInfo] = useState<WorkspaceInfo | null>(null);
  const [yamlText, setYamlText] = useState<string>('');
  const [selectedFolder, setSelectedFolder] = useState<string | null>(null);
  const [newWsName, setNewWsName] = useState('');
  const [copied, setCopied] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadInfo = async () => {
    setLoading(true);
    setError(null);
    try {
      const ws = await fetchWorkspaceInfo();
      setInfo(ws);
      const targetFolder =
        activeCanvas?.folderName && ws.canvasFolders.some((c) => c.folderName === activeCanvas.folderName)
          ? activeCanvas.folderName
          : ws.canvasFolders[0]?.folderName ?? null;
      setSelectedFolder(targetFolder);
      if (targetFolder) {
        const detail = await fetchCanvasYamlDetail(targetFolder);
        setYamlText(detail.yaml);
      } else {
        setYamlText('');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load workspace');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open) {
      void loadInfo();
    }
  }, [open, activeCanvas?.folderName, activeCanvas?.updatedAt]);

  if (!open) return null;

  const handleSelectFolder = async (folderName: string) => {
    setSelectedFolder(folderName);
    try {
      const detail = await fetchCanvasYamlDetail(folderName);
      setYamlText(detail.yaml);
    } catch {
      setYamlText('');
    }
  };

  const handleSwitchWorkspace = async (name: string) => {
    if (!name.trim()) return;
    setLoading(true);
    setError(null);
    try {
      const ws = await selectWorkspace(name.trim());
      setInfo(ws);
      setNewWsName('');
      onWorkspaceChanged();
      const first = ws.canvasFolders[0]?.folderName ?? null;
      setSelectedFolder(first);
      if (first) {
        const detail = await fetchCanvasYamlDetail(first);
        setYamlText(detail.yaml);
      } else {
        setYamlText('');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to switch workspace');
    } finally {
      setLoading(false);
    }
  };

  const handleCopyYaml = async () => {
    if (!yamlText) return;
    try {
      await navigator.clipboard.writeText(yamlText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Ignore clipboard failure
    }
  };

  const selectedMeta = info?.canvasFolders.find((f) => f.folderName === selectedFolder) ?? null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Workspace"
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl max-h-[82vh] bg-[#141913] border border-[#2d372b] rounded-xl flex flex-col overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="h-12 shrink-0 px-4 border-b border-[#252e23] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <Folder className="w-4 h-4 text-[#b7ef70] shrink-0" />
            <span className="font-['Manrope',sans-serif] font-bold text-sm text-[#eef3e9] truncate">
              {info?.workspaceRoot ?? 'qwnsr-workspaces'}
            </span>
          </div>
          <button
            type="button"
            aria-label="Close workspace panel"
            onClick={onClose}
            {...bindHover('Close')}
            className="w-8 h-8 rounded-md flex items-center justify-center text-[#94a18e] hover:text-white hover:bg-[#222a20] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Workspace selector row */}
        <div className="px-4 py-2.5 border-b border-[#232c22] flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 flex-wrap">
            {(info?.availableWorkspaces ?? []).map((wsName) => {
              const active = wsName === info?.workspaceName;
              return (
                <button
                  key={wsName}
                  type="button"
                  onClick={() => void handleSwitchWorkspace(wsName)}
                  {...bindHover(`Open workspace ${wsName}`)}
                  className={`px-2.5 py-1 rounded-md font-mono text-[11px] cursor-pointer transition-colors border ${
                    active
                      ? 'bg-[#253220] border-[#4e6a3f] text-[#b7ef70]'
                      : 'bg-[#1a2019] border-[#2b3429] text-[#a6b29f] hover:text-white'
                  }`}
                >
                  {wsName}
                </button>
              );
            })}
          </div>
          <form
            className="ml-auto flex items-center gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              void handleSwitchWorkspace(newWsName);
            }}
          >
            <input
              type="text"
              value={newWsName}
              onChange={(e) => setNewWsName(e.target.value)}
              placeholder="workspace-name"
              aria-label="New workspace folder name"
              className="w-36 bg-[#1a2019] border border-[#2f392d] rounded-md px-2 py-1 font-mono text-[11px] text-[#e7efe1] focus:outline-none focus:border-[#b7ef70]"
            />
            <button
              type="submit"
              aria-label="Create or switch workspace"
              disabled={!newWsName.trim() || loading}
              {...bindHover('Create workspace')}
              className="w-7 h-7 rounded-md bg-[#253220] border border-[#4e6a3f] text-[#b7ef70] flex items-center justify-center disabled:opacity-40 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </form>
        </div>

        {error && (
          <div className="px-4 py-2 bg-[#2b1e1a] border-b border-[#4d352d] text-xs font-mono text-[#efb09f]">
            {error}
          </div>
        )}

        {/* Body: folder tree + canvas.yaml viewer */}
        <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-[260px_1fr] overflow-hidden">
          <div className="border-r border-[#232c22] overflow-y-auto p-3 space-y-1.5">
            {(info?.canvasFolders ?? []).map((folder) => {
              const isSel = folder.folderName === selectedFolder;
              return (
                <div
                  key={folder.folderName}
                  className={`rounded-lg border transition-colors ${
                    isSel
                      ? 'bg-[#1e261c] border-[#425839]'
                      : 'bg-[#161c15] border-[#252e23] hover:border-[#394835]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => void handleSelectFolder(folder.folderName)}
                    className="w-full px-3 py-2 flex items-center justify-between gap-2 text-left cursor-pointer"
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <Folder className={`w-3.5 h-3.5 shrink-0 ${isSel ? 'text-[#b7ef70]' : 'text-[#879481]'}`} />
                      <span className="font-mono text-[11px] text-[#e8efe2] truncate">
                        {folder.folderName}/
                      </span>
                    </span>
                    <span className="font-mono text-[10px] text-[#7d8a77] tabular-nums shrink-0">
                      {folder.loopCount}
                    </span>
                  </button>

                  {isSel && selectedMeta && (
                    <div className="px-3 pb-2.5 pl-6 space-y-1 font-mono text-[10px] text-[#98a592]">
                      <div className="flex items-center gap-1.5 text-[#b7ef70]">
                        <FileCode2 className="w-3 h-3" />
                        <span>canvas.yaml</span>
                      </div>
                      <div className="flex items-center gap-1.5 text-[#7bd3e8]">
                        <AudioWaveform className="w-3 h-3" />
                        <span>assets/audio ({selectedMeta.assets.audio.length})</span>
                      </div>
                      {selectedMeta.assets.audio.map((f) => (
                        <div key={f} className="pl-4 text-[#7c8a77] truncate">{f}</div>
                      ))}
                      <div className="flex items-center gap-1.5 text-[#c9a6f7]">
                        <Music className="w-3 h-3" />
                        <span>assets/midi ({selectedMeta.assets.midi.length})</span>
                      </div>
                      {selectedMeta.assets.midi.map((f) => (
                        <div key={f} className="pl-4 text-[#7c8a77] truncate">{f}</div>
                      ))}
                      <div className="flex items-center gap-1.5 text-[#f2a66d]">
                        <Spline className="w-3 h-3" />
                        <span>assets/curves ({selectedMeta.assets.curves?.length ?? 0})</span>
                      </div>
                      {(selectedMeta.assets.curves ?? []).map((f) => (
                        <div key={f} className="pl-4 text-[#7c8a77] truncate">{f}</div>
                      ))}
                      <div className="flex items-center gap-1.5 text-[#e6c477]">
                        <Mic className="w-3 h-3" />
                        <span>assets/recordings ({selectedMeta.assets.recordings.length})</span>
                      </div>
                      {selectedMeta.assets.recordings.map((f) => (
                        <div key={f} className="pl-4 text-[#7c8a77] truncate">{f}</div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <div className="flex flex-col min-h-0 overflow-hidden bg-[#10140f]">
            <div className="h-9 px-3 border-b border-[#222a21] flex items-center justify-between">
              <span className="font-mono text-[11px] text-[#99a693] truncate">
                {selectedFolder ? `${selectedFolder}/canvas.yaml` : 'canvas.yaml'}
              </span>
              <button
                type="button"
                aria-label="Copy canvas YAML"
                onClick={() => void handleCopyYaml()}
                disabled={!yamlText}
                {...bindHover(copied ? 'Copied' : 'Copy YAML')}
                className="w-7 h-7 rounded flex items-center justify-center text-[#99a693] hover:text-[#b7ef70] hover:bg-[#1d241c] cursor-pointer disabled:opacity-40"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-[#b7ef70]" /> : <Copy className="w-3.5 h-3.5" />}
              </button>
            </div>
            <pre
              data-testid="yaml-preview"
              className="flex-1 min-h-0 overflow-auto p-4 font-mono text-[11px] leading-relaxed text-[#cfd9c7] whitespace-pre"
            >
              {loading ? 'Loading...' : yamlText || '# Empty'}
            </pre>
          </div>
        </div>
      </div>
    </div>
  );
});
WorkspaceModal.displayName = 'WorkspaceModal';
