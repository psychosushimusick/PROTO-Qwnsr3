import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Trash2, TrendingUp, Activity, Triangle, Minus } from 'lucide-react';
import type { CurveLoopData, CurvePoint, LoopNode } from '../types/loop';
import { clamp01, normalizeCurvePoints } from '../utils/loopMath';
import { transportEngine } from '../engine/transportEngine';
import { useHoverLabelActions } from './HoverLabelContext';

interface CurveLoopEditorProps {
  loop: LoopNode;
  onUpdateLoop: (loopId: string, patch: Partial<LoopNode>) => void;
}

const PRESETS: Record<'ramp' | 'arch' | 'sine' | 'flat', CurvePoint[]> = {
  ramp: [
    { id: 'r-0', x: 0, y: 0 },
    { id: 'r-1', x: 1, y: 1 },
  ],
  arch: [
    { id: 'a-0', x: 0, y: 0 },
    { id: 'a-1', x: 0.5, y: 1 },
    { id: 'a-2', x: 1, y: 0 },
  ],
  sine: [
    { id: 's-0', x: 0, y: 0.5 },
    { id: 's-1', x: 0.25, y: 1 },
    { id: 's-2', x: 0.5, y: 0.5 },
    { id: 's-3', x: 0.75, y: 0 },
    { id: 's-4', x: 1, y: 0.5 },
  ],
  flat: [
    { id: 'f-0', x: 0, y: 0.5 },
    { id: 'f-1', x: 1, y: 0.5 },
  ],
};

