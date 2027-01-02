import React, { useState } from 'react';
import { Plus, Copy, Trash2, ArrowUpRight, Folder, Pencil, Check, X } from 'lucide-react';
import type { StudioCanvas } from '../types/loop';
import {
  WAITING_OUTER_RAIL_FACTOR,
  getNodeVisualColor,
  getPointWorldPosition,
  getRootLoops,
} from '../utils/loopMath';
import { useHoverLabelActions } from './HoverLabelContext';
import { BottomBar } from './BottomBar';

interface CanvasLobbyProps {
  workspaceName: string;
  canvases: StudioCanvas[];
  lastSavedAt?: number | null;
  onOpenCanvas: (canvasId: string) => void;
  onCreateCanvas: () => void;
  onRenameCanvas: (canvasId: string, name: string) => void;
  onDuplicateCanvas: (folderName: string) => void;
  onDeleteCanvas: (folderName: string) => void;
  onOpenWorkspace: () => void;
}

function formatEditedTime(ts: number): string {
  if (!Number.isFinite(ts) || ts <= 0) return '—';
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

const CanvasPreviewSvg: React.FC<{ canvas: StudioCanvas }> = React.memo(({ canvas }) => {
  const loops = canvas.loops;
  if (loops.length === 0) {
    return (
      <div className="h-44 w-full bg-[#121711] flex items-center justify-center text-xs font-mono text-[#6e7b68]">
        —
      </div>
    );
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const l of loops) {
    minX = Math.min(minX, l.x - l.radius * 1.18);
    maxX = Math.max(maxX, l.x + l.radius * 1.18);
    minY = Math.min(minY, l.y - l.radius * 1.18);
    maxY = Math.max(maxY, l.y + l.radius * 1.18);
  }
  const padX = Math.max(40, (maxX - minX) * 0.14);
  const padY = Math.max(40, (maxY - minY) * 0.16);
  const vbX = minX - padX;
  const vbY = minY - padY;
  const vbW = Math.max(260, maxX - minX + padX * 2);
  const vbH = Math.max(180, maxY - minY + padY * 2);
  const loopMap = new Map(loops.map((l) => [l.id, l]));

  return (
    <div className="relative h-44 w-full bg-[radial-gradient(ellipse_at_50%_50%,#1f291c_0%,#131812_70%,#101410_100%)] overflow-hidden border-b border-[#252d23]">
      <svg
        viewBox={`${vbX} ${vbY} ${vbW} ${vbH}`}
        className="w-full h-full"
        preserveAspectRatio="xMidYMid meet"
        aria-hidden="true"
      >
        {loops.map((loop) => {
          if (!loop.parentId || loop.parentPointIndex === null) return null;
          const parent = loopMap.get(loop.parentId);
          if (!parent) return null;
          const wp = getPointWorldPosition(parent, loop.parentPointIndex);
          const tetherColor = getNodeVisualColor(parent.mode, parent.kind);
          return (
            <line
              key={`tether-${loop.id}`}
              x1={wp.x}
              y1={wp.y}
              x2={loop.x}
              y2={loop.y}
              stroke={tetherColor}
              strokeOpacity="0.45"
              strokeWidth={Math.max(1.5, vbW * 0.004)}
              strokeDasharray={parent.mode === 'waiting' ? `${vbW * 0.012} ${vbW * 0.008}` : undefined}
            />
          );
        })}

        {loops.map((loop) => {
          const isWaiting = loop.mode === 'waiting';
          const nodeColor = getNodeVisualColor(loop.mode, loop.kind, loop.fx?.signalType);
          return (
            <g key={loop.id}>
              {isWaiting && (
                <circle
                  cx={loop.x}
                  cy={loop.y}
                  r={loop.radius * WAITING_OUTER_RAIL_FACTOR}
                  fill="none"
                  stroke={nodeColor}
                  strokeOpacity="0.52"
                  strokeWidth={Math.max(1.4, vbW * 0.0038)}
                  strokeDasharray={`${vbW * 0.018} ${vbW * 0.014}`}
                />
              )}
              <circle
                cx={loop.x}
                cy={loop.y}
                r={loop.radius}
                fill="rgba(22,28,20,0.62)"
                stroke={nodeColor}
                strokeOpacity="0.92"
                strokeWidth={Math.max(1.6, vbW * 0.0048)}
              />
              <circle
                cx={loop.x}
                cy={loop.y}
                r={Math.max(3, loop.radius * 0.2)}
                fill={nodeColor}
                fillOpacity="0.82"
              />
            </g>
          );
        })}
      </svg>
    </div>
  );
});
CanvasPreviewSvg.displayName = 'CanvasPreviewSvg';

export const CanvasLobby: React.FC<CanvasLobbyProps> = React.memo(({
  workspaceName,
  canvases,
  lastSavedAt = null,
  onOpenCanvas,
  onCreateCanvas,
  onRenameCanvas,
  onDuplicateCanvas,
  onDeleteCanvas,
  onOpenWorkspace,
}) => {
  const { bindHover } = useHoverLabelActions();
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [confirmDeleteFolder, setConfirmDeleteFolder] = useState<string | null>(null);

  const commitRename = (canvasId: string) => {
    const trimmed = renameDraft.trim();
    if (trimmed) onRenameCanvas(canvasId, trimmed);
    setRenamingId(null);
  };

  return (
    <div className="app-shell bg-[#101310] text-[#eaf0e5] flex flex-col overflow-hidden">
      {/* Top Bar */}
      <header className="min-h-12 sm:min-h-14 shrink-0 border-b border-[#272f26] bg-[#111511] safe-top safe-x py-2 flex items-center justify-between gap-4">
        <div className="flex items-center gap-2.5 shrink-0">
          <span
            className="w-6 h-6 rounded-full border-[1.5px] border-[#b7ef70] flex items-center justify-center gap-[2px] -rotate-25"
            aria-hidden="true"
          >
            <span className="w-[2px] h-2 rounded-full bg-[#b7ef70]" />
            <span className="w-[2px] h-3 rounded-full bg-[#b7ef70]" />
          </span>
          <span className="font-['Manrope',sans-serif] font-extrabold text-[17px] tracking-[-0.03em] text-[#f0f4ec] whitespace-nowrap">
            Qwnsr
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            data-testid="lobby-workspace-btn"
            aria-label="Workspace"
            onClick={onOpenWorkspace}
            {...bindHover('Workspace & YAML')}
            className="w-8 h-8 rounded-md border border-[#2d362b] bg-[#191f18] text-[#b6c0af] hover:text-[#b7ef70] hover:border-[#4b5d42] transition-colors cursor-pointer flex items-center justify-center"
          >
            <Folder className="w-4 h-4" />
          </button>

          <button
            type="button"
            data-testid="lobby-new-canvas-btn"
            aria-label="New canvas"
            onClick={onCreateCanvas}
            {...bindHover('New canvas')}
            className="w-8 h-8 rounded-md bg-[#b7ef70] text-[#141d0f] hover:bg-[#c8f78b] transition-colors cursor-pointer flex items-center justify-center"
          >
            <Plus className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="w-full max-w-[1220px] mx-auto safe-x py-5 sm:py-8 flex-1 min-h-0 overflow-y-auto overscroll-contain-panel">
        <div className="mb-6 flex items-baseline justify-between gap-4">
          <h1 className="font-['Manrope',sans-serif] font-bold text-2xl tracking-[-0.025em] text-[#f1f6ec]">
            Canvases
          </h1>
          <div className="flex items-center gap-3 font-mono text-[11px] text-[#7e8b78] tabular-nums">
            {lastSavedAt && (
              <span data-testid="lobby-autosave-status" className="text-[#7da365]">
                Saved {formatEditedTime(lastSavedAt)}
              </span>
            )}
            <span>{workspaceName}</span>
          </div>
        </div>

        <section
          aria-label="Saved canvases"
          className="grid grid-cols-1 min-[520px]:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5"
        >
          {canvases.map((canvas) => {
            const rootCount = getRootLoops(canvas.loops).length;
            let audioCount = 0;
            let midiCount = 0;
            let curveCount = 0;
            for (let i = 0; i < canvas.loops.length; i++) {
              const kind = canvas.loops[i].kind;
              if (kind === 'audio') audioCount++;
              else if (kind === 'midi') midiCount++;
              else if (kind === 'curve') curveCount++;
            }
            const isRenaming = renamingId === canvas.id;
            const isConfirmingDelete = confirmDeleteFolder === canvas.folderName;
            return (
              <article
                key={canvas.id}
                data-testid={`canvas-tile-${canvas.folderName}`}
                className="group flex flex-col bg-[#161b15] border border-[#2a3328] rounded-xl overflow-hidden hover:border-[#536c45] transition-colors"
              >
                <button
                  type="button"
                  onClick={() => onOpenCanvas(canvas.id)}
                  {...bindHover(`Open ${canvas.name}`)}
                  className="text-left w-full cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#b7ef70]"
                >
                  <CanvasPreviewSvg canvas={canvas} />
                </button>

                <div className="p-4 flex items-center justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    {isRenaming ? (
                      <div className="flex items-center gap-1">
                        <input
                          type="text"
                          autoFocus
                          data-testid={`rename-input-${canvas.folderName}`}
                          value={renameDraft}
                          onChange={(e) => setRenameDraft(e.target.value)}
                          onBlur={() => commitRename(canvas.id)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') commitRename(canvas.id);
                            if (e.key === 'Escape') setRenamingId(null);
                          }}
                          className="w-full bg-[#1b221a] border border-[#b7ef70] rounded px-2 py-0.5 font-['Manrope',sans-serif] font-bold text-sm text-[#f0f4ec] focus:outline-none"
                        />
                        <button
                          type="button"
                          aria-label="Save name"
                          onMouseDown={(e) => {
                            e.preventDefault();
                            commitRename(canvas.id);
                          }}
                          className="w-6 h-6 rounded bg-[#23321e] text-[#b7ef70] flex items-center justify-center shrink-0 cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onOpenCanvas(canvas.id)}
                        className="text-left w-full cursor-pointer"
                      >
                        <h2 className="font-['Manrope',sans-serif] font-bold text-base text-[#edf3e7] group-hover:text-[#b7ef70] transition-colors truncate">
                          {canvas.name}
                        </h2>
                      </button>
                    )}
                    <div className="mt-0.5 font-mono text-[10px] text-[#7b8875] flex items-center gap-1.5 truncate">
                      <span className="truncate">{canvas.folderName}/canvas.yaml</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums shrink-0" title="Last edited">
                        {formatEditedTime(canvas.updatedAt)}
                      </span>
                    </div>
                  </div>
                  {!isRenaming && (
                    <button
                      type="button"
                      onClick={() => onOpenCanvas(canvas.id)}
                      aria-label={`Open ${canvas.name}`}
                      className="shrink-0 text-[#6e7b68] group-hover:text-[#b7ef70] transition-colors cursor-pointer"
                    >
                      <ArrowUpRight className="w-4 h-4" />
                    </button>
                  )}
                </div>

                <div className="mt-auto px-4 pb-3 pt-2.5 border-t border-[#232b22] flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 font-mono text-[10px] text-[#83907d] tabular-nums truncate">
                    <span>{canvas.loops.length}</span>
                    <span aria-hidden="true">·</span>
                    <span>{rootCount}r</span>
                    {audioCount > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-[#7bd3e8]">{audioCount}a</span>
                      </>
                    )}
                    {midiCount > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-[#c9a6f7]">{midiCount}m</span>
                      </>
                    )}
                    {curveCount > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-[#f2a66d]">{curveCount}c</span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span>{canvas.bpm} bpm</span>
                    {canvas.timeSignature && canvas.timeSignature !== '4/4' && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{canvas.timeSignature}</span>
                      </>
                    )}
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    {isConfirmingDelete ? (
                      <>
                        <button
                          type="button"
                          data-testid={`confirm-delete-${canvas.folderName}`}
                          onClick={() => {
                            setConfirmDeleteFolder(null);
                            onDeleteCanvas(canvas.folderName);
                          }}
                          className="h-7 px-2 rounded-md border border-[#8e4438] bg-[#3b1d18] text-[#ffaea0] font-mono text-[10px] cursor-pointer"
                        >
                          Delete
                        </button>
                        <button
                          type="button"
                          aria-label="Cancel delete"
                          onClick={() => setConfirmDeleteFolder(null)}
                          className="w-7 h-7 rounded-md flex items-center justify-center text-[#9ba896] hover:bg-[#232b21] cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          data-testid={`rename-btn-${canvas.folderName}`}
                          onClick={() => {
                            setRenamingId(canvas.id);
                            setRenameDraft(canvas.name);
                          }}
                          aria-label={`Rename ${canvas.name}`}
                          {...bindHover(`Rename ${canvas.name}`)}
                          className="w-7 h-7 rounded-md flex items-center justify-center text-[#879481] hover:text-[#edf2e8] hover:bg-[#232b21] transition-colors cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          data-testid={`duplicate-btn-${canvas.folderName}`}
                          onClick={() => onDuplicateCanvas(canvas.folderName)}
                          aria-label={`Duplicate ${canvas.name}`}
                          {...bindHover(`Duplicate ${canvas.name}`)}
                          className="w-7 h-7 rounded-md flex items-center justify-center text-[#879481] hover:text-[#edf2e8] hover:bg-[#232b21] transition-colors cursor-pointer"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                        {canvases.length > 1 && (
                          <button
                            type="button"
                            data-testid={`delete-btn-${canvas.folderName}`}
                            onClick={() => setConfirmDeleteFolder(canvas.folderName)}
                            aria-label={`Delete ${canvas.name}`}
                            {...bindHover(`Delete ${canvas.name}`)}
                            className="w-7 h-7 rounded-md flex items-center justify-center text-[#879481] hover:text-[#f09e8b] hover:bg-[#2d1f1b] transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>
              </article>
            );
          })}

          <button
            type="button"
            onClick={onCreateCanvas}
            aria-label="New canvas"
            {...bindHover('New canvas')}
            className="min-h-[240px] flex items-center justify-center rounded-xl border border-dashed border-[#344031] bg-[#131812]/70 hover:border-[#b7ef70] hover:bg-[#192017] text-[#8d9a87] hover:text-[#b7ef70] transition-colors cursor-pointer"
          >
            <span className="w-11 h-11 rounded-full border border-current flex items-center justify-center">
              <Plus className="w-5 h-5" />
            </span>
          </button>
        </section>
      </main>

      <BottomBar
        mode="lobby"
        workspaceName={workspaceName}
        canvasCount={canvases.length}
        lastSavedAt={lastSavedAt}
      />
    </div>
  );
});
CanvasLobby.displayName = 'CanvasLobby';
