import React, { useState } from 'react';
import { ArrowLeft, Plus, SlidersHorizontal } from 'lucide-react';

interface TopBarProps {
  canvasName: string;
  onRenameCanvas: (name: string) => void;
  onBackToLobby: () => void;
  onAddRootLoop: () => void;
  loopCount: number;
  rootCount: number;
  maxDepth: number;
  inspectorOpen: boolean;
  onToggleInspector: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  canvasName,
  onRenameCanvas,
  onBackToLobby,
  onAddRootLoop,
  loopCount,
  rootCount,
  maxDepth,
  inspectorOpen,
  onToggleInspector,
}) => {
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
    <header className="h-14 shrink-0 border-b border-[#272f26] bg-[#111511] px-4 sm:px-5 flex items-center justify-between gap-3 z-40">
      {/* Zone 1: Back to canvases + editable canvas title */}
      <div className="flex items-center gap-3 min-w-0">
        <button
          type="button"
          data-testid="back-to-lobby-btn"
          onClick={onBackToLobby}
          aria-label="Back to canvases"
          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[#2d362b] bg-[#181e17] text-xs font-medium text-[#b8c3b1] hover:text-[#b7ef70] hover:border-[#4e693f] transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Canvases</span>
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
            className="bg-[#1b221a] border border-[#b7ef70] rounded-md px-2 py-1 text-sm font-['Manrope',sans-serif] font-bold text-[#f0f4ec] focus:outline-none max-w-[240px]"
          />
        ) : (
          <button
            type="button"
            onClick={startEdit}
            title="Click to rename canvas"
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
        <span>{loopCount} {loopCount === 1 ? 'loop' : 'loops'}</span>
        <span aria-hidden="true">·</span>
        <span>depth {maxDepth}</span>
      </div>

      {/* Zone 3: Add root loop + Inspector toggle */}
      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          data-testid="add-root-loop-btn"
          onClick={onAddRootLoop}
          className="flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg bg-[#222d1e] border border-[#4a653c] text-[#b7ef70] hover:bg-[#2c3b27] text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Add root</span>
        </button>

        <button
          type="button"
          onClick={onToggleInspector}
          aria-expanded={inspectorOpen}
          aria-label="Toggle loop inspector"
          className={`flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg border text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
            inspectorOpen
              ? 'border-[#506a3f] bg-[#212c1d] text-[#b7ef70]'
              : 'border-[#2d362b] bg-[#191f18] text-[#b6c0af] hover:border-[#4b5d42]'
          }`}
        >
          <SlidersHorizontal className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Inspector</span>
        </button>
      </div>
    </header>
  );
};