export const CurveLoopEditor: React.FC<CurveLoopEditorProps> = React.memo(({ loop, onUpdateLoop }) => {
  const { bindHover } = useHoverLabelActions();
  const svgRef = useRef<SVGSVGElement>(null);
  const playheadRef = useRef<HTMLDivElement>(null);
  const readoutRef = useRef<HTMLSpanElement>(null);
  const dragIdRef = useRef<string | null>(null);
  const dragRafRef = useRef<number>(0);
  const pendingDragRef = useRef<{ id: string; x: number; y: number } | null>(null);
  const latestPointsRef = useRef<CurvePoint[]>([]);
  const [selectedPointId, setSelectedPointId] = useState<string | null>(null);

  const curve: CurveLoopData = loop.curve ?? { points: [] };
  const points = curve.points;
  latestPointsRef.current = points;

  const commitPoints = (next: CurvePoint[]) => {
    onUpdateLoop(loop.id, {
      curve: {
        points: normalizeCurvePoints(next),
      },
    });
  };

  // Zero-reflow 60fps GPU-composited playhead line & dirty-checked normalized Y readout.
  // Caches container width via ResizeObserver (eliminates 60fps clientWidth layout thrash)
  // and backs off to low-CPU idle polling when stopped or tab-hidden.
  useEffect(() => {
    let raf = 0;
    let idleTimer: ReturnType<typeof setTimeout> | null = null;
    let stopped = false;
    let wasVisible = false;
    let lastPx = -1;
    let lastReadout = '';
    let cachedW = playheadRef.current?.parentElement?.clientWidth || 270;

    const container = playheadRef.current?.parentElement ?? null;
    let ro: ResizeObserver | null = null;
    if (container && typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver((entries) => {
        const w = entries[0]?.contentRect?.width;
        if (typeof w === 'number' && w > 0) cachedW = w;
      });
      ro.observe(container);
    }

    const scheduleNext = (active: boolean) => {
      if (stopped) return;
      if (typeof document !== 'undefined' && document.hidden) {
        idleTimer = setTimeout(() => {
          idleTimer = null;
          raf = requestAnimationFrame(tick);
        }, 250);
      } else if (active) {
        raf = requestAnimationFrame(tick);
      } else {
        idleTimer = setTimeout(() => {
          idleTimer = null;
          raf = requestAnimationFrame(tick);
        }, 120);
      }
    };

    const tick = () => {
      if (stopped) return;
      const rt = transportEngine.getRuntime(loop.id);
      const lineEl = playheadRef.current;
      const valEl = readoutRef.current;
      const active = rt.isRootPlaying || rt.isTriggeredRunning || rt.isAuditioning;

      if (lineEl) {
        if (active && !rt.isReceivingInput) {
          const p = rt.isAuditioning ? rt.auditionPhase : rt.phase;
          const px = Math.round(p * cachedW * 2) / 2;
          if (!wasVisible) {
            lineEl.style.opacity = '1';
            wasVisible = true;
          }
          if (px !== lastPx) {
            lineEl.style.transform = `translate3d(${px}px, 0, 0)`;
            lastPx = px;
          }
        } else if (wasVisible) {
          lineEl.style.opacity = '0';
          wasVisible = false;
          lastPx = -1;
        }
      }

      if (valEl) {
        let nextText: string;
        if (rt.currentCurveValue !== null) {
          nextText = `y ${rt.currentCurveValue.toFixed(2)}`;
        } else if (rt.isReceivingInput) {
          nextText = 'capturing';
        } else {
          nextText = `${points.length} pts`;
        }
        if (nextText !== lastReadout) {
          valEl.textContent = nextText;
          lastReadout = nextText;
        }
      }

      scheduleNext(active || rt.isReceivingInput);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      stopped = true;
      cancelAnimationFrame(raf);
      if (idleTimer !== null) clearTimeout(idleTimer);
      if (dragRafRef.current) cancelAnimationFrame(dragRafRef.current);
      ro?.disconnect();
    };
  }, [loop.id, points.length]);

  const clientToNormalized = (clientX: number, clientY: number): { x: number; y: number } | null => {
    const svg = svgRef.current;
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const x = clamp01((clientX - rect.left) / rect.width);
    const y = clamp01(1 - (clientY - rect.top) / rect.height);
    return {
      x: Number(x.toFixed(3)),
      y: Number(y.toFixed(3)),
    };
  };

  const handleSvgPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    const target = e.target as SVGElement;
    const ptId = target.getAttribute('data-point-id');
    if (ptId) {
      e.stopPropagation();
      dragIdRef.current = ptId;
      setSelectedPointId(ptId);
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }

    // Add a new normalized point (x, y) in [0, 1]
    const norm = clientToNormalized(e.clientX, e.clientY);
    if (!norm) return;
    const newId = `cp-${Date.now().toString(36)}-${Math.floor(Math.random() * 1000)}`;
    const nextPt: CurvePoint = { id: newId, x: norm.x, y: norm.y };
    commitPoints([...points, nextPt]);
    setSelectedPointId(newId);
    dragIdRef.current = newId;
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleSvgPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!dragIdRef.current) return;
    const norm = clientToNormalized(e.clientX, e.clientY);
    if (!norm) return;
    pendingDragRef.current = { id: dragIdRef.current, x: norm.x, y: norm.y };
    if (!dragRafRef.current) {
      dragRafRef.current = requestAnimationFrame(() => {
        dragRafRef.current = 0;
        const pending = pendingDragRef.current;
        pendingDragRef.current = null;
        if (!pending) return;
        commitPoints(
          latestPointsRef.current.map((p) =>
            p.id === pending.id ? { ...p, x: pending.x, y: pending.y } : p,
          ),
        );
      });
    }
  };

  const handleSvgPointerUp = () => {
    dragIdRef.current = null;
    if (dragRafRef.current) {
      cancelAnimationFrame(dragRafRef.current);
      dragRafRef.current = 0;
    }
    const pending = pendingDragRef.current;
    pendingDragRef.current = null;
    if (pending) {
      commitPoints(
        latestPointsRef.current.map((p) =>
          p.id === pending.id ? { ...p, x: pending.x, y: pending.y } : p,
        ),
      );
    }
  };

  const handleRemovePoint = (ptId: string) => {
    commitPoints(points.filter((p) => p.id !== ptId));
    if (selectedPointId === ptId) setSelectedPointId(null);
  };

  const { pathD, areaD } = useMemo(() => {
    if (points.length === 0) return { pathD: '', areaD: '' };
    const pD = points
      .map((p, i) => `${i === 0 ? 'M' : 'L'} ${(p.x * 100).toFixed(2)} ${((1 - p.y) * 100).toFixed(2)}`)
      .join(' ');
    const aD =
      points.length > 1
        ? `${pD} L ${(points[points.length - 1].x * 100).toFixed(2)} 100 L ${(points[0].x * 100).toFixed(2)} 100 Z`
        : '';
    return { pathD: pD, areaD: aD };
  }, [points]);

  const selectedPt = selectedPointId ? points.find((p) => p.id === selectedPointId) ?? null : null;

  return (
    <div className="p-3.5 border-b border-[#262e24] space-y-2.5" data-testid="curve-loop-editor">
      {/* Header & Preset Actions */}
      <div className="flex items-center justify-between gap-2">
        <span ref={readoutRef} className="font-mono text-[10px] text-[#f2a66d] tabular-nums">
          {points.length} pts
        </span>

        <div className="flex items-center gap-1">
          <button
            type="button"
            data-testid="curve-preset-ramp"
            aria-label="Ramp curve preset"
            onClick={() => commitPoints(PRESETS.ramp.map((p, i) => ({ ...p, id: `r-${Date.now()}-${i}` })))}
            {...bindHover('Ramp (0 → 1)')}
            className="w-6 h-6 rounded border border-[#423529] bg-[#211b15] text-[#f2a66d] hover:bg-[#2d241b] flex items-center justify-center cursor-pointer"
          >
            <TrendingUp className="w-3 h-3" />
          </button>
          <button
            type="button"
            data-testid="curve-preset-arch"
            aria-label="Arch curve preset"
            onClick={() => commitPoints(PRESETS.arch.map((p, i) => ({ ...p, id: `a-${Date.now()}-${i}` })))}
            {...bindHover('Triangle arch')}
            className="w-6 h-6 rounded border border-[#423529] bg-[#211b15] text-[#f2a66d] hover:bg-[#2d241b] flex items-center justify-center cursor-pointer"
          >
            <Triangle className="w-3 h-3" />
          </button>
          <button
            type="button"
            data-testid="curve-preset-sine"
            aria-label="Sine curve preset"
            onClick={() => commitPoints(PRESETS.sine.map((p, i) => ({ ...p, id: `s-${Date.now()}-${i}` })))}
            {...bindHover('Wave cycle')}
            className="w-6 h-6 rounded border border-[#423529] bg-[#211b15] text-[#f2a66d] hover:bg-[#2d241b] flex items-center justify-center cursor-pointer"
          >
            <Activity className="w-3 h-3" />
          </button>
          <button
            type="button"
            data-testid="curve-preset-flat"
            aria-label="Flat curve preset"
            onClick={() => commitPoints(PRESETS.flat.map((p, i) => ({ ...p, id: `f-${Date.now()}-${i}` })))}
            {...bindHover('Flat 0.5')}
            className="w-6 h-6 rounded border border-[#423529] bg-[#211b15] text-[#f2a66d] hover:bg-[#2d241b] flex items-center justify-center cursor-pointer"
          >
            <Minus className="w-3 h-3" />
          </button>
          <button
            type="button"
            data-testid="curve-clear-btn"
            aria-label="Clear curve points"
            onClick={() => {
              commitPoints([]);
              setSelectedPointId(null);
            }}
            {...bindHover('Clear curve')}
            className="w-6 h-6 rounded border border-[#493631] bg-[#221917] text-[#dca093] hover:bg-[#2e201d] flex items-center justify-center cursor-pointer"
          >
            <Trash2 className="w-3 h-3" />
          </button>
        </div>
      </div>

      {/* Normalized 0..1 XY Plot */}
      <div className="relative h-28 rounded-lg overflow-hidden border border-[#3d3126] bg-[#14120f] select-none touch-none">
        {/* Y-axis normalized labels */}
        <span className="pointer-events-none absolute top-1 left-1.5 font-mono text-[8px] text-[#7b6c5c] tabular-nums">
          1.0
        </span>
        <span className="pointer-events-none absolute bottom-1 left-1.5 font-mono text-[8px] text-[#7b6c5c] tabular-nums">
          0.0
        </span>
        <span className="pointer-events-none absolute bottom-1 right-1.5 font-mono text-[8px] text-[#7b6c5c] tabular-nums">
          1.0
        </span>

        <svg
          ref={svgRef}
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          data-testid="curve-xy-svg"
          onPointerDown={handleSvgPointerDown}
          onPointerMove={handleSvgPointerMove}
          onPointerUp={handleSvgPointerUp}
          onPointerCancel={handleSvgPointerUp}
          {...bindHover('Click to add point · drag to edit · double-click point to remove')}
          className="w-full h-full block cursor-crosshair"
        >
          {/* Normalized grid lines at 0.25, 0.5, 0.75 */}
          {[25, 50, 75].map((pos) => (
            <React.Fragment key={pos}>
              <line
                x1={pos}
                y1={0}
                x2={pos}
                y2={100}
                stroke={pos === 50 ? '#3a3026' : '#262019'}
                strokeWidth="0.6"
                vectorEffect="non-scaling-stroke"
              />
              <line
                x1={0}
                y1={pos}
                x2={100}
                y2={pos}
                stroke={pos === 50 ? '#3a3026' : '#262019'}
                strokeWidth="0.6"
                vectorEffect="non-scaling-stroke"
              />
            </React.Fragment>
          ))}

          {/* Filled curve area */}
          {areaD && <path d={areaD} fill="rgba(242, 166, 109, 0.14)" />}

          {/* Curve polyline */}
          {pathD && (
            <path
              d={pathD}
              fill="none"
              stroke="#f2a66d"
              strokeWidth="1.8"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
          )}

          {/* Control points */}
          {points.map((pt) => {
            const isSel = pt.id === selectedPointId;
            return (
              <circle
                key={pt.id}
                data-point-id={pt.id}
                cx={pt.x * 100}
                cy={(1 - pt.y) * 100}
                r={isSel ? 3.8 : 2.8}
                fill={isSel ? '#fff3e6' : '#f2a66d'}
                stroke="#14120f"
                strokeWidth="0.8"
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  handleRemovePoint(pt.id);
                }}
                className="cursor-grab active:cursor-grabbing"
              />
            );
          })}
        </svg>

        <div
          ref={playheadRef}
          className="pointer-events-none absolute top-0 bottom-0 left-0 w-[2px] bg-[#fff4e6] shadow-[0_0_8px_rgba(255,244,230,0.6)] will-change-transform"
          style={{ transform: 'translate3d(0px, 0, 0)', opacity: 0 }}
        />
      </div>

      {/* Selected point normalized coordinate readout / direct edit */}
      {selectedPt && (
        <div className="flex items-center justify-between gap-2 font-mono text-[10px] text-[#c7b5a4] bg-[#1b1713] border border-[#322920] rounded-md px-2 py-1">
          <div className="flex items-center gap-2">
            <label className="flex items-center gap-1">
              <span className="text-[#87786a]">x</span>
              <input
                type="number"
                min="0"
                max="1"
                step="0.01"
                value={selectedPt.x}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (!Number.isFinite(val)) return;
                  commitPoints(
                    points.map((p) => (p.id === selectedPt.id ? { ...p, x: clamp01(val) } : p)),
                  );
                }}
                className="w-12 bg-[#14120f] border border-[#3a3026] rounded px-1 py-0.5 tabular-nums text-[#f2e8df] focus:outline-none focus:border-[#f2a66d]"
              />
            </label>
            <label className="flex items-center gap-1">
              <span className="text-[#87786a]">y</span>
              <input
                type="number"
                min="0"
                max="1"
                step="0.01"
                value={selectedPt.y}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (!Number.isFinite(val)) return;
                  commitPoints(
                    points.map((p) => (p.id === selectedPt.id ? { ...p, y: clamp01(val) } : p)),
                  );
                }}
                className="w-12 bg-[#14120f] border border-[#3a3026] rounded px-1 py-0.5 tabular-nums text-[#f2e8df] focus:outline-none focus:border-[#f2a66d]"
              />
            </label>
          </div>
          <button
            type="button"
            aria-label="Delete selected curve point"
            onClick={() => handleRemovePoint(selectedPt.id)}
            {...bindHover('Delete point')}
            className="text-[#dca093] hover:text-white cursor-pointer"
          >
            <Trash2 className="w-3 h-3" />
          </button>
        </div>
      )}
    </div>
  );
});
CurveLoopEditor.displayName = 'CurveLoopEditor';
