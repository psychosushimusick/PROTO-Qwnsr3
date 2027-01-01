import React, { useState } from 'react';
import {
  ArrowLeft,
  Folder,
  Library,
  Sliders,
  SlidersHorizontal,
  Undo2,
  Redo2,
  Gauge,
  HelpCircle,
  Zap,
} from 'lucide-react';
import { useHoverLabelActions } from './HoverLabelContext';
import { toggleVisualProfile, useVisualProfile } from '../utils/visualProfile';

interface TopBarProps {
  canvasName: string;
  folderName: string;
  onRenameCanvas: (name: string) => void;
  onBackToLobby: () => void;
  onOpenWorkspace: () => void;
  onOpenLibraries: () => void;
  onOpenHardwareIo: () => void;
  onTogglePerformance?: () => void;
  onOpenShortcuts?: () => void;
  onUndo?: () => void;
  onRedo?: () => void;
  canUndo?: boolean;
  canRedo?: boolean;
  lastSavedAt?: number | null;
  librariesOpen: boolean;
  hardwareIoOpen: boolean;
  performanceOpen?: boolean;
  loopCount: number;
  rootCount: number;
  maxDepth: number;
  autoInspectorOnNodeClick: boolean;
  onToggleAutoInspector: () => void;
}

function formatSavedTime(ts: number): string {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

export const TopBar: React.FC<TopBarProps> = React.memo(({
  canvasName,
  folderName,
  onRenameCanvas,
  onBackToLobby,
  onOpenWorkspace,
  onOpenLibraries,
  onOpenHardwareIo,
  onTogglePerformance,
  onOpenShortcuts,
  onUndo,
  onRedo,
  canUndo = false,
  canRedo = false,
  lastSavedAt = null,
  librariesOpen,
  hardwareIoOpen,
  performanceOpen = false,
  loopCount,
  rootCount,
  maxDepth,
  autoInspectorOnNodeClick,
  onToggleAutoInspector,
}) => {
  const { bindHover } = useHoverLabelActions();
  const visualProfile = useVisualProfile();
  const lowRamActive = visualProfile === 'low-ram';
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
      {/* Zone 1: Icon-only Back + Editable canvas title + Undo/Redo */}
      <div className="flex items-center gap-2 min-w-0">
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
            className="bg-[#1b221a] border border-[#b7ef70] rounded-md px-2 py-0.5 text-sm font-['Manrope',sans-serif] font-bold text-[#f0f4ec] focus:outline-none max-w-[220px]"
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

        {(onUndo || onRedo) && (
          <div className="flex items-center gap-1 ml-1 shrink-0">
            <button
              type="button"
              data-testid="undo-btn"
              aria-label="Undo"
              disabled={!canUndo}
              onClick={onUndo}
              {...bindHover('Undo (Ctrl/Cmd+Z)')}
              className="w-7 h-7 rounded-md border border-[#2d362b] bg-[#181e17] text-[#b8c3b1] hover:text-[#b7ef70] hover:border-[#4e693f] transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed flex items-center justify-center"
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              data-testid="redo-btn"
              aria-label="Redo"
              disabled={!canRedo}
              onClick={onRedo}
              {...bindHover('Redo (Shift+Ctrl/Cmd+Z)')}
              className="w-7 h-7 rounded-md border border-[#2d362b] bg-[#181e17] text-[#b8c3b1] hover:text-[#b7ef70] hover:border-[#4e693f] transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed flex items-center justify-center"
            >
              <Redo2 className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Zone 2: Quiet unboxed stats + autosave status */}
      <div className="hidden md:flex items-center gap-2 font-mono text-[11px] text-[#8d9987] tabular-nums whitespace-nowrap shrink-0">
        <span>{rootCount} {rootCount === 1 ? 'root' : 'roots'}</span>
        <span aria-hidden="true">·</span>
        <span>{loopCount} {loopCount === 1 ? 'node' : 'nodes'}</span>
        <span aria-hidden="true">·</span>
        <span>depth {maxDepth}</span>
        {lastSavedAt && (
          <>
            <span aria-hidden="true">·</span>
            <span data-testid="autosave-status" className="text-[#7da365]">
              Saved {formatSavedTime(lastSavedAt)}
            </span>
          </>
        )}
      </div>

      {/* Zone 3: Performance, Libraries, Hardware I/O, Workspace folder, Shortcuts, Auto-inspector toggle */}
      <div className="flex items-center gap-1.5 shrink-0">
        {onTogglePerformance && (
          <button
            type="button"
            data-testid="open-performance-btn"
            onClick={onTogglePerformance}
            aria-pressed={performanceOpen}
            aria-label="Performance controls"
            {...bindHover('Performance, Metronome, Scenes, Crossfader & Export')}
            className={`w-8 h-8 rounded-md border transition-colors cursor-pointer flex items-center justify-center shrink-0 ${
              performanceOpen
                ? 'border-[#506a3f] bg-[#212c1d] text-[#b7ef70]'
                : 'border-[#2d362b] bg-[#191f18] text-[#cfd8ca] hover:text-[#b7ef70] hover:border-[#4b5d42]'
            }`}
          >
            <Gauge className="w-4 h-4 shrink-0" />
          </button>
        )}

        <button
          type="button"
          data-testid="open-libraries-btn"
          onClick={onOpenLibraries}
          aria-pressed={librariesOpen}
          aria-label="Open clip libraries"
          {...bindHover('Audio, MIDI & Curve Libraries')}
          className={`w-8 h-8 rounded-md border transition-colors cursor-pointer flex items-center justify-center shrink-0 ${
            librariesOpen
              ? 'border-[#506a3f] bg-[#212c1d] text-[#b7ef70]'
              : 'border-[#2d362b] bg-[#191f18] text-[#cfd8ca] hover:text-[#b7ef70] hover:border-[#4b5d42]'
          }`}
        >
          <Library className="w-4 h-4 shrink-0" />
        </button>

        <button
          type="button"
          data-testid="open-hardware-io-btn"
          onClick={onOpenHardwareIo}
          aria-pressed={hardwareIoOpen}
          aria-label="Hardware Audio and MIDI I/O"
          {...bindHover('Hardware Audio & MIDI I/O')}
          className={`w-8 h-8 rounded-md border transition-colors cursor-pointer flex items-center justify-center shrink-0 ${
            hardwareIoOpen
              ? 'border-[#8f5b24] bg-[#2f2113] text-[#ff9f38]'
              : 'border-[#2d362b] bg-[#191f18] text-[#cfd8ca] hover:text-[#ff9f38] hover:border-[#664522]'
          }`}
        >
          <Sliders className="w-4 h-4 shrink-0" />
        </button>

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

        {onOpenShortcuts && (
          <button
            type="button"
            data-testid="open-shortcuts-btn"
            onClick={onOpenShortcuts}
            aria-label="Keyboard shortcuts"
            {...bindHover('Keyboard shortcuts (?)')}
            className="w-8 h-8 rounded-md border border-[#2d362b] bg-[#191f18] text-[#b6c0af] hover:text-[#b7ef70] hover:border-[#4b5d42] transition-colors cursor-pointer flex items-center justify-center shrink-0"
          >
            <HelpCircle className="w-4 h-4" />
          </button>
        )}

        <button
          type="button"
          data-testid="toggle-low-ram-btn"
          onClick={toggleVisualProfile}
          aria-pressed={lowRamActive}
          aria-label="Low-memory cache mode"
          {...bindHover(
            lowRamActive
              ? 'Low-RAM mode: ON (full visuals, tight <300MB cache)'
              : 'Low-RAM mode: OFF (click to tighten caches for <300MB RAM)',
          )}
          className={`w-8 h-8 rounded-md border transition-colors cursor-pointer flex items-center justify-center shrink-0 ${
            lowRamActive
              ? 'border-[#506a3f] bg-[#212c1d] text-[#b7ef70]'
              : 'border-[#2d362b] bg-[#191f18] text-[#b6c0af] hover:text-[#b7ef70] hover:border-[#4b5d42]'
          }`}
        >
          <Zap className="w-4 h-4 shrink-0" />
        </button>

        <button
          type="button"
          data-testid="toggle-auto-inspector-btn"
          onClick={onToggleAutoInspector}
          aria-expanded={autoInspectorOnNodeClick}
          aria-label="Auto-show details on node click"
          {...bindHover(
            autoInspectorOnNodeClick
              ? 'Auto-show details on click: ON'
              : 'Auto-show details on click: OFF',
          )}
          className={`w-8 h-8 rounded-md border transition-colors cursor-pointer flex items-center justify-center shrink-0 ${
            autoInspectorOnNodeClick
              ? 'border-[#506a3f] bg-[#212c1d] text-[#b7ef70]'
              : 'border-[#2d362b] bg-[#191f18] text-[#b6c0af] hover:border-[#4b5d42]'
          }`}
        >
          <SlidersHorizontal className="w-4 h-4" />
        </button>
      </div>
    </header>
  );
});
TopBar.displayName = 'TopBar';
