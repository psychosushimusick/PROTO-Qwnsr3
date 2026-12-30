import React from 'react';
import { Plus, Copy, Trash2, ArrowUpRight } from 'lucide-react';
import type { StudioCanvas } from '../types/loop';
import { getPointWorldPosition, getRootLoops } from '../utils/loopMath';

interface CanvasLobbyProps {
  canvases: StudioCanvas[];
  onOpenCanvas: (canvasId: string) => void;
  onCreateCanvas: () => void;
  onDuplicateCanvas: (canvasId: string) => void;
  onDeleteCanvas: (canvasId: string) => void;
}

function CanvasPreviewSvg({ canvas }: { canvas: StudioCanvas }) {
  const loops = canvas.loops;
  if (loops.length === 0) {
    return (
      <div className="h-44 w-full bg-[#121711] flex items-center justify-center text-xs font-mono text-[#6e7b68]">
        Empty canvas
      </div>
    );
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const l of loops) {
    minX = Math.min(minX, l.x - l.radius * 1.15);
    maxX = Math.max(maxX, l.x + l.radius * 1.15);
    minY = Math.min(minY, l.y - l.radius * 1.15);
    maxY = Math.max(maxY, l.y + l.radius * 1.15);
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
        {/* Tether lines */}
        {loops.map((loop) => {
          if (!loop.parentId || loop.parentPointIndex === null) return null;
          const parent = loopMap.get(loop.parentId);
          if (!parent) return null;
          const wp = getPointWorldPosition(parent, loop.parentPointIndex);
          return (
            <line
              key={`tether-${loop.id}`}
              x1={wp.x}
              y1={wp.y}
              x2={loop.x}
              y2={loop.y}
              stroke={loop.color}
              strokeOpacity="0.45"
              strokeWidth={Math.max(1.5, vbW * 0.004)}
              strokeDasharray={loop.mode === 'waiting' ? `${vbW * 0.012} ${vbW * 0.008}` : undefined}
            />
          );
        })}

        {/* Loop rings */}
        {loops.map((loop) => {
          const isWaiting = loop.mode === 'waiting';
          const isRoot = loop.parentId === null;
          return (
            <g key={loop.id}>
              {isWaiting && (
                <circle
                  cx={loop.x}
                  cy={loop.y}
                  r={loop.radius * 1.12}
                  fill="none"
                  stroke={loop.color}
                  strokeOpacity="0.45"
                  strokeWidth={Math.max(1.4, vbW * 0.0038)}
                  strokeDasharray={`${vbW * 0.018} ${vbW * 0.014}`}
                />
              )}
              <circle
                cx={loop.x}
                cy={loop.y}
                r={loop.radius}
                fill={isRoot ? 'rgba(34,47,29,0.5)' : 'rgba(21,27,20,0.65)'}
                stroke={loop.color}
                strokeOpacity={isRoot ? 0.95 : 0.8}
                strokeWidth={Math.max(1.6, vbW * (isRoot ? 0.0065 : 0.0046))}
              />
              <circle
                cx={loop.x}
                cy={loop.y}
                r={Math.max(3, loop.radius * 0.22)}
                fill={loop.color}
                fillOpacity={isRoot ? 0.9 : 0.55}
              />
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export const CanvasLobby: React.FC<CanvasLobbyProps> = ({
  canvases,
  onOpenCanvas,
  onCreateCanvas,
  onDuplicateCanvas,
  onDeleteCanvas,
}) => {
  const totalLoops = canvases.reduce((sum, c) => sum + c.loops.length, 0);

  return (
    <div className="min-h-screen w-screen bg-[#101310] text-[#eaf0e5] flex flex-col overflow-y-auto">
      {/* Top Bar */}
      <header className="h-14 shrink-0 border-b border-[#272f26] bg-[#111511] px-6 flex items-center justify-between gap-6">
        <div className="flex items-center gap-2.5 shrink-0">
          <span
            className="w-6 h-6 rounded-full border-[1.5px] border-[#b7ef70] flex items-center justify-center gap-[2px] -rotate-25"
            aria-hidden="true"
          >
            <span className="w-[2px] h-2 rounded-full bg-[#b7ef70]" />
            <span className="w-[2px] h-3 rounded-full bg-[#b7ef70]" />
          </span>
          <span className="font-['Manrope',sans-serif] font-extrabold text-[17px] tracking-[-0.03em] text-[#f0f4ec] whitespace-nowrap">
            Loopform
          </span>
        </div>

        <div className="hidden sm:flex items-center gap-2 font-mono text-[11px] text-[#8d9987] tabular-nums whitespace-nowrap">
          <span>{canvases.length} {canvases.length === 1 ? 'canvas' : 'canvases'}</span>
          <span aria-hidden="true">·</span>
          <span>{totalLoops} total loops</span>
        </div>

        <button
          type="button"
          data-testid="lobby-new-canvas-btn"
          onClick={onCreateCanvas}
          className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#b7ef70] text-[#141d0f] text-xs font-bold hover:bg-[#c8f78b] transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <Plus className="w-3.5 h-3.5" />
          New canvas
        </button>
      </header>

      {/* Main Content */}
      <main className="w-full max-w-[1220px] mx-auto px-6 py-10 flex-1">
        <div className="max-w-2xl mb-8">
          <h1 className="font-['Manrope',sans-serif] font-extrabold text-3xl sm:text-4xl tracking-[-0.03em] text-[#f1f6ec]">
            Your loop canvases
          </h1>
          <p className="mt-2.5 text-sm leading-relaxed text-[#95a28f]">
            Open any canvas to build multi-root setups, recursive waiting show sequences, and high-resolution loops up to 128 divisions per bar.
          </p>
        </div>

        {/* Tile Grid */}
        <section
          aria-label="Saved canvases"
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5"
        >
          {canvases.map((canvas) => {
            const rootCount = getRootLoops(canvas.loops).length;
            const waitingCount = canvas.loops.filter((l) => l.mode === 'waiting').length;
            return (
              <article
                key={canvas.id}
                data-testid={`canvas-tile-${canvas.id}`}
                className="group flex flex-col bg-[#161b15] border border-[#2a3328] rounded-xl overflow-hidden hover:border-[#536c45] transition-colors"
              >
                <button
                  type="button"
                  onClick={() => onOpenCanvas(canvas.id)}
                  className="text-left w-full cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#b7ef70]"
                >
                  <CanvasPreviewSvg canvas={canvas} />
                  <div className="p-4">
                    <div className="flex items-start justify-between gap-2">
                      <h2 className="font-['Manrope',sans-serif] font-bold text-base text-[#edf3e7] group-hover:text-[#b7ef70] transition-colors">
                        {canvas.name}
                      </h2>
                      <ArrowUpRight className="w-4 h-4 shrink-0 text-[#6e7b68] group-hover:text-[#b7ef70] transition-colors mt-0.5" />
                    </div>
                    <p className="mt-1.5 text-xs leading-relaxed text-[#8f9c89] line-clamp-2">
                      {canvas.description}
                    </p>
                  </div>
                </button>

                <div className="mt-auto px-4 pb-3.5 pt-2.5 border-t border-[#232b22] flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 font-mono text-[10px] text-[#83907d] tabular-nums truncate">
                    <span>{canvas.loops.length} loops</span>
                    <span aria-hidden="true">·</span>
                    <span>{rootCount} {rootCount === 1 ? 'root' : 'roots'}</span>
                    {waitingCount > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-[#e3c16e]">{waitingCount} waiting</span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span>{canvas.bpm} bpm</span>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => onDuplicateCanvas(canvas.id)}
                      aria-label={`Duplicate ${canvas.name}`}
                      title="Duplicate canvas"
                      className="w-7 h-7 rounded-md flex items-center justify-center text-[#879481] hover:text-[#edf2e8] hover:bg-[#232b21] transition-colors cursor-pointer"
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                    {canvases.length > 1 && (
                      <button
                        type="button"
                        onClick={() => onDeleteCanvas(canvas.id)}
                        aria-label={`Delete ${canvas.name}`}
                        title="Delete canvas"
                        className="w-7 h-7 rounded-md flex items-center justify-center text-[#879481] hover:text-[#f09e8b] hover:bg-[#2d1f1b] transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </article>
            );
          })}

          {/* Create New Blank Canvas Tile */}
          <button
            type="button"
            onClick={onCreateCanvas}
            className="min-h-[268px] flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-[#344031] bg-[#131812]/70 hover:border-[#b7ef70] hover:bg-[#192017] text-[#98a691] hover:text-[#b7ef70] transition-colors cursor-pointer p-6"
          >
            <span className="w-11 h-11 rounded-full border border-current flex items-center justify-center">
              <Plus className="w-5 h-5" />
            </span>
            <div className="text-center">
              <div className="font-['Manrope',sans-serif] font-bold text-sm text-[#e6ede0]">
                New blank canvas
              </div>
              <div className="mt-1 text-xs text-[#808d7b]">
                Start with a root loop and branch out
              </div>
            </div>
          </button>
        </section>
      </main>
    </div>
  );
};
