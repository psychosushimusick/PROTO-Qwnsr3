import React, { useState } from 'react';
import { ArrowLeft, Folder, SlidersHorizontal } from 'lucide-react';
import { useHoverLabel } from './HoverLabelContext';

interface TopBarProps {
  canvasName: string;
  folderName: string;
  onRenameCanvas: (name: string) => void;
  onBackToLobby: () => void;
  onOpenWorkspace: () => void;
  loopCount: number;
  rootCount: number;
  maxDepth: number;
  inspectorOpen: boolean;
  onToggleInspector: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  canvasName,
  folderName,
  onRenameCanvas,
  onBackToLobby,
  onOpenWorkspace,
  loopCount,
  rootCount,
  maxDepth,
  inspectorOpen,
  onToggleInspector,
}) => {
  const { bindHover } = useHoverLabel();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(canvasName);

  const startEdit = () => {
    setDraft(canvasName);
    setEditing(true);
  };

  const commitEdit = () => {
    const trimmed = draft.trim();
    if (trimmed) onRenameCanvas(trimmed);
    setEditing(false);
  };

  return (
    <header className="h-13 shrink-0 border-b border-[#272f26] bg-[#111511] px-4 flex items-center justify-between gap-3 z-40">
      {/* Zone 1: Icon-only Back + Editable canvas title */}
      <div className="flex items-center gap-2.5 min-w-0">
        <button
          type="button"
          data-testid="back-to-lobby-btn"
          onClick={onBackToLobby}
          aria-label="Canvases"
          {...bindHover('Canvases')}
          className="w-8 h-8 rounded-md border border-[#2d362b] bg-[#181e17] text-[#b8c3b1] hover:text-[#b7ef70] hover:border-[#4e693f] transition-colors cursor-pointer flex items-center justify-center shrink-0"
        >
          <ArrowLeft className="w-4 h-4" />
        </button>

        <div className="h-5 w-px bg-[#283127] shrink-0" aria-hidden="true" />

        {editing ? (
          <input
            type="text"
            autoFocus
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commitEdit}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitEdit();
              if (e.key === 'Escape') setEditing(false);
            }}
            aria-label="Canvas title"
            className="bg-[#1b221a] border border-[#b7ef70] rounded-md px-2 py-0.5 text-sm font-['Manrope',sans-serif] font-bold text-[#f0f4ec] focus:outline-none max-w-[240px]"
          />
        ) : (
          <button
            type="button"
            onClick={startEdit}
            {...bindHover(`Rename (${folderName}/canvas.yaml)`)}
            className="font-['Manrope',sans-serif] font-bold text-sm sm:text-[15px] text-[#f0f4ec] hover:text-[#b7ef70] transition-colors truncate cursor-pointer text-left"
          >
            {canvasName}
          </button>
        )}
      </div>

      {/* Zone 2: Quiet unboxed stats */}
      <div className="hidden md:flex items-center gap-2 font-mono text-[11px] text-[#8d9987] tabular-nums whitespace-nowrap shrink-0">
        <span>{rootCount} {rootCount === 1 ? 'root' : 'roots'}</span>
        <span aria-hidden="true">·</span>
        <span>{loopCount} {loopCount === 1 ? 'node' : 'nodes'}</span>
        <span aria-hidden="true">·</span>
        <span>depth {maxDepth}</span>
      </div>

      {/* Zone 3: Workspace folder + Inspector toggle (Add root button removed!) */}
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          data-testid="open-workspace-btn"
          onClick={onOpenWorkspace}
          aria-label="Workspace folder and YAML"
          {...bindHover('Workspace & YAML')}
          className="w-8 h-8 rounded-md border border-[#2d362b] bg-[#191f18] text-[#b6c0af] hover:text-[#b7ef70] hover:border-[#4b5d42] transition-colors cursor-pointer flex items-center justify-center shrink-0"
        >
          <Folder className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={onToggleInspector}
          aria-expanded={inspectorOpen}
          aria-label="Details panel"
          {...bindHover(inspectorOpen ? 'Hide details' : 'Show details')}
          className={`w-8 h-8 rounded-md border transition-colors cursor-pointer flex items-center justify-center shrink-0 ${
            inspectorOpen
              ? 'border-[#506a3f] bg-[#212c1d] text-[#b7ef70]'
              : 'border-[#2d362b] bg-[#191f18] text-[#b6c0af] hover:border-[#4b5d42]'
          }`}
        >
          <SlidersHorizontal className="w-4 h-4" />
        </button>
      </div>
    </header>
  );
};
