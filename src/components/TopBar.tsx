import React, { useEffect, useRef, useState } from 'react';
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
  MoreHorizontal,
  PanelRight,
  PanelBottom,
} from 'lucide-react';
import { useHoverLabelActions } from './HoverLabelContext';
import { toggleVisualProfile, useVisualProfile } from '../utils/visualProfile';
import type { ViewportLayoutMode } from '../utils/useViewportLayout';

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
  layoutMode?: ViewportLayoutMode;
  inspectorOpen?: boolean;
  hasSelectedNode?: boolean;
  onToggleInspector?: () => void;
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
  layoutMode = 'desktop',
  inspectorOpen = false,
  hasSelectedNode = false,
  onToggleInspector,
}) => {
  const { bindHover } = useHoverLabelActions();
  const visualProfile = useVisualProfile();
  const lowRamActive = visualProfile === 'low-ram';
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(canvasName);
  const [moreOpen, setMoreOpen] = useState(false);
  const moreMenuRef = useRef<HTMLDivElement | null>(null);

  const isPhonePortrait = layoutMode === 'phone-portrait';
  const isPhoneLandscape = layoutMode === 'phone-landscape';
  const isCompactBar = isPhonePortrait || isPhoneLandscape;

  useEffect(() => {
    if (!moreOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(e.target as Node)) {
        setMoreOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMoreOpen(false);
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [moreOpen]);

  const startEdit = () => {
    setDraft(canvasName);
    setEditing(true);
  };

  const commitEdit = () => {
    const trimmed = draft.trim();
    if (trimmed) onRenameCanvas(trimmed);
    setEditing(false);
  };

  const btnSize = isPhoneLandscape ? 'w-7 h-7' : 'w-8 h-8';

  return (
    <header
      data-testid="top-bar"
      className={`shrink-0 border-b border-[#272f26] bg-[#111511] safe-top safe-x flex items-center justify-between gap-2 sm:gap-3 z-40 ${
        isPhoneLandscape ? 'min-h-10 py-1' : 'min-h-[3.25rem] py-1.5'
      }`}
    >
      {/* Zone 1: Icon-only Back + Editable canvas title + Undo/Redo */}
      <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 flex-1">
        <button
          type="button"
          data-testid="back-to-lobby-btn"
          onClick={onBackToLobby}
          aria-label="Canvases"
          {...bindHover('Canvases')}
          className={`${btnSize} rounded-md border border-[#2d362b] bg-[#181e17] text-[#b8c3b1] hover:text-[#b7ef70] hover:border-[#4e693f] transition-colors cursor-pointer flex items-center justify-center shrink-0`}
        >
          <ArrowLeft className="w-4 h-4" />
        </button>

        <div className="hidden sm:block h-5 w-px bg-[#283127] shrink-0" aria-hidden="true" />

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
            className="bg-[#1b221a] border border-[#b7ef70] rounded-md px-2 py-0.5 text-sm font-['Manrope',sans-serif] font-bold text-[#f0f4ec] focus:outline-none min-w-0 w-full max-w-[220px]"
          />
        ) : (
          <button
            type="button"
            onClick={startEdit}
            {...bindHover(`Rename (${folderName}/canvas.yaml)`)}
            className="font-['Manrope',sans-serif] font-bold text-sm sm:text-[15px] text-[#f0f4ec] hover:text-[#b7ef70] transition-colors truncate cursor-pointer text-left min-w-0"
          >
            {canvasName}
          </button>
        )}

        {(onUndo || onRedo) && (
          <div className="flex items-center gap-1 ml-0.5 sm:ml-1 shrink-0">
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

      {/* Zone 2: Quiet unboxed stats + autosave status (hidden on compact phones) */}
      {!isCompactBar && (
        <div className="hidden lg:flex items-center gap-2 font-mono text-[11px] text-[#8d9987] tabular-nums whitespace-nowrap shrink-0">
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
      )}

      {/* Zone 3: Responsive toolbar (compact phone: primary actions + More menu; tablet/desktop: full action row) */}
      <div className="flex items-center gap-1.5 shrink-0">
        {onToggleInspector && (isCompactBar || layoutMode === 'tablet') && (
          <button
            type="button"
            data-testid="toggle-inspector-btn"
            onClick={onToggleInspector}
            aria-pressed={inspectorOpen}
            aria-label={inspectorOpen ? 'Hide node details' : 'Show node details'}
            disabled={!hasSelectedNode && !inspectorOpen}
            {...bindHover(inspectorOpen ? 'Hide node details' : 'Show node details')}
            className={`${btnSize} rounded-md border transition-colors cursor-pointer flex items-center justify-center shrink-0 disabled:opacity-35 disabled:cursor-not-allowed ${
              inspectorOpen
                ? 'border-[#506a3f] bg-[#212c1d] text-[#b7ef70]'
                : 'border-[#2d362b] bg-[#191f18] text-[#cfd8ca] hover:text-[#b7ef70] hover:border-[#4b5d42]'
            }`}
          >
            {isPhonePortrait ? (
              <PanelBottom className="w-4 h-4 shrink-0" />
            ) : (
              <PanelRight className="w-4 h-4 shrink-0" />
            )}
          </button>
        )}

        <button
          type="button"
          data-testid="open-libraries-btn"
          onClick={onOpenLibraries}
          aria-pressed={librariesOpen}
          aria-label="Open clip libraries"
          {...bindHover('Audio, MIDI & Curve Libraries')}
          className={`${btnSize} rounded-md border transition-colors cursor-pointer flex items-center justify-center shrink-0 ${
            librariesOpen
              ? 'border-[#506a3f] bg-[#212c1d] text-[#b7ef70]'
              : 'border-[#2d362b] bg-[#191f18] text-[#cfd8ca] hover:text-[#b7ef70] hover:border-[#4b5d42]'
          }`}
        >
          <Library className="w-4 h-4 shrink-0" />
        </button>

        {!isCompactBar ? (
          <>
            {onTogglePerformance && (
              <button
                type="button"
                data-testid="open-performance-btn"
                onClick={onTogglePerformance}
                aria-pressed={performanceOpen}
                aria-label="Performance controls"
                {...bindHover('Performance, Metronome, Scenes, Crossfader & Export')}
                className={`${btnSize} rounded-md border transition-colors cursor-pointer flex items-center justify-center shrink-0 ${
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
              data-testid="open-hardware-io-btn"
              onClick={onOpenHardwareIo}
              aria-pressed={hardwareIoOpen}
              aria-label="Hardware Audio and MIDI I/O"
              {...bindHover('Hardware Audio & MIDI I/O')}
              className={`${btnSize} rounded-md border transition-colors cursor-pointer flex items-center justify-center shrink-0 ${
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
              className={`${btnSize} rounded-md border border-[#2d362b] bg-[#191f18] text-[#b6c0af] hover:text-[#b7ef70] hover:border-[#4b5d42] transition-colors cursor-pointer flex items-center justify-center shrink-0`}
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
                className={`${btnSize} rounded-md border border-[#2d362b] bg-[#191f18] text-[#b6c0af] hover:text-[#b7ef70] hover:border-[#4b5d42] transition-colors cursor-pointer flex items-center justify-center shrink-0`}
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
              className={`${btnSize} rounded-md border transition-colors cursor-pointer flex items-center justify-center shrink-0 ${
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
              className={`${btnSize} rounded-md border transition-colors cursor-pointer flex items-center justify-center shrink-0 ${
                autoInspectorOnNodeClick
                  ? 'border-[#506a3f] bg-[#212c1d] text-[#b7ef70]'
                  : 'border-[#2d362b] bg-[#191f18] text-[#b6c0af] hover:border-[#4b5d42]'
              }`}
            >
              <SlidersHorizontal className="w-4 h-4" />
            </button>
          </>
        ) : (
          <div className="relative" ref={moreMenuRef}>
            <button
              type="button"
              data-testid="topbar-more-btn"
              onClick={() => setMoreOpen((v) => !v)}
              aria-expanded={moreOpen}
              aria-haspopup="menu"
              aria-label="More workspace actions"
              className={`${btnSize} rounded-md border transition-colors cursor-pointer flex items-center justify-center shrink-0 ${
                moreOpen || performanceOpen || hardwareIoOpen
                  ? 'border-[#506a3f] bg-[#212c1d] text-[#b7ef70]'
                  : 'border-[#2d362b] bg-[#191f18] text-[#cfd8ca] hover:text-[#b7ef70] hover:border-[#4b5d42]'
              }`}
            >
              <MoreHorizontal className="w-4 h-4 shrink-0" />
            </button>

            {moreOpen && (
              <div
                role="menu"
                data-testid="topbar-more-menu"
                className="absolute right-0 mt-1.5 w-56 max-h-[75dvh] overflow-y-auto overscroll-contain-panel rounded-xl border border-[#344032] bg-[#161c15] shadow-2xl py-1.5 z-50 text-xs text-[#e5ece0]"
              >
                <div className="px-3 py-1.5 border-b border-[#252f23] font-mono text-[10px] text-[#8d9987] tabular-nums flex items-center justify-between">
                  <span>{loopCount} {loopCount === 1 ? 'node' : 'nodes'} · {rootCount} {rootCount === 1 ? 'root' : 'roots'}</span>
                  {lastSavedAt && <span className="text-[#7da365]">{formatSavedTime(lastSavedAt)}</span>}
                </div>

                {onTogglePerformance && (
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="open-performance-btn"
                    onClick={() => {
                      setMoreOpen(false);
                      onTogglePerformance();
                    }}
                    className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 text-left hover:bg-[#212b1e] cursor-pointer ${
                      performanceOpen ? 'text-[#b7ef70]' : ''
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <Gauge className="w-4 h-4 shrink-0" />
                      Performance &amp; Scenes
                    </span>
                    {performanceOpen && <span className="font-mono text-[10px]">ON</span>}
                  </button>
                )}

                <button
                  type="button"
                  role="menuitem"
                  data-testid="open-hardware-io-btn"
                  onClick={() => {
                    setMoreOpen(false);
                    onOpenHardwareIo();
                  }}
                  className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 text-left hover:bg-[#212b1e] cursor-pointer ${
                    hardwareIoOpen ? 'text-[#ff9f38]' : ''
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <Sliders className="w-4 h-4 shrink-0 text-[#ff9f38]" />
                    Hardware Audio &amp; MIDI
                  </span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  data-testid="open-workspace-btn"
                  onClick={() => {
                    setMoreOpen(false);
                    onOpenWorkspace();
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2.5 text-left hover:bg-[#212b1e] cursor-pointer"
                >
                  <Folder className="w-4 h-4 shrink-0 text-[#b6c0af]" />
                  Workspace &amp; YAML
                </button>

                <button
                  type="button"
                  role="menuitem"
                  data-testid="toggle-auto-inspector-btn"
                  onClick={() => {
                    onToggleAutoInspector();
                  }}
                  className="w-full flex items-center justify-between gap-2 px-3 py-2.5 text-left hover:bg-[#212b1e] cursor-pointer"
                >
                  <span className="flex items-center gap-2.5">
                    <SlidersHorizontal className="w-4 h-4 shrink-0" />
                    Auto-open Details
                  </span>
                  <span className={`font-mono text-[10px] ${autoInspectorOnNodeClick ? 'text-[#b7ef70]' : 'text-[#7c8976]'}`}>
                    {autoInspectorOnNodeClick ? 'ON' : 'OFF'}
                  </span>
                </button>

                <button
                  type="button"
                  role="menuitem"
                  data-testid="toggle-low-ram-btn"
                  onClick={toggleVisualProfile}
                  className="w-full flex items-center justify-between gap-2 px-3 py-2.5 text-left hover:bg-[#212b1e] cursor-pointer"
                >
                  <span className="flex items-center gap-2.5">
                    <Zap className="w-4 h-4 shrink-0" />
                    Low-RAM Mode
                  </span>
                  <span className={`font-mono text-[10px] ${lowRamActive ? 'text-[#b7ef70]' : 'text-[#7c8976]'}`}>
                    {lowRamActive ? 'ON' : 'OFF'}
                  </span>
                </button>

                {onOpenShortcuts && (
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="open-shortcuts-btn"
                    onClick={() => {
                      setMoreOpen(false);
                      onOpenShortcuts();
                    }}
                    className="w-full flex items-center gap-2.5 px-3 py-2.5 text-left hover:bg-[#212b1e] cursor-pointer border-t border-[#252f23]"
                  >
                    <HelpCircle className="w-4 h-4 shrink-0 text-[#b6c0af]" />
                    Shortcuts &amp; Gestures
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </header>
  );
});
TopBar.displayName = 'TopBar';
