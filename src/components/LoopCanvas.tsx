import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  Play,
  Pause,
  Square,
  RotateCcw,
  ZoomIn,
  ZoomOut,
  ChevronRight,
  Plus,
  Trash2,
  Crosshair,
  GitBranch,
  Hourglass,
  Repeat,
  Maximize2,
  AudioWaveform,
  Music,
  Circle,
  Spline,
  Speaker,
  Mic,
  Keyboard,
  SlidersHorizontal,
  Zap,
  Power,
} from 'lucide-react';
import type {
  CameraState,
  DragSpawnState,
  FxType,
  LoopKind,
  LoopMode,
  LoopNode,
  NonLoopKind,
  PointHandleHit,
  TriggerConnection,
} from '../types/loop';
import { mergeTriggerConnections } from '../utils/loopMath';
import {
  createTouchGestureState,
  onTouchPointerDown,
  onTouchPointerMove,
  onTouchPointerUpOrCancel,
  type TouchGestureState,
} from '../utils/touchGestures';
import { normalizeSignalToTriggerData } from '../engine/signalToTrigger';
import { formatMidiNoteName, normalizeButtonData } from '../engine/buttonNode';
import {
  CHILD_SCALE_RATIO,
  CURVE_COLOR,
  TWO_PI,
  WAITING_COLOR,
  WAITING_OUTER_RAIL_FACTOR,
  cameraToFitLoops,
  cameraToFocusLoop,
  formatDurationCompact,
  formatZoomPercent,
  getAncestorChain,
  getEffectiveDurationBeats,
  getEffectiveDurationSeconds,
  getNearestPointIndex,
  getNodeKindLabel,
  getNodeVisualColor,
  getPointAngle,
  getPointWorldPosition,
  screenToWorld,
  worldToScreen,
  zoomAtScreenPoint,
} from '../utils/loopMath';
import {
  PROXIMITY_FULL_EDGE_DIST,
  PROXIMITY_MAX_EDGE_DIST,
  computeProximityBeams,
  getBeamColor,
  getFxLabel,
  getNodeInputSignal,
  getNodeOutputSignal,
  getNodeRadiusBounds,
  getSpeakerPositions,
  isNonLoopKind,
  isTriggerEmitterNonLoop,
  radiusToGain,
} from '../utils/proximityMath';
import { synthEngine } from '../audio/synthEngine';
import { hardwareIoEngine } from '../audio/hardwareIoEngine';
import { transportEngine } from '../engine/transportEngine';
import { useHoverLabel } from './HoverLabelContext';

interface LoopCanvasProps {
  canvasId: string;
  bpm: number;
  loops: LoopNode[];
  triggerConnections?: TriggerConnection[];
  selectedLoopIds: string[];
  playingRootIds: string[];
  auditioningIds: string[];
  waitingLoopIds: string[];
  receivingInputIds: string[];
  focusRequest: { loopId: string; nonce: number } | null;
  resetViewNonce: number;
  zoomCommand: { type: 'fit' | 'reset' | 'in' | 'out'; nonce: number } | null;
  recentlyAddedId?: string | null;
  onSelectLoops: (loopIds: string[]) => void;
  onToggleRootPlay: (rootId: string) => void;
  onToggleAudition: (loopId: string) => void;
  onTogglePoint: (loopId: string, pointIndex: number) => void;
  onSpawnChildLoop: (parentId: string, pointIndex: number | null, worldX: number, worldY: number, mode?: LoopMode, kind?: LoopKind) => void;
  onAddTriggerConnection?: (fromLoopId: string, fromPointIndex: number | null, toLoopId: string) => void;
  onSpawnRootLoopAtCoords: (worldX: number, worldY: number, mode: LoopMode, kind?: LoopKind) => void;
  onSpawnNonLoopAtCoords: (kind: NonLoopKind, worldX: number, worldY: number, options?: { fxType?: FxType }) => void;
  onResizeNode: (loopId: string, nextRadius: number) => void;
  onToggleHardwareLive?: (loopId: string) => void;
  onToggleNonLoopEnabled?: (loopId: string) => void;
  onFireButtonTrigger?: (loopId: string) => void;
  onToggleLoopMode: (loopId: string) => void;
  onMoveSelectedLoops: (loopIds: string[], dx: number, dy: number) => void;
  onDeleteLoop: (loopId: string) => void;
  onNodeClick?: (loopId: string) => void;
  onEmptyCanvasClick?: () => void;
  onTransportReadout?: (beats: number, seconds: number) => void;
}

interface ButtonOverlaySlot {
  loopId: string;
  name: string;
  isRoot: boolean;
  isNonLoop: boolean;
  kind: LoopKind;
  enabled: boolean;
  color: string;
  isRootPlaying: boolean;
  isAuditioning: boolean;
  isReceivingInput: boolean;
}

interface ContextMenuState {
  type: 'canvas' | 'node';
  x: number;
  y: number;
  worldX: number;
  worldY: number;
  loopId?: string;
}

function getBezierControlPoints(
  sx: number,
  sy: number,
  ex: number,
  ey: number,
  angle: number,
): [number, number, number, number] {
  const dx = ex - sx;
  const dy = ey - sy;
  const dist = Math.hypot(dx, dy);
  const handle = Math.max(18, Math.min(dist * 0.42, 160));
  const c1x = sx + Math.cos(angle) * handle;
  const c1y = sy + Math.sin(angle) * handle;
  const c2x = ex - dx * 0.25;
  const c2y = ey - dy * 0.25;
  return [c1x, c1y, c2x, c2y];
}

function sampleCubicBezier(
  t: number,
  p0x: number,
  p0y: number,
  p1x: number,
  p1y: number,
  p2x: number,
  p2y: number,
  p3x: number,
  p3y: number,
): { x: number; y: number } {
  const u = 1 - t;
  const uu = u * u;
  const uuu = uu * u;
  const tt = t * t;
  const ttt = tt * t;
  return {
    x: uuu * p0x + 3 * uu * t * p1x + 3 * u * tt * p2x + ttt * p3x,
    y: uuu * p0y + 3 * uu * t * p1y + 3 * u * tt * p2y + ttt * p3y,
  };
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return `rgba(183, 239, 112, ${Math.max(0, Math.min(1, alpha)).toFixed(3)})`;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha)).toFixed(3)})`;
}

function tracePolygon(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  sides: number,
  rotationOffset = 0,
): void {
  ctx.beginPath();
  for (let i = 0; i < sides; i++) {
    const a = rotationOffset + (i / sides) * TWO_PI;
    const x = cx + Math.cos(a) * radius;
    const y = cy + Math.sin(a) * radius;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function traceRoundedRect(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  halfW: number,
  halfH: number,
  corner: number,
): void {
  const r = Math.min(corner, halfW, halfH);
  const x = cx - halfW;
  const y = cy - halfH;
  const w = halfW * 2;
  const h = halfH * 2;
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function traceChamferedSquare(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  half: number,
  cut: number,
): void {
  ctx.beginPath();
  ctx.moveTo(cx - half + cut, cy - half);
  ctx.lineTo(cx + half - cut, cy - half);
  ctx.lineTo(cx + half, cy - half + cut);
  ctx.lineTo(cx + half, cy + half - cut);
  ctx.lineTo(cx + half - cut, cy + half);
  ctx.lineTo(cx - half + cut, cy + half);
  ctx.lineTo(cx - half, cy + half - cut);
  ctx.lineTo(cx - half, cy - half + cut);
  ctx.closePath();
}

/**
 * Draws subtle magnetic north/south polarity glows radiating out of the left (input = blue)
 * and right (output = red) sides of every node (loop and non-loop).
 */
function drawMagneticPolarityGlows(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  sR: number,
  inActive: number,
  outActive: number,
) {
  if (sR < 10) return;
  const glowR = Math.max(14, sR * 0.62);
  const inAlpha = Math.min(0.42, 0.16 + inActive * 0.24);
  const outAlpha = Math.min(0.42, 0.16 + outActive * 0.24);

  ctx.save();
  // Left pole — cool blue (Input side)
  const leftX = cx - sR * 0.94;
  const blueGrad = ctx.createRadialGradient(leftX, cy, 0, leftX, cy, glowR);
  blueGrad.addColorStop(0, `rgba(74, 158, 255, ${inAlpha.toFixed(3)})`);
  blueGrad.addColorStop(0.5, `rgba(74, 158, 255, ${(inAlpha * 0.36).toFixed(3)})`);
  blueGrad.addColorStop(1, 'rgba(74, 158, 255, 0)');
  ctx.fillStyle = blueGrad;
  ctx.beginPath();
  ctx.arc(leftX, cy, glowR, 0, TWO_PI);
  ctx.fill();

  // Subtle blue rim tint on left side
  ctx.beginPath();
  ctx.arc(cx, cy, sR + 1.4, Math.PI * 0.72, Math.PI * 1.28);
  ctx.strokeStyle = `rgba(96, 174, 255, ${(0.28 + inActive * 0.38).toFixed(3)})`;
  ctx.lineWidth = Math.max(1.2, Math.min(2.6, sR * 0.032));
  ctx.lineCap = 'round';
  ctx.stroke();

  // Right pole — warm red (Output side)
  const rightX = cx + sR * 0.94;
  const redGrad = ctx.createRadialGradient(rightX, cy, 0, rightX, cy, glowR);
  redGrad.addColorStop(0, `rgba(255, 92, 96, ${outAlpha.toFixed(3)})`);
  redGrad.addColorStop(0.5, `rgba(255, 92, 96, ${(outAlpha * 0.36).toFixed(3)})`);
  redGrad.addColorStop(1, 'rgba(255, 92, 96, 0)');
  ctx.fillStyle = redGrad;
  ctx.beginPath();
  ctx.arc(rightX, cy, glowR, 0, TWO_PI);
  ctx.fill();

  // Subtle red rim tint on right side
  ctx.beginPath();
  ctx.arc(cx, cy, sR + 1.4, -Math.PI * 0.28, Math.PI * 0.28);
  ctx.strokeStyle = `rgba(255, 110, 114, ${(0.28 + outActive * 0.38).toFixed(3)})`;
  ctx.lineWidth = Math.max(1.2, Math.min(2.6, sR * 0.032));
  ctx.lineCap = 'round';
  ctx.stroke();
  ctx.restore();
}

/**
 * Renders a real, low-resolution bipolar waveform inside a node.
 * Shows a calm flat baseline when there is no live audio signal (never placeholder animations).
 */
function drawLowResWaveform(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  width: number,
  maxHalfH: number,
  bins: number[],
  color: string,
  barCount = 16,
  baseAlpha = 0.85,
) {
  const count = bins.length > 0 ? bins.length : barCount;
  const slotW = width / count;
  const barW = Math.max(1.5, slotW * 0.56);
  const startX = cx - width / 2 + slotW / 2;

  ctx.save();
  // Quiet zero-crossing baseline
  ctx.beginPath();
  ctx.moveTo(cx - width / 2, cy);
  ctx.lineTo(cx + width / 2, cy);
  ctx.strokeStyle = hexToRgba(color, 0.24);
  ctx.lineWidth = 1;
  ctx.stroke();

  let hasSignal = false;
  for (let i = 0; i < bins.length; i++) {
    if (Math.abs(bins[i]) > 0.015) {
      hasSignal = true;
      break;
    }
  }

  ctx.fillStyle = color;
  if (!hasSignal) {
    // Stationary flat tick marks — zero placeholder animation
    ctx.globalAlpha = baseAlpha * 0.42;
    for (let i = 0; i < count; i++) {
      const bx = startX + i * slotW - barW / 2;
      ctx.fillRect(bx, cy - 1, barW, 2);
    }
  } else {
    ctx.globalAlpha = baseAlpha;
    for (let i = 0; i < count; i++) {
      const v = Math.max(-1, Math.min(1, bins[i] ?? 0));
      const amp = Math.max(1.5, Math.abs(v) * maxHalfH);
      const bx = startX + i * slotW - barW / 2;
      ctx.fillRect(bx, cy - amp, barW, amp * 2);
    }
  }
  ctx.restore();
}

function getResizeGripScreenPos(
  loop: LoopNode,
  cam: CameraState,
  width: number,
  height: number,
): { x: number; y: number; sR: number } {
  const center = worldToScreen(loop.x, loop.y, cam, width, height);
  const sR = loop.radius * cam.zoom;
  const outer =
    !isNonLoopKind(loop.kind) && loop.mode === 'waiting'
      ? sR * WAITING_OUTER_RAIL_FACTOR + 6
      : sR + 6;
  const angle = Math.PI / 4;
  return {
    x: center.x + Math.cos(angle) * outer,
    y: center.y + Math.sin(angle) * outer,
    sR,
  };
}

export const LoopCanvas: React.FC<LoopCanvasProps> = ({
  canvasId,
  bpm,
  loops,
  triggerConnections = [],
  selectedLoopIds,
  playingRootIds,
  auditioningIds,
  waitingLoopIds,
  receivingInputIds,
  focusRequest,
  resetViewNonce,
  zoomCommand,
  recentlyAddedId = null,
  onSelectLoops,
  onToggleRootPlay,
  onToggleAudition,
  onTogglePoint,
  onSpawnChildLoop,
  onAddTriggerConnection,
  onSpawnRootLoopAtCoords,
  onSpawnNonLoopAtCoords,
  onResizeNode,
  onToggleHardwareLive,
  onToggleNonLoopEnabled,
  onFireButtonTrigger,
  onToggleLoopMode,
  onMoveSelectedLoops,
  onDeleteLoop,
  onNodeClick,
  onEmptyCanvasClick,
  onTransportReadout,
}) => {
  const { setLabel, bindHover } = useHoverLabel();
  const wrapperRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const buttonRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const labelRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  const cameraRef = useRef<CameraState>({ x: 0, y: 0, zoom: 1 });
  const cameraTargetRef = useRef<CameraState | null>(null);
  const sizeRef = useRef({ width: 900, height: 640 });
  const lastFittedCanvasIdRef = useRef<string | null>(null);

  const loopsRef = useRef<LoopNode[]>(loops);
  const triggerConnectionsRef = useRef<TriggerConnection[]>(triggerConnections);
  const onAddTriggerConnectionRef = useRef(onAddTriggerConnection);
  const touchGestureRef = useRef<TouchGestureState>(createTouchGestureState());
  const selectedIdsRef = useRef<string[]>(selectedLoopIds);
  const onSelectRef = useRef(onSelectLoops);
  const onTogglePointRef = useRef(onTogglePoint);
  const onSpawnRef = useRef(onSpawnChildLoop);
  const onSpawnRootRef = useRef(onSpawnRootLoopAtCoords);
  const onSpawnNonLoopRef = useRef(onSpawnNonLoopAtCoords);
  const onResizeNodeRef = useRef(onResizeNode);
  const onToggleHardwareLiveRef = useRef(onToggleHardwareLive);
  const onMoveSelectedLoopsRef = useRef(onMoveSelectedLoops);
  const onDeleteRef = useRef(onDeleteLoop);
  const onNodeClickRef = useRef(onNodeClick);
  const onToggleNonLoopEnabledRef = useRef(onToggleNonLoopEnabled);
  const onFireButtonTriggerRef = useRef(onFireButtonTrigger);
  const onEmptyCanvasClickRef = useRef(onEmptyCanvasClick);
  const onTransportRef = useRef(onTransportReadout);
  const recentlyAddedRef = useRef<string | null>(recentlyAddedId);
  recentlyAddedRef.current = recentlyAddedId;

  loopsRef.current = loops;
  triggerConnectionsRef.current = triggerConnections;
  onAddTriggerConnectionRef.current = onAddTriggerConnection;
  selectedIdsRef.current = selectedLoopIds;
  onSelectRef.current = onSelectLoops;
  onTogglePointRef.current = onTogglePoint;
  onSpawnRef.current = onSpawnChildLoop;
  onSpawnRootRef.current = onSpawnRootLoopAtCoords;
  onSpawnNonLoopRef.current = onSpawnNonLoopAtCoords;
  onResizeNodeRef.current = onResizeNode;
  onToggleHardwareLiveRef.current = onToggleHardwareLive;
  onMoveSelectedLoopsRef.current = onMoveSelectedLoops;
  onDeleteRef.current = onDeleteLoop;
  onNodeClickRef.current = onNodeClick;
  onToggleNonLoopEnabledRef.current = onToggleNonLoopEnabled;
  onFireButtonTriggerRef.current = onFireButtonTrigger;
  onEmptyCanvasClickRef.current = onEmptyCanvasClick;
  onTransportRef.current = onTransportReadout;

  const [zoomLabel, setZoomLabel] = useState('100%');
  const [cursorStyle, setCursorStyle] = useState<'grab' | 'grabbing' | 'crosshair' | 'pointer' | 'move' | 'nwse-resize'>('grab');
  const [visibleZoomedLoopId, setVisibleZoomedLoopId] = useState<string>(selectedLoopIds[0] ?? loops[0]?.id ?? '');
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [selectionBoxState, setSelectionBoxState] = useState<{ startX: number; startY: number; currentX: number; currentY: number } | null>(null);

  const dragSpawnRef = useRef<DragSpawnState | null>(null);
  const resizeDragRef = useRef<{ loopId: string; startRadius: number; startDist: number } | null>(null);
  const panDragRef = useRef<{ startX: number; startY: number; camX: number; camY: number; moved: boolean } | null>(null);
  const moveLoopRef = useRef<{ startX: number; startY: number; initialWorldX: number; initialWorldY: number; moved: boolean; loopId?: string } | null>(null);
  const hoverHandleRef = useRef<{ loopId: string; pointIndex: number } | null>(null);
  const hoverResizeNodeIdRef = useRef<string | null>(null);
  const hoverLoopIdRef = useRef<string | null>(null);
  const lastCanvasHoverTextRef = useRef<string | null>(null);
  const pinchRef = useRef<{ dist: number; midX: number; midY: number } | null>(null);
  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const lastZoomDisplayRef = useRef(1);
  const lastBeatEmitRef = useRef(0);
  const lastFocusedIdRef = useRef<string>(selectedLoopIds[0] ?? '');

  // Central round handles for BOTH loop nodes (play/audition) and non-loop nodes (trigger-receiving enable/disable or button trigger)
  const overlaySlots: ButtonOverlaySlot[] = loops.map((loop) => ({
    loopId: loop.id,
    name: loop.name,
    isRoot: loop.parentId === null,
    isNonLoop: isNonLoopKind(loop.kind),
    kind: loop.kind,
    enabled: loop.enabled !== false,
    color: getNodeVisualColor(loop.mode, loop.kind, loop.fx?.signalType),
    isRootPlaying: playingRootIds.includes(loop.id),
    isAuditioning: auditioningIds.includes(loop.id),
    isReceivingInput: receivingInputIds.includes(loop.id),
  }));

  const syncZoomReadout = useCallback((zoom: number) => {
    const ratio = zoom / lastZoomDisplayRef.current;
    if (ratio > 1.015 || ratio < 0.985) {
      lastZoomDisplayRef.current = zoom;
      setZoomLabel(formatZoomPercent(zoom));
    }
  }, []);

  // Measure container & auto-fit camera cleanly on opening a new canvas
  useEffect(() => {
    const wrapper = wrapperRef.current;
    if (!wrapper) return;
    const updateSize = () => {
      const rect = wrapper.getBoundingClientRect();
      const width = Math.max(100, Math.round(rect.width));
      const height = Math.max(100, Math.round(rect.height));
      sizeRef.current = { width, height };
      const canvas = canvasRef.current;
      if (canvas) {
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        canvas.width = Math.round(width * dpr);
        canvas.height = Math.round(height * dpr);
      }
      if (lastFittedCanvasIdRef.current !== canvasId && loopsRef.current.length > 0) {
        lastFittedCanvasIdRef.current = canvasId;
        const fit = cameraToFitLoops(loopsRef.current, width, height);
        cameraRef.current = fit;
        cameraTargetRef.current = null;
        lastZoomDisplayRef.current = fit.zoom;
        setZoomLabel(formatZoomPercent(fit.zoom));
      }
    };
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(wrapper);
    return () => ro.disconnect();
  }, [canvasId]);

  useEffect(() => {
    if (!focusRequest) return;
    const target = loopsRef.current.find((l) => l.id === focusRequest.loopId);
    if (!target) return;
    const { width, height } = sizeRef.current;
    cameraTargetRef.current = cameraToFocusLoop(target, width, height);
  }, [focusRequest]);

  useEffect(() => {
    if (resetViewNonce === 0) return;
    const { width, height } = sizeRef.current;
    cameraTargetRef.current = cameraToFitLoops(loopsRef.current, width, height);
  }, [resetViewNonce]);

  useEffect(() => {
    if (!zoomCommand) return;
    const { width, height } = sizeRef.current;
    if (zoomCommand.type === 'fit') {
      cameraTargetRef.current = cameraToFitLoops(loopsRef.current, width, height);
    } else if (zoomCommand.type === 'reset') {
      const cur = cameraRef.current;
      cameraTargetRef.current = { x: cur.x, y: cur.y, zoom: 1 };
    } else if (zoomCommand.type === 'in') {
      cameraTargetRef.current = null;
      cameraRef.current = zoomAtScreenPoint(cameraRef.current, width / 2, height / 2, 1.25, width, height);
      syncZoomReadout(cameraRef.current.zoom);
    } else if (zoomCommand.type === 'out') {
      cameraTargetRef.current = null;
      cameraRef.current = zoomAtScreenPoint(cameraRef.current, width / 2, height / 2, 0.8, width, height);
      syncZoomReadout(cameraRef.current.zoom);
    }
  }, [zoomCommand, syncZoomReadout]);

  /**
   * Smart rim hit-testing that works effortlessly for 1..128 divisions!
   * When the pointer is close to a loop's circumference ring, snaps cleanly to the nearest subdivision point.
   */
  const hitTestPointHandle = useCallback((sx: number, sy: number): PointHandleHit | null => {
    const cam = cameraRef.current;
    const { width, height } = sizeRef.current;
    const list = loopsRef.current;
    let best: (PointHandleHit & { dist: number }) | null = null;

    for (let idx = list.length - 1; idx >= 0; idx--) {
      const loop = list[idx];
      if (isNonLoopKind(loop.kind)) continue;
      const screenRadius = loop.radius * cam.zoom;
      if (screenRadius < 18 || screenRadius > Math.max(width, height) * 8) continue;

      const center = worldToScreen(loop.x, loop.y, cam, width, height);
      const radialDist = Math.hypot(sx - center.x, sy - center.y);
      const bandWidth = Math.max(12, Math.min(20, screenRadius * 0.16));

      if (Math.abs(radialDist - screenRadius) <= bandWidth) {
        const angle = Math.atan2(sy - center.y, sx - center.x);
        const pointIndex = getNearestPointIndex(angle, loop.numPoints);
        const wp = getPointWorldPosition(loop, pointIndex);
        const sp = worldToScreen(wp.x, wp.y, cam, width, height);
        const dist = Math.hypot(sx - sp.x, sy - sp.y);

        // Favor exact rim proximity, breaking ties toward smaller nested loops
        const score = Math.abs(radialDist - screenRadius) + (loop.numPoints <= 24 ? dist * 0.1 : 0);
        if (!best || score < best.dist) {
          best = {
            loopId: loop.id,
            pointIndex,
            worldX: wp.x,
            worldY: wp.y,
            screenX: sp.x,
            screenY: sp.y,
            dist: score,
          };
        }
      }
    }

    if (!best) return null;
    return {
      loopId: best.loopId,
      pointIndex: best.pointIndex,
      worldX: best.worldX,
      worldY: best.worldY,
      screenX: best.screenX,
      screenY: best.screenY,
    };
  }, []);

  /**
   * Hit-testing for the dedicated bottom trigger handle on Signal-to-Trigger nodes.
   */
  const hitTestSignalToTriggerHandle = useCallback((sx: number, sy: number): { loopId: string; screenX: number; screenY: number } | null => {
    const cam = cameraRef.current;
    const { width, height } = sizeRef.current;
    const list = loopsRef.current;
    const hitRadius = 22;
    let best: { loopId: string; screenX: number; screenY: number; dist: number } | null = null;
    for (let idx = list.length - 1; idx >= 0; idx--) {
      const node = list[idx];
      if (!isTriggerEmitterNonLoop(node.kind)) continue;
      const sR = node.radius * cam.zoom;
      if (sR < 10) continue;
      const handleScreen = worldToScreen(node.x, node.y + node.radius, cam, width, height);
      const dist = Math.hypot(sx - handleScreen.x, sy - handleScreen.y);
      if (dist <= hitRadius && (!best || dist < best.dist)) {
        best = { loopId: node.id, screenX: handleScreen.x, screenY: handleScreen.y, dist };
      }
    }
    return best ? { loopId: best.loopId, screenX: best.screenX, screenY: best.screenY } : null;
  }, []);

  /**
   * Hit-testing for the SE resize grip on ANY node (loop or non-loop).
   * Dragging this grip resizes the node and directly adjusts its outgoing signal gain.
   */
  const hitTestResizeHandle = useCallback((sx: number, sy: number): LoopNode | null => {
    const cam = cameraRef.current;
    const { width, height } = sizeRef.current;
    const list = loopsRef.current;
    const hitRadius = 15;
    let best: { loop: LoopNode; dist: number } | null = null;

    for (let idx = list.length - 1; idx >= 0; idx--) {
      const loop = list[idx];
      const grip = getResizeGripScreenPos(loop, cam, width, height);
      if (grip.sR < 16 || grip.sR > Math.max(width, height) * 4) continue;
      const dist = Math.hypot(sx - grip.x, sy - grip.y);
      if (dist <= hitRadius && (!best || dist < best.dist)) {
        best = { loop, dist };
      }
    }
    return best?.loop ?? null;
  }, []);

  const hitTestLoopBody = useCallback((sx: number, sy: number): LoopNode | null => {
    const cam = cameraRef.current;
    const { width, height } = sizeRef.current;
    const list = loopsRef.current;
    let best: { loop: LoopNode; radius: number } | null = null;

    for (const loop of list) {
      const screenRadius = loop.radius * cam.zoom;
      if (screenRadius < 10 || screenRadius > Math.max(width, height) * 4) continue;
      const center = worldToScreen(loop.x, loop.y, cam, width, height);
      const dist = Math.hypot(sx - center.x, sy - center.y);
      if (dist <= screenRadius + 6) {
        if (!best || loop.radius < best.radius) {
          best = { loop, radius: loop.radius };
        }
      }
    }
    return best?.loop ?? null;
  }, []);

  const getLocalCoords = (clientX: number, clientY: number) => {
    const rect = wrapperRef.current?.getBoundingClientRect();
    if (!rect) return { x: clientX, y: clientY };
    return { x: clientX - rect.left, y: clientY - rect.top };
  };

  useEffect(() => {
    const wrapper = wrapperRef.current;
    if (!wrapper) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      cameraTargetRef.current = null;
      const { x, y } = getLocalCoords(e.clientX, e.clientY);
      const { width, height } = sizeRef.current;
      const normalizedDelta = Math.max(-140, Math.min(140, e.deltaY));
      const factor = Math.pow(1.0022, -normalizedDelta);
      cameraRef.current = zoomAtScreenPoint(cameraRef.current, x, y, factor, width, height);
      syncZoomReadout(cameraRef.current.zoom);
    };
    wrapper.addEventListener('wheel', onWheel, { passive: false });
    return () => wrapper.removeEventListener('wheel', onWheel);
  }, [syncZoomReadout]);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button, [data-canvas-ui="true"]')) return;
    if (contextMenu) setContextMenu(null);

    cameraTargetRef.current = null;
    const { x, y } = getLocalCoords(e.clientX, e.clientY);
    activePointersRef.current.set(e.pointerId, { x, y });

    // Middle-click drag -> pan canvas
    if (e.button === 1 || e.buttons === 4) {
      e.preventDefault();
      panDragRef.current = {
        startX: x,
        startY: y,
        camX: cameraRef.current.x,
        camY: cameraRef.current.y,
        moved: false,
      };
      setCursorStyle('grabbing');
      return;
    }

    if (e.button === 2) return;

    // Dedicated touch gesture arbitration (mouse controls remain 100% unchanged)
    if (e.pointerType === 'touch') {
      const s2tHandleTouch = hitTestSignalToTriggerHandle(x, y);
      const ptHandleTouch = s2tHandleTouch ? null : hitTestPointHandle(x, y);
      const startedOnEmpty = !s2tHandleTouch && !ptHandleTouch;
      const action = onTouchPointerDown(touchGestureRef.current, e.pointerId, x, y, performance.now(), startedOnEmpty);
      if (action.type === 'box-cancel' || touchGestureRef.current.mode === 'two-finger-nav') {
        dragSpawnRef.current = null;
        panDragRef.current = null;
        moveLoopRef.current = null;
        setSelectionBoxState(null);
        return;
      }
      if (s2tHandleTouch) {
        e.preventDefault();
        if (!selectedIdsRef.current.includes(s2tHandleTouch.loopId)) {
          onSelectRef.current([s2tHandleTouch.loopId]);
        }
        dragSpawnRef.current = {
          parentId: s2tHandleTouch.loopId,
          pointIndex: null,
          startScreenX: s2tHandleTouch.screenX,
          startScreenY: s2tHandleTouch.screenY,
          currentScreenX: x,
          currentScreenY: y,
          movedEnough: false,
        };
        return;
      }
      if (ptHandleTouch) {
        e.preventDefault();
        if (!selectedIdsRef.current.includes(ptHandleTouch.loopId)) {
          onSelectRef.current([ptHandleTouch.loopId]);
        }
        dragSpawnRef.current = {
          parentId: ptHandleTouch.loopId,
          pointIndex: ptHandleTouch.pointIndex,
          startScreenX: ptHandleTouch.screenX,
          startScreenY: ptHandleTouch.screenY,
          currentScreenX: x,
          currentScreenY: y,
          movedEnough: false,
        };
        return;
      }
      if (action.type === 'box-start') {
        setSelectionBoxState({ startX: action.x, startY: action.y, currentX: action.x, currentY: action.y });
      }
      return;
    }

    if (activePointersRef.current.size === 2) {
      const pts = [...activePointersRef.current.values()];
      pinchRef.current = {
        dist: Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y)),
        midX: (pts[0].x + pts[1].x) / 2,
        midY: (pts[0].y + pts[1].y) / 2,
      };
      dragSpawnRef.current = null;
      panDragRef.current = null;
      moveLoopRef.current = null;
      setSelectionBoxState(null);
      return;
    }

    // 1. Node SE resize grip -> drag outward/inward to resize & adjust output gain
    const resizeTarget = hitTestResizeHandle(x, y);
    if (resizeTarget) {
      e.preventDefault();
      if (!selectedIdsRef.current.includes(resizeTarget.id)) {
        onSelectRef.current([resizeTarget.id]);
      }
      const { width, height } = sizeRef.current;
      const wp = screenToWorld(x, y, cameraRef.current, width, height);
      const startDist = Math.max(8, Math.hypot(wp.x - resizeTarget.x, wp.y - resizeTarget.y));
      resizeDragRef.current = {
        loopId: resizeTarget.id,
        startRadius: resizeTarget.radius,
        startDist,
      };
      setCursorStyle('nwse-resize');
      return;
    }

    // 1b. Signal-to-Trigger dedicated bottom trigger handle -> drag to spawn or wire
    const s2tHandle = hitTestSignalToTriggerHandle(x, y);
    if (s2tHandle) {
      e.preventDefault();
      if (!selectedIdsRef.current.includes(s2tHandle.loopId)) {
        onSelectRef.current([s2tHandle.loopId]);
      }
      dragSpawnRef.current = {
        parentId: s2tHandle.loopId,
        pointIndex: null,
        startScreenX: s2tHandle.screenX,
        startScreenY: s2tHandle.screenY,
        currentScreenX: x,
        currentScreenY: y,
        movedEnough: false,
      };
      setCursorStyle('crosshair');
      return;
    }

    // 2. Snapped rim subdivision point (loop nodes only) -> drag to branch, click to toggle
    const handle = hitTestPointHandle(x, y);
    if (handle) {
      e.preventDefault();
      if (!selectedIdsRef.current.includes(handle.loopId)) {
        onSelectRef.current([handle.loopId]);
      }
      dragSpawnRef.current = {
        parentId: handle.loopId,
        pointIndex: handle.pointIndex,
        startScreenX: handle.screenX,
        startScreenY: handle.screenY,
        currentScreenX: x,
        currentScreenY: y,
        movedEnough: false,
      };
      setCursorStyle('crosshair');
      return;
    }

    // 2. Loop body -> select & group-drag (every node is freely movable)
    const loop = hitTestLoopBody(x, y);
    if (loop) {
      e.preventDefault();
      const alreadySelected = selectedIdsRef.current.includes(loop.id);
      if (e.shiftKey) {
        if (alreadySelected) {
          onSelectRef.current(selectedIdsRef.current.filter((id) => id !== loop.id));
        } else {
          onSelectRef.current([...selectedIdsRef.current, loop.id]);
        }
      } else if (!alreadySelected) {
        onSelectRef.current([loop.id]);
      }

      const { width, height } = sizeRef.current;
      const wp = screenToWorld(x, y, cameraRef.current, width, height);
      moveLoopRef.current = {
        startX: x,
        startY: y,
        initialWorldX: wp.x,
        initialWorldY: wp.y,
        moved: false,
        loopId: loop.id,
      };
      setCursorStyle('move');
      return;
    }

    // 3. Left-click empty canvas -> marquee multi-select box
    if (e.button === 0) {
      if (!e.shiftKey) {
        onSelectRef.current([]);
      }
      setSelectionBoxState({ startX: x, startY: y, currentX: x, currentY: y });
      setCursorStyle('crosshair');
    }
  };

  const handleContextMenu = (e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    const { x, y } = getLocalCoords(e.clientX, e.clientY);
    const { width, height } = sizeRef.current;
    const worldCoord = screenToWorld(x, y, cameraRef.current, width, height);
    const clickedLoop = hitTestLoopBody(x, y);

    if (clickedLoop) {
      if (!selectedIdsRef.current.includes(clickedLoop.id)) {
        onSelectRef.current([clickedLoop.id]);
      }
      setContextMenu({
        type: 'node',
        x,
        y,
        worldX: worldCoord.x,
        worldY: worldCoord.y,
        loopId: clickedLoop.id,
      });
    } else {
      setContextMenu({
        type: 'canvas',
        x,
        y,
        worldX: worldCoord.x,
        worldY: worldCoord.y,
      });
    }
  };

  useEffect(() => {
    const onWindowPointerMove = (e: PointerEvent) => {
      const { x, y } = getLocalCoords(e.clientX, e.clientY);
      if (activePointersRef.current.has(e.pointerId)) {
        activePointersRef.current.set(e.pointerId, { x, y });
      }

      if (e.pointerType === 'touch' && touchGestureRef.current.pointers.has(e.pointerId)) {
        const action = onTouchPointerMove(touchGestureRef.current, e.pointerId, x, y);
        if (action.type === 'pan-zoom') {
          const { width, height } = sizeRef.current;
          if (Math.abs(action.dx) > 0.01 || Math.abs(action.dy) > 0.01) {
            cameraRef.current = {
              ...cameraRef.current,
              x: cameraRef.current.x - action.dx / cameraRef.current.zoom,
              y: cameraRef.current.y - action.dy / cameraRef.current.zoom,
            };
          }
          if (Math.abs(action.scaleFactor - 1) > 0.001) {
            cameraRef.current = zoomAtScreenPoint(
              cameraRef.current,
              action.midX,
              action.midY,
              action.scaleFactor,
              width,
              height,
            );
            syncZoomReadout(cameraRef.current.zoom);
          }
          return;
        }
        if (action.type === 'box-update') {
          setSelectionBoxState({
            startX: action.startX,
            startY: action.startY,
            currentX: action.currentX,
            currentY: action.currentY,
          });
          return;
        }
      }

      if (activePointersRef.current.size === 2 && pinchRef.current) {
        const pts = [...activePointersRef.current.values()];
        const dist = Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
        const midX = (pts[0].x + pts[1].x) / 2;
        const midY = (pts[0].y + pts[1].y) / 2;
        const factor = dist / pinchRef.current.dist;
        const { width, height } = sizeRef.current;
        cameraRef.current = zoomAtScreenPoint(cameraRef.current, midX, midY, factor, width, height);
        pinchRef.current = { dist, midX, midY };
        syncZoomReadout(cameraRef.current.zoom);
        return;
      }

      if (resizeDragRef.current) {
        const rd = resizeDragRef.current;
        const target = loopsRef.current.find((l) => l.id === rd.loopId);
        if (target) {
          const { width, height } = sizeRef.current;
          const wp = screenToWorld(x, y, cameraRef.current, width, height);
          const dist = Math.hypot(wp.x - target.x, wp.y - target.y);
          const nextRadius = rd.startRadius + (dist - rd.startDist);
          const bounds = getNodeRadiusBounds(target);
          const clamped = Math.max(bounds.min, Math.min(bounds.max, nextRadius));
          const gainPct = Math.round(radiusToGain(clamped, bounds) * 100);
          onResizeNodeRef.current(rd.loopId, clamped);
          const info = `${target.name} · Gain ${gainPct}%`;
          if (lastCanvasHoverTextRef.current !== info) {
            lastCanvasHoverTextRef.current = info;
            setLabel(info);
          }
        }
        setCursorStyle('nwse-resize');
        return;
      }

      if (dragSpawnRef.current) {
        const ds = dragSpawnRef.current;
        ds.currentScreenX = x;
        ds.currentScreenY = y;
        if (Math.hypot(x - ds.startScreenX, y - ds.startScreenY) >= 10) ds.movedEnough = true;
        const targetHit = ds.movedEnough ? hitTestLoopBody(x, y) : null;
        ds.hoverTargetLoopId = targetHit && targetHit.id !== ds.parentId ? targetHit.id : null;
        setCursorStyle('crosshair');
        return;
      }

      if (moveLoopRef.current) {
        const ml = moveLoopRef.current;
        if (Math.hypot(x - ml.startX, y - ml.startY) > 4) ml.moved = true;
        if (ml.moved) {
          const { width, height } = sizeRef.current;
          const wp = screenToWorld(x, y, cameraRef.current, width, height);
          const dx = wp.x - ml.initialWorldX;
          const dy = wp.y - ml.initialWorldY;
          ml.initialWorldX = wp.x;
          ml.initialWorldY = wp.y;
          onMoveSelectedLoopsRef.current(selectedIdsRef.current, dx, dy);
        }
        return;
      }

      if (panDragRef.current) {
        const pd = panDragRef.current;
        const dx = x - pd.startX;
        const dy = y - pd.startY;
        if (Math.hypot(dx, dy) > 2) pd.moved = true;
        cameraRef.current = {
          ...cameraRef.current,
          x: pd.camX - dx / cameraRef.current.zoom,
          y: pd.camY - dy / cameraRef.current.zoom,
        };
        return;
      }

      if (selectionBoxState) {
        setSelectionBoxState((prev) => (prev ? { ...prev, currentX: x, currentY: y } : null));
        return;
      }

      const wrapper = wrapperRef.current;
      if (!wrapper) return;
      const rect = wrapper.getBoundingClientRect();
      if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) {
        hoverHandleRef.current = null;
        hoverResizeNodeIdRef.current = null;
        hoverLoopIdRef.current = null;
        if (lastCanvasHoverTextRef.current !== null) {
          lastCanvasHoverTextRef.current = null;
          setLabel(null);
        }
        return;
      }

      const resizeHit = hitTestResizeHandle(x, y);
      if (resizeHit) {
        hoverResizeNodeIdRef.current = resizeHit.id;
        hoverHandleRef.current = null;
        hoverLoopIdRef.current = resizeHit.id;
        setCursorStyle('nwse-resize');
        const gainPct = Math.round(resizeHit.volume * 100);
        const info = `${resizeHit.name} · Drag to resize (gain ${gainPct}%)`;
        if (lastCanvasHoverTextRef.current !== info) {
          lastCanvasHoverTextRef.current = info;
          setLabel(info);
        }
        return;
      }
      hoverResizeNodeIdRef.current = null;

      const handle = hitTestPointHandle(x, y);
      if (handle) {
        hoverHandleRef.current = { loopId: handle.loopId, pointIndex: handle.pointIndex };
        hoverLoopIdRef.current = handle.loopId;
        setCursorStyle('crosshair');
        const loop = loopsRef.current.find((l) => l.id === handle.loopId);
        if (loop) {
          const info = `${loop.name} · div ${handle.pointIndex + 1}/${loop.numPoints}`;
          if (lastCanvasHoverTextRef.current !== info) {
            lastCanvasHoverTextRef.current = info;
            setLabel(info);
          }
        }
        return;
      }
      hoverHandleRef.current = null;

      const loop = hitTestLoopBody(x, y);
      if (loop) {
        hoverLoopIdRef.current = loop.id;
        setCursorStyle('move');
        const info = `${loop.name} · ${getNodeKindLabel(loop.kind, loop.mode, loop)} · ${Math.round(loop.volume * 100)}%`;
        if (lastCanvasHoverTextRef.current !== info) {
          lastCanvasHoverTextRef.current = info;
          setLabel(info);
        }
      } else {
        hoverLoopIdRef.current = null;
        setCursorStyle('grab');
        if (lastCanvasHoverTextRef.current !== null) {
          lastCanvasHoverTextRef.current = null;
          setLabel(null);
        }
      }
    };

    const onWindowPointerUp = (e: PointerEvent) => {
      activePointersRef.current.delete(e.pointerId);
      if (activePointersRef.current.size < 2) pinchRef.current = null;

      if (e.pointerType === 'touch' && touchGestureRef.current.pointers.has(e.pointerId)) {
        const end = onTouchPointerUpOrCancel(touchGestureRef.current, e.pointerId, performance.now(), false);
        if (end.type === 'two-finger-tap') {
          const { width, height } = sizeRef.current;
          const worldPt = screenToWorld(end.clientX, end.clientY, cameraRef.current, width, height);
          const hit = hitTestLoopBody(end.clientX, end.clientY);
          setContextMenu(
            hit
              ? { type: 'node', x: end.clientX, y: end.clientY, worldX: worldPt.x, worldY: worldPt.y, loopId: hit.id }
              : { type: 'canvas', x: end.clientX, y: end.clientY, worldX: worldPt.x, worldY: worldPt.y },
          );
          setSelectionBoxState(null);
          return;
        }
      }

      if (resizeDragRef.current) {
        resizeDragRef.current = null;
        setCursorStyle('grab');
        return;
      }

      if (dragSpawnRef.current) {
        const ds = dragSpawnRef.current;
        const { x, y } = getLocalCoords(e.clientX, e.clientY);
        dragSpawnRef.current = null;
        if (ds.movedEnough) {
          const targetHit = hitTestLoopBody(x, y);
          if (targetHit && targetHit.id !== ds.parentId) {
            onAddTriggerConnectionRef.current?.(ds.parentId, ds.pointIndex, targetHit.id);
          } else {
            const { width, height } = sizeRef.current;
            const worldDrop = screenToWorld(x, y, cameraRef.current, width, height);
            onSpawnRef.current(ds.parentId, ds.pointIndex, worldDrop.x, worldDrop.y, 'continuous', 'empty');
          }
        } else if (ds.pointIndex !== null) {
          onTogglePointRef.current(ds.parentId, ds.pointIndex);
        }
        setCursorStyle('grab');
        return;
      }

      if (selectionBoxState) {
        const sb = selectionBoxState;
        setSelectionBoxState(null);
        const minX = Math.min(sb.startX, sb.currentX);
        const maxX = Math.max(sb.startX, sb.currentX);
        const minY = Math.min(sb.startY, sb.currentY);
        const maxY = Math.max(sb.startY, sb.currentY);

        if (maxX - minX > 6 && maxY - minY > 6) {
          const cam = cameraRef.current;
          const { width, height } = sizeRef.current;
          const intersecting: string[] = [];
          for (const loop of loopsRef.current) {
            const sc = worldToScreen(loop.x, loop.y, cam, width, height);
            const sr = loop.radius * cam.zoom;
            if (sc.x >= minX - sr && sc.x <= maxX + sr && sc.y >= minY - sr && sc.y <= maxY + sr) {
              intersecting.push(loop.id);
            }
          }
          if (intersecting.length > 0) {
            onSelectRef.current(intersecting);
          }
        } else {
          // Single click on empty canvas
          if (!e.shiftKey) {
            onSelectRef.current([]);
            onEmptyCanvasClickRef.current?.();
          }
        }
        setCursorStyle('grab');
        return;
      }

      if (moveLoopRef.current) {
        const ml = moveLoopRef.current;
        moveLoopRef.current = null;
        setCursorStyle('grab');
        if (!ml.moved && ml.loopId) {
          onNodeClickRef.current?.(ml.loopId);
        }
        return;
      }

      if (panDragRef.current) {
        panDragRef.current = null;
        setCursorStyle('grab');
      }
    };

    window.addEventListener('pointermove', onWindowPointerMove);
    window.addEventListener('pointerup', onWindowPointerUp);
    window.addEventListener('pointercancel', onWindowPointerUp);
    return () => {
      window.removeEventListener('pointermove', onWindowPointerMove);
      window.removeEventListener('pointerup', onWindowPointerUp);
      window.removeEventListener('pointercancel', onWindowPointerUp);
    };
  }, [hitTestLoopBody, hitTestPointHandle, hitTestResizeHandle, selectionBoxState, syncZoomReadout]);

  const handleDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button, [data-canvas-ui="true"]')) return;
    const { x, y } = getLocalCoords(e.clientX, e.clientY);
    const loop = hitTestLoopBody(x, y);
    if (!loop) return;
    onSelectRef.current([loop.id]);
    const { width, height } = sizeRef.current;
    cameraTargetRef.current = cameraToFocusLoop(loop, width, height);
  };

  // Main 60fps Canvas Render & Transport Step Loop
  useEffect(() => {
    let rafId = 0;
    let lastTime = performance.now();

    const renderFrame = (now: number) => {
      const dt = Math.min(0.08, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      const stepResult = transportEngine.step(dt);
      if (onTransportRef.current && now - lastBeatEmitRef.current > 80) {
        lastBeatEmitRef.current = now;
        onTransportRef.current(stepResult.beatPosition, stepResult.elapsedSeconds);
      }

      if (cameraTargetRef.current) {
        const cur = cameraRef.current;
        const tgt = cameraTargetRef.current;
        const k = 1 - Math.exp(-dt * 9.5);
        const logCur = Math.log(cur.zoom);
        const logTgt = Math.log(tgt.zoom);
        const nextZoom = Math.exp(logCur + (logTgt - logCur) * k);
        const nextX = cur.x + (tgt.x - cur.x) * k;
        const nextY = cur.y + (tgt.y - cur.y) * k;
        cameraRef.current = { x: nextX, y: nextY, zoom: nextZoom };
        syncZoomReadout(nextZoom);

        const doneZoom = Math.abs(logTgt - logCur) < 0.003;
        const donePos = Math.hypot(tgt.x - nextX, tgt.y - nextY) * nextZoom < 0.5;
        if (doneZoom && donePos) {
          cameraRef.current = { ...tgt };
          cameraTargetRef.current = null;
          syncZoomReadout(tgt.zoom);
        }
      }

      const canvas = canvasRef.current;
      const ctx = canvas?.getContext('2d');
      const { width, height } = sizeRef.current;
      const cam = cameraRef.current;
      const list = loopsRef.current;
      const selIds = selectedIdsRef.current;

      let bestFocusLoop: LoopNode | undefined = list[0];
      let bestFocusScore = Infinity;

      if (canvas && ctx) {
        const dpr = canvas.width / Math.max(1, width);
        ctx.save();
        ctx.scale(dpr, dpr);
        ctx.clearRect(0, 0, width, height);

        // Adaptive infinite fractal grid
        const targetScreenStep = 56;
        const rawWorldStep = targetScreenStep / cam.zoom;
        const pow2 = Math.pow(2, Math.floor(Math.log2(rawWorldStep)));
        const majorWorld = pow2 * 2;
        const minorWorld = pow2;
        const frac = (rawWorldStep - minorWorld) / (majorWorld - minorWorld);

        const worldLeft = cam.x - width / 2 / cam.zoom;
        const worldRight = cam.x + width / 2 / cam.zoom;
        const worldTop = cam.y - height / 2 / cam.zoom;
        const worldBottom = cam.y + height / 2 / cam.zoom;

        const drawGrid = (step: number, alpha: number) => {
          if (alpha <= 0.01) return;
          const startX = Math.floor(worldLeft / step) * step;
          const startY = Math.floor(worldTop / step) * step;
          let count = 0;
          ctx.strokeStyle = `rgba(176, 198, 160, ${alpha.toFixed(4)})`;
          ctx.lineWidth = 1;
          ctx.beginPath();
          for (let gx = startX; gx <= worldRight + step && count < 120; gx += step, count++) {
            const sx = (gx - cam.x) * cam.zoom + width / 2;
            ctx.moveTo(sx, 0);
            ctx.lineTo(sx, height);
          }
          count = 0;
          for (let gy = startY; gy <= worldBottom + step && count < 120; gy += step, count++) {
            const sy = (gy - cam.y) * cam.zoom + height / 2;
            ctx.moveTo(0, sy);
            ctx.lineTo(width, sy);
          }
          ctx.stroke();
        };

        drawGrid(majorWorld, 0.055);
        drawGrid(minorWorld, (1 - frac) * 0.038);

        const loopMap = new Map<string, LoopNode>();
        for (const l of list) loopMap.set(l.id, l);

        // Always compute live proximity beams from current node positions & radii (60fps responsive)
        const activeBeams = computeProximityBeams(list);

        // Subtle dashed proximity range halo around a selected, dragged, or resized node that participates in beams
        const nowSec = now / 1000;
        const focusHaloIds = new Set<string>();
        if (moveLoopRef.current?.moved) {
          for (const id of selIds) focusHaloIds.add(id);
        }
        if (resizeDragRef.current) {
          focusHaloIds.add(resizeDragRef.current.loopId);
        }
        if (hoverResizeNodeIdRef.current) {
          focusHaloIds.add(hoverResizeNodeIdRef.current);
        }
        for (const id of selIds) focusHaloIds.add(id);

        for (const id of focusHaloIds) {
          const focusNode = loopMap.get(id);
          if (!focusNode) continue;
          const outSig = getNodeOutputSignal(focusNode);
          const inSig = getNodeInputSignal(focusNode);
          if (!outSig && !inSig) continue;
          const center = worldToScreen(focusNode.x, focusNode.y, cam, width, height);
          const haloR = (focusNode.radius + PROXIMITY_MAX_EDGE_DIST) * cam.zoom;
          if (haloR > Math.max(width, height) * 3.5) continue;
          const haloColor = getBeamColor(outSig ?? inSig!);
          ctx.save();
          ctx.beginPath();
          ctx.arc(center.x, center.y, haloR, 0, TWO_PI);
          ctx.strokeStyle = haloColor;
          ctx.globalAlpha = moveLoopRef.current?.moved ? 0.22 : 0.1;
          ctx.lineWidth = 1.1;
          ctx.setLineDash([6, 8]);
          ctx.stroke();

          // Inner comfort zone ring where proximity reaches 100% without touching/sticking
          if (moveLoopRef.current?.moved || resizeDragRef.current) {
            const fullR = (focusNode.radius + PROXIMITY_FULL_EDGE_DIST) * cam.zoom;
            if (fullR < Math.max(width, height) * 2.8) {
              ctx.beginPath();
              ctx.arc(center.x, center.y, fullR, 0, TWO_PI);
              ctx.strokeStyle = haloColor;
              ctx.globalAlpha = 0.24;
              ctx.lineWidth = 1;
              ctx.setLineDash([2, 5]);
              ctx.stroke();
            }
          }
          ctx.restore();
        }

        const pointChildrenCount = new Map<string, string[]>();
        for (const l of list) {
          if (l.parentId !== null && l.parentPointIndex !== null) {
            const key = `${l.parentId}:${l.parentPointIndex}`;
            const arr = pointChildrenCount.get(key) ?? [];
            arr.push(getNodeVisualColor(l.mode, l.kind, l.fx?.signalType));
            pointChildrenCount.set(key, arr);
          }
        }

        // Universal trigger wires (parent-child legacy + arbitrary triggerConnections + Signal-to-Trigger)
        const allTriggerWires = mergeTriggerConnections(list, triggerConnectionsRef.current);
        for (const wire of allTriggerWires) {
          const parent = loopMap.get(wire.fromLoopId);
          const loop = loopMap.get(wire.toLoopId);
          if (!parent || !loop) continue;

          const pRadius = parent.radius * cam.zoom;
          const cRadius = loop.radius * cam.zoom;
          if (pRadius < 4 && cRadius < 4) continue;

          const isS2T = wire.fromPointIndex === null || isTriggerEmitterNonLoop(parent.kind);
          const wp = isS2T
            ? { x: parent.x, y: parent.y + parent.radius }
            : getPointWorldPosition(parent, wire.fromPointIndex!);
          const pScreen = worldToScreen(wp.x, wp.y, cam, width, height);
          const cScreen = worldToScreen(loop.x, loop.y, cam, width, height);

          const minX = Math.min(pScreen.x, cScreen.x);
          const maxX = Math.max(pScreen.x, cScreen.x);
          const minY = Math.min(pScreen.y, cScreen.y);
          const maxY = Math.max(pScreen.y, cScreen.y);
          if (maxX < -100 || minX > width + 100 || maxY < -100 || minY > height + 100) continue;

          const angle = isS2T ? Math.PI / 2 : getPointAngle(wire.fromPointIndex!, parent.numPoints);
          const [c1x, c1y, c2x, c2y] = getBezierControlPoints(pScreen.x, pScreen.y, cScreen.x, cScreen.y, angle);

          const parentRt = transportEngine.getRuntime(parent.id);
          const isAwaited = !isS2T && parentRt.isWaiting && parentRt.waitingForChildIds.includes(loop.id);
          const isHighlighted = isAwaited || selIds.includes(loop.id) || selIds.includes(parent.id);
          const rt = transportEngine.getRuntime(loop.id);

          const tetherColor = isS2T ? getNodeVisualColor(parent.mode, parent.kind) : getNodeVisualColor(parent.mode, parent.kind);
          ctx.save();
          ctx.beginPath();
          ctx.moveTo(pScreen.x, pScreen.y);
          ctx.bezierCurveTo(c1x, c1y, c2x, c2y, cScreen.x, cScreen.y);
          ctx.strokeStyle = isAwaited ? WAITING_COLOR : tetherColor;
          ctx.globalAlpha = Math.min(0.95, (isAwaited ? 0.88 : isHighlighted ? 0.62 : 0.36) + rt.ringPulse * 0.4);
          ctx.lineWidth = isAwaited ? 2.4 : isS2T ? 2.0 : isHighlighted ? 1.8 : 1.3;
          if (isS2T) {
            ctx.setLineDash([7, 4]);
          } else if (parent.mode === 'waiting') {
            ctx.setLineDash([6, 4]);
          }
          ctx.stroke();
          ctx.restore();
        }

        // Volumetric Spatial Proximity Beams (NO wires — signal beams scaled by distance & source size)
        const pendingBeamLabels: Array<{ mx: number; my: number; text: string; beamColor: string; bright: boolean }> = [];
        for (const beam of activeBeams) {
          const src = loopMap.get(beam.fromId);
          const dst = loopMap.get(beam.toId);
          if (!src || !dst) continue;

          const dxW = dst.x - src.x;
          const dyW = dst.y - src.y;
          const distCenters = Math.hypot(dxW, dyW);
          if (distCenters < 1) continue;
          const ux = dxW / distCenters;
          const uy = dyW / distCenters;
          const nx = -uy;
          const ny = ux;

          const pSrcCenter = worldToScreen(src.x, src.y, cam, width, height);
          const pDstCenter = worldToScreen(dst.x, dst.y, cam, width, height);
          const srcR = src.radius * cam.zoom;
          const dstR = dst.radius * cam.zoom;

          const pStart = { x: pSrcCenter.x + ux * (srcR * 0.92), y: pSrcCenter.y + uy * (srcR * 0.92) };
          const pEnd = { x: pDstCenter.x - ux * (dstR * 0.92), y: pDstCenter.y - uy * (dstR * 0.92) };
          const spanPx = Math.hypot(pEnd.x - pStart.x, pEnd.y - pStart.y);
          if (spanPx < 2) continue;

          const srcRt = transportEngine.getRuntime(src.id);
          const dstRt = transportEngine.getRuntime(dst.id);
          const isArmedHw =
            (src.kind === 'audioInput' || src.kind === 'midiInput') && Boolean(src.hardwareInput?.liveEnabled);
          const isLive = srcRt.isOutputActive || srcRt.outgoingPulse > 0.08 || (isArmedHw && (srcRt.meterLevel ?? 0) > 0.02) || (srcRt.meterLevel ?? 0) > 0.05;
          const beamColor = getBeamColor(beam.dataType);
          const isEndpointFocused =
            selIds.includes(src.id) ||
            selIds.includes(dst.id) ||
            hoverLoopIdRef.current === src.id ||
            hoverLoopIdRef.current === dst.id ||
            resizeDragRef.current?.loopId === src.id ||
            resizeDragRef.current?.loopId === dst.id;

          const gainWeight = Math.max(0.18, src.volume);
          const intensity = Math.max(0.08, beam.proximity);
          const srcHalfW = Math.max(3.5, Math.min(34, (7 + intensity * 24) * (0.4 + gainWeight * 0.72) * cam.zoom));
          const dstHalfW = Math.max(2.2, srcHalfW * (0.58 + (dst.kind === 'fx' || dst.kind === 'masterOut' ? 0.24 : 0)));

          ctx.save();
          // Outer volumetric beam trapezoid (calmer & static when no active signal flows)
          const grad = ctx.createLinearGradient(pStart.x, pStart.y, pEnd.x, pEnd.y);
          const baseAlpha = isLive
            ? (0.14 + intensity * 0.3) * (0.45 + gainWeight * 0.65) + 0.16 + (isEndpointFocused ? 0.06 : 0)
            : (0.055 + intensity * 0.14) * (0.45 + gainWeight * 0.55) + (isEndpointFocused ? 0.05 : 0);
          grad.addColorStop(0, hexToRgba(beamColor, Math.min(0.68, baseAlpha * 1.15)));
          grad.addColorStop(0.55, hexToRgba(beamColor, Math.min(0.52, baseAlpha * 0.76)));
          grad.addColorStop(1, hexToRgba(beamColor, Math.min(0.62, baseAlpha * 0.94)));

          ctx.beginPath();
          ctx.moveTo(pStart.x + nx * srcHalfW, pStart.y + ny * srcHalfW);
          ctx.lineTo(pEnd.x + nx * dstHalfW, pEnd.y + ny * dstHalfW);
          ctx.lineTo(pEnd.x - nx * dstHalfW, pEnd.y - ny * dstHalfW);
          ctx.lineTo(pStart.x - nx * srcHalfW, pStart.y - ny * srcHalfW);
          ctx.closePath();
          ctx.fillStyle = grad;
          ctx.fill();

          // Soft side edge rays (so it clearly reads as a directional beam cone, not a wire)
          const edgeAlpha = isLive
            ? Math.min(0.66, 0.2 + intensity * 0.36 + 0.14)
            : Math.min(0.32, 0.08 + intensity * 0.18 + (isEndpointFocused ? 0.06 : 0));
          ctx.strokeStyle = hexToRgba(beamColor, edgeAlpha);
          ctx.lineWidth = Math.max(0.8, 1.1 * cam.zoom);
          ctx.beginPath();
          ctx.moveTo(pStart.x + nx * srcHalfW, pStart.y + ny * srcHalfW);
          ctx.lineTo(pEnd.x + nx * dstHalfW, pEnd.y + ny * dstHalfW);
          ctx.moveTo(pStart.x - nx * srcHalfW, pStart.y - ny * srcHalfW);
          ctx.lineTo(pEnd.x - nx * dstHalfW, pEnd.y - ny * dstHalfW);
          ctx.stroke();

          // Luminous inner energy shaft
          const coreHalfW = srcHalfW * 0.28;
          const coreGrad = ctx.createLinearGradient(pStart.x, pStart.y, pEnd.x, pEnd.y);
          const coreAlpha = isLive
            ? Math.min(0.92, (0.24 + beam.effectiveGain * 0.56) + 0.22)
            : Math.min(0.28, 0.07 + beam.effectiveGain * 0.16);
          coreGrad.addColorStop(0, hexToRgba('#ffffff', coreAlpha * 0.58));
          coreGrad.addColorStop(0.5, hexToRgba(beamColor, coreAlpha));
          coreGrad.addColorStop(1, hexToRgba(beamColor, coreAlpha * 0.7));
          ctx.beginPath();
          ctx.moveTo(pStart.x + nx * coreHalfW, pStart.y + ny * coreHalfW);
          ctx.lineTo(pEnd.x + nx * (coreHalfW * 0.7), pEnd.y + ny * (coreHalfW * 0.7));
          ctx.lineTo(pEnd.x - nx * (coreHalfW * 0.7), pEnd.y - ny * (coreHalfW * 0.7));
          ctx.lineTo(pStart.x - nx * coreHalfW, pStart.y - ny * coreHalfW);
          ctx.closePath();
          ctx.fillStyle = coreGrad;
          ctx.fill();

          // Flowing wave crests ONLY animate when an active signal is passing through the beam
          if (isLive) {
            const crestCount = 4;
            const crestSpeed = 0.95;
            for (let ci = 0; ci < crestCount; ci++) {
              const t = (nowSec * crestSpeed + ci / crestCount) % 1;
              const cx = pStart.x + (pEnd.x - pStart.x) * t;
              const cy = pStart.y + (pEnd.y - pStart.y) * t;
              const halfWAtT = (srcHalfW + (dstHalfW - srcHalfW) * t) * 0.88;
              const envelope = Math.sin(t * Math.PI);
              const crestAlpha = envelope * 0.85 * (0.45 + intensity * 0.55);
              ctx.beginPath();
              ctx.moveTo(cx + nx * halfWAtT, cy + ny * halfWAtT);
              ctx.lineTo(cx - nx * halfWAtT, cy - ny * halfWAtT);
              ctx.strokeStyle = hexToRgba('#f4fff6', crestAlpha);
              ctx.lineWidth = Math.max(1.5, 2.8 * cam.zoom);
              ctx.lineCap = 'round';
              ctx.stroke();
            }
          }

          // Queue floating intensity readout to render cleanly ABOVE node edges
          if (isEndpointFocused && spanPx >= 18) {
            const isDiagonal = Math.abs(uy) > 0.25;
            const isShort = spanPx < 110;
            const normSign = ny <= 0 ? 1 : -1;
            const labelOffset = isDiagonal || isShort ? Math.max(22, srcHalfW + 14) : 0;
            const mx = (pStart.x + pEnd.x) / 2 + (labelOffset > 0 ? nx * normSign * labelOffset : 0);
            const my = (pStart.y + pEnd.y) / 2 + (labelOffset > 0 ? ny * normSign * labelOffset : 0);
            const pct = Math.round(beam.effectiveGain * 100);
            const proxPct = Math.round(beam.proximity * 100);
            pendingBeamLabels.push({
              mx,
              my,
              text: `${pct}% · ${proxPct}% prox`,
              beamColor,
              bright: Boolean(dstRt.meterLevel && dstRt.meterLevel > 0.08),
            });
          }

          ctx.restore();
        }

        // Pulses
        for (const pulse of transportEngine.pulses) {
          const parent = loopMap.get(pulse.fromLoopId);
          const child = loopMap.get(pulse.toLoopId);
          if (!parent || !child) continue;
          const isS2T = pulse.fromPointIndex < 0 || isTriggerEmitterNonLoop(parent.kind);
          const wp = isS2T
            ? { x: parent.x, y: parent.y + parent.radius }
            : getPointWorldPosition(parent, pulse.fromPointIndex);
          const pScreen = worldToScreen(wp.x, wp.y, cam, width, height);
          const cScreen = worldToScreen(child.x, child.y, cam, width, height);
          const angle = isS2T ? Math.PI / 2 : getPointAngle(pulse.fromPointIndex, parent.numPoints);
          const [c1x, c1y, c2x, c2y] = getBezierControlPoints(pScreen.x, pScreen.y, cScreen.x, cScreen.y, angle);
          const pt = sampleCubicBezier(pulse.progress, pScreen.x, pScreen.y, c1x, c1y, c2x, c2y, cScreen.x, cScreen.y);
          const pulseColor = getNodeVisualColor(parent.mode, parent.kind);

          ctx.save();
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, 9, 0, TWO_PI);
          ctx.fillStyle = pulseColor;
          ctx.globalAlpha = 0.28;
          ctx.fill();
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, 4.5, 0, TWO_PI);
          ctx.globalAlpha = 1;
          ctx.fill();
          ctx.restore();
        }

        // Nodes (both loop nodes and non-loop nodes)
        for (const loop of list) {
          const center = worldToScreen(loop.x, loop.y, cam, width, height);
          const sR = loop.radius * cam.zoom;
          const nonLoop = isNonLoopKind(loop.kind);
          const isRoot = loop.parentId === null;
          const isWaitingMode = !nonLoop && loop.mode === 'waiting';
          const nodeColor = getNodeVisualColor(loop.mode, loop.kind, loop.fx?.signalType);
          const isSelected = selIds.includes(loop.id);
          const isHovered = hoverLoopIdRef.current === loop.id;
          const isResizingThis = resizeDragRef.current?.loopId === loop.id;
          const rt = transportEngine.getRuntime(loop.id);

          if (!nonLoop && sR >= 36 && sR <= Math.max(width, height) * 0.45) {
            const distFromCenter = Math.hypot(center.x - width / 2, center.y - height / 2);
            const score = distFromCenter + Math.abs(sR - 140) * 1.2;
            if (score < bestFocusScore) {
              bestFocusScore = score;
              bestFocusLoop = loop;
            }
          }

          if (
            center.x + sR < -160 ||
            center.x - sR > width + 160 ||
            center.y + sR < -160 ||
            center.y - sR > height + 160
          ) {
            const btn = buttonRefs.current.get(loop.id);
            if (btn) btn.style.display = 'none';
            const lbl = labelRefs.current.get(loop.id);
            if (lbl) lbl.style.display = 'none';
            continue;
          }

          if (sR < 6) {
            ctx.beginPath();
            ctx.arc(center.x, center.y, Math.max(2, sR), 0, TWO_PI);
            ctx.fillStyle = nodeColor;
            ctx.globalAlpha = 0.78 + rt.ringPulse * 0.22;
            ctx.fill();
            ctx.globalAlpha = 1;
            const btn = buttonRefs.current.get(loop.id);
            if (btn) btn.style.display = 'none';
            const lbl = labelRefs.current.get(loop.id);
            if (lbl) lbl.style.display = 'none';
            continue;
          }

          // --- NON-LOOP NODE RENDERING (Master Out, Audio In, MIDI In, FX, Signal to Trigger, Button) ---
          if (nonLoop) {
            ctx.save();
            const isEnabled = loop.enabled !== false;
            const isTriggerHoverTarget = dragSpawnRef.current?.hoverTargetLoopId === loop.id;
            const meter = isEnabled ? Math.max(0, Math.min(1, rt.meterLevel ?? 0)) : 0;
            if (!isEnabled) {
              ctx.globalAlpha = 0.45;
            }

            // Resize bounds hint while actively resizing
            if (isResizingThis) {
              const bounds = getNodeRadiusBounds(loop);
              ctx.save();
              ctx.setLineDash([4, 4]);
              ctx.strokeStyle = hexToRgba(nodeColor, 0.28);
              ctx.lineWidth = 1;
              ctx.beginPath();
              ctx.arc(center.x, center.y, bounds.min * cam.zoom, 0, TWO_PI);
              ctx.stroke();
              ctx.beginPath();
              ctx.arc(center.x, center.y, bounds.max * cam.zoom, 0, TWO_PI);
              ctx.stroke();
              ctx.restore();
            }

            // Outer ambient glow on selection, live signal, or meter activity
            const isArmed =
              (loop.kind === 'audioInput' || loop.kind === 'midiInput') && Boolean(loop.hardwareInput?.liveEnabled);
            if (isSelected || isArmed || meter > 0.05 || rt.isOutputActive) {
              ctx.save();
              if (loop.kind === 'masterOut') {
                tracePolygon(ctx, center.x, center.y, sR + 5 + meter * 7, 8, Math.PI / 8);
              } else if (loop.kind === 'fx') {
                tracePolygon(ctx, center.x, center.y, sR + 5 + meter * 7, 6, -Math.PI / 6);
              } else {
                traceChamferedSquare(ctx, center.x, center.y, sR + 4 + (isArmed ? 4 : 0) + meter * 5, sR * 0.28);
              }
              ctx.strokeStyle = nodeColor;
              ctx.globalAlpha = Math.min(0.85, (isSelected ? 0.36 : 0) + (isArmed ? 0.38 : 0) + meter * 0.45);
              ctx.lineWidth = isSelected ? 2 : 1.6;
              ctx.stroke();
              ctx.restore();
            }

            // Magnetic polarity glows: blue left (input), red right (output)
            drawMagneticPolarityGlows(
              ctx,
              center.x,
              center.y,
              sR,
              rt.isReceivingInput ? Math.max(0.7, rt.incomingPulse) : rt.incomingPulse,
              rt.isOutputActive || meter > 0.04 ? Math.max(0.6, rt.outgoingPulse) : rt.outgoingPulse,
            );

            // Distinct body silhouette + fill
            if (loop.kind === 'masterOut') {
              tracePolygon(ctx, center.x, center.y, sR, 8, Math.PI / 8);
              ctx.fillStyle = 'rgba(38, 25, 16, 0.78)';
              ctx.fill();
              ctx.strokeStyle = nodeColor;
              ctx.globalAlpha = isSelected || isHovered ? 1 : 0.85;
              ctx.lineWidth = isSelected ? 2.6 : 2.1;
              ctx.stroke();

              // Inner recessed speaker stage
              tracePolygon(ctx, center.x, center.y, sR * 0.82, 8, Math.PI / 8);
              ctx.strokeStyle = hexToRgba(nodeColor, 0.24);
              ctx.lineWidth = 1;
              ctx.stroke();

              // Live outer meter arc
              if (meter > 0.01) {
                ctx.beginPath();
                ctx.arc(center.x, center.y, sR * 0.9, -Math.PI / 2, -Math.PI / 2 + meter * TWO_PI);
                ctx.strokeStyle = '#ffd59c';
                ctx.globalAlpha = 0.82;
                ctx.lineWidth = Math.max(2, sR * 0.045);
                ctx.lineCap = 'round';
                ctx.stroke();
              }

              // Speaker channel layout dots
              const config = loop.masterOut?.config ?? 'stereo';
              const channelCount = loop.masterOut?.channelCount ?? 2;
              const speakers = getSpeakerPositions(config, channelCount);
              const stageR = sR * 0.62;
              const stageOffsetY = -sR * 0.08;
              const dotR = Math.max(3, Math.min(7, sR * (speakers.length > 6 ? 0.068 : 0.088)));
              ctx.globalAlpha = 1;
              for (const sp of speakers) {
                const sx = center.x + sp.x * stageR;
                const sy = center.y + stageOffsetY + sp.y * stageR;
                if (meter > 0.04) {
                  ctx.beginPath();
                  ctx.arc(sx, sy, dotR + 2 + meter * 4, 0, TWO_PI);
                  ctx.fillStyle = hexToRgba(nodeColor, 0.22 + meter * 0.35);
                  ctx.fill();
                }
                ctx.beginPath();
                ctx.arc(sx, sy, dotR, 0, TWO_PI);
                ctx.fillStyle = meter > 0.15 ? '#ffe3b3' : nodeColor;
                ctx.fill();
                ctx.strokeStyle = '#18110c';
                ctx.lineWidth = 1.2;
                ctx.stroke();
                if (sR >= 44) {
                  ctx.font = `600 ${Math.max(7, Math.min(9.5, sR * 0.105)).toFixed(1)}px "DM Mono", monospace`;
                  ctx.fillStyle = hexToRgba('#f7e8d0', 0.88);
                  ctx.textAlign = 'center';
                  ctx.textBaseline = 'top';
                  ctx.fillText(sp.label, sx, sy + dotR + 2);
                }
              }

              // Low-res real waveform readout inside Master Out (flat baseline when silent)
              if (sR >= 36) {
                const moBins = synthEngine.getNodeWaveformBins(loop.id, 14);
                drawLowResWaveform(ctx, center.x, center.y + sR * 0.26, sR * 0.92, sR * 0.14, moBins, '#ffd59c', 14, 0.8);
              }

              // Center channel config tag positioned cleanly below speaker dots
              if (sR >= 36) {
                ctx.font = `700 ${Math.max(8.5, Math.min(11.5, sR * 0.14)).toFixed(1)}px "DM Mono", monospace`;
                ctx.fillStyle = '#ffe5c2';
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                const tag = config === 'custom' ? `${channelCount}CH` : config.toUpperCase();
                ctx.fillText(tag, center.x, center.y + sR * 0.56);
              }
            } else if (loop.kind === 'fx') {
              const fxType = loop.fx?.fxType ?? 'reverb';
              tracePolygon(ctx, center.x, center.y, sR, 6, -Math.PI / 6);
              ctx.fillStyle = loop.fx?.signalType === 'midi' ? 'rgba(34, 21, 46, 0.78)' : 'rgba(38, 30, 15, 0.78)';
              ctx.fill();
              ctx.strokeStyle = nodeColor;
              ctx.globalAlpha = isSelected || isHovered ? 1 : 0.86;
              ctx.lineWidth = isSelected ? 2.6 : 2;
              ctx.stroke();

              // Inner DSP frame
              tracePolygon(ctx, center.x, center.y, sR * 0.82, 6, -Math.PI / 6);
              ctx.strokeStyle = hexToRgba(nodeColor, 0.22);
              ctx.lineWidth = 1;
              ctx.stroke();

              if (meter > 0.02) {
                ctx.beginPath();
                ctx.arc(center.x, center.y, sR * 0.88, -Math.PI / 2, -Math.PI / 2 + meter * TWO_PI);
                ctx.strokeStyle = hexToRgba(nodeColor, 0.85);
                ctx.lineWidth = Math.max(2, sR * 0.04);
                ctx.lineCap = 'round';
                ctx.stroke();
              }

              // Distinct interior motif per FX type
              ctx.globalAlpha = 0.92;
              ctx.strokeStyle = nodeColor;
              ctx.fillStyle = nodeColor;
              const mr = sR * 0.42;
              if (fxType === 'reverb') {
                for (let ri = 1; ri <= 3; ri++) {
                  ctx.beginPath();
                  ctx.arc(center.x, center.y - sR * 0.04, mr * (ri / 3), 0, TWO_PI);
                  ctx.globalAlpha = (1.1 - ri * 0.28) * (0.65 + meter * 0.35);
                  ctx.lineWidth = Math.max(1.2, (3.2 - ri * 0.6) * cam.zoom);
                  ctx.stroke();
                }
              } else if (fxType === 'delay') {
                for (let di = 0; di < 4; di++) {
                  const bx = center.x - mr * 0.72 + di * mr * 0.48;
                  const bh = mr * (1.15 - di * 0.26) * (0.78 + meter * 0.32);
                  ctx.globalAlpha = 1 - di * 0.2;
                  ctx.fillRect(bx - mr * 0.1, center.y + mr * 0.4 - bh, mr * 0.2, bh);
                }
              } else if (fxType === 'filter') {
                const cut = 0.25 + (loop.fx?.param1 ?? 0.5) * 0.55;
                ctx.beginPath();
                ctx.moveTo(center.x - mr, center.y - mr * 0.25);
                ctx.lineTo(center.x - mr + mr * 2 * cut * 0.65, center.y - mr * 0.25);
                ctx.quadraticCurveTo(
                  center.x - mr + mr * 2 * cut,
                  center.y - mr * (0.35 + (loop.fx?.param2 ?? 0.3) * 0.7),
                  center.x + mr,
                  center.y + mr * 0.55,
                );
                ctx.lineWidth = Math.max(2, sR * 0.04);
                ctx.lineCap = 'round';
                ctx.stroke();
              } else if (fxType === 'distortion') {
                ctx.beginPath();
                for (let si = 0; si <= 24; si++) {
                  const t = (si / 24) * 2 - 1;
                  const yv = Math.tanh(t * (1.6 + (loop.fx?.param1 ?? 0.45) * 4));
                  const px = center.x + t * mr;
                  const py = center.y - yv * mr * 0.68;
                  if (si === 0) ctx.moveTo(px, py);
                  else ctx.lineTo(px, py);
                }
                ctx.lineWidth = Math.max(2, sR * 0.04);
                ctx.lineCap = 'round';
                ctx.stroke();
              } else if (fxType === 'midiEcho') {
                for (let ei = 0; ei < 3; ei++) {
                  ctx.globalAlpha = 1 - ei * 0.28;
                  const rx = center.x - mr * 0.72 + ei * mr * 0.42;
                  const ry = center.y - mr * 0.32 + ei * mr * 0.24;
                  ctx.fillRect(rx, ry, mr * 0.56, mr * 0.24);
                }
              } else {
                // midiTranspose: crisp pitch shift arrow
                const semi = Math.round(((loop.fx?.param1 ?? 0.5) - 0.5) * 24);
                ctx.font = `700 ${Math.max(10, Math.min(18, sR * 0.28)).toFixed(1)}px "DM Mono", monospace`;
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText(semi >= 0 ? `+${semi}` : `${semi}`, center.x, center.y - sR * 0.06);
              }

              if (loop.kind === 'fx' && loop.fx?.signalType === 'audio' && sR >= 36) {
                const fxBins = synthEngine.getNodeWaveformBins(loop.id, 12);
                drawLowResWaveform(ctx, center.x, center.y + sR * 0.26, sR * 0.72, sR * 0.11, fxBins, nodeColor, 12, 0.78);
              }

              if (sR >= 36) {
                ctx.globalAlpha = 0.9;
                ctx.font = `600 ${Math.max(8, Math.min(11, sR * 0.14)).toFixed(1)}px "DM Mono", monospace`;
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText(getFxLabel(fxType).toUpperCase(), center.x, center.y + sR * 0.5);
              }
            } else {
              // audioInput / midiInput chamfered hardware module
              traceChamferedSquare(ctx, center.x, center.y, sR * 0.9, sR * 0.26);
              ctx.fillStyle = loop.kind === 'audioInput' ? 'rgba(15, 36, 33, 0.78)' : 'rgba(28, 22, 43, 0.78)';
              ctx.fill();
              ctx.strokeStyle = nodeColor;
              ctx.globalAlpha = isSelected || isHovered || isArmed ? 1 : 0.84;
              ctx.lineWidth = isSelected ? 2.6 : 2;
              ctx.stroke();

              // Armed indicator dot (steady when armed, zero fake sine blinking)
              if (isArmed) {
                ctx.beginPath();
                ctx.arc(center.x + sR * 0.52, center.y - sR * 0.52, Math.max(3, sR * 0.075), 0, TWO_PI);
                ctx.fillStyle = nodeColor;
                ctx.fill();
              }

              if (loop.kind === 'audioInput') {
                // Real low-resolution live waveform from the hardware input analyser (flat baseline when standby/silent)
                const busId = loop.hardwareInput?.busId || 'bus-in-stereo-1';
                const liveBins = isArmed ? hardwareIoEngine.getInputWaveformBins(busId, 16) : [];
                drawLowResWaveform(ctx, center.x, center.y - sR * 0.36, sR * 1.05, sR * 0.28, liveBins, nodeColor, 16, isArmed ? 0.95 : 0.7);
              } else if (loop.kind === 'midiInput') {
                // 5-pin DIN MIDI connector arc motif illuminated by real incoming MIDI activity only
                const activeNotes = rt.activeMidiNotes;
                ctx.strokeStyle = nodeColor;
                ctx.lineWidth = Math.max(1.5, sR * 0.032);
                ctx.globalAlpha = activeNotes.length > 0 ? 1 : 0.78;
                ctx.beginPath();
                ctx.arc(center.x, center.y - sR * 0.06, sR * 0.56, 0, TWO_PI);
                ctx.stroke();
                for (let pi = 0; pi < 5; pi++) {
                  const ang = Math.PI * 0.12 + (pi / 4) * Math.PI * 0.76;
                  const pinActive = activeNotes.some((pitch) => pitch % 5 === pi);
                  ctx.fillStyle = pinActive ? '#ffffff' : nodeColor;
                  ctx.globalAlpha = pinActive ? 1 : activeNotes.length > 0 ? 0.45 : 0.65;
                  ctx.beginPath();
                  ctx.arc(
                    center.x + Math.cos(ang) * sR * 0.42,
                    center.y - sR * 0.06 + Math.sin(ang) * sR * 0.42,
                    Math.max(2, sR * (pinActive ? 0.058 : 0.045)),
                    0,
                    TWO_PI,
                  );
                  ctx.fill();
                }
              }

              if (sR >= 36) {
                ctx.globalAlpha = isEnabled ? 0.88 : 0.55;
                ctx.fillStyle = nodeColor;
                ctx.font = `600 ${Math.max(8, Math.min(11, sR * 0.14)).toFixed(1)}px "DM Mono", monospace`;
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText(
                  loop.kind === 'signalToTrigger'
                    ? 'SIG → TRG'
                    : loop.kind === 'button'
                      ? 'MIDI BTN'
                      : loop.kind === 'audioInput'
                        ? 'AUDIO IN'
                        : 'MIDI IN',
                  center.x,
                  center.y + sR * 0.56,
                );
              }
              if (loop.kind === 'signalToTrigger' && sR >= 14) {
                const cfg = normalizeSignalToTriggerData(loop.signalToTrigger);
                if (sR >= 34) {
                  ctx.globalAlpha = isEnabled ? 0.86 : 0.48;
                  ctx.font = `500 ${Math.max(8, Math.min(10, sR * 0.13)).toFixed(1)}px "DM Mono", monospace`;
                  ctx.fillStyle = '#fdba74';
                  ctx.fillText(`${cfg.thresholdDb} dB · ${cfg.eqBand.toUpperCase()}`, center.x, center.y - sR * 0.5);
                }
                const hx = center.x;
                const hy = center.y + sR;
                ctx.globalAlpha = isEnabled ? 1 : 0.45;
                ctx.beginPath();
                ctx.arc(hx, hy, Math.max(5.5, Math.min(9, sR * 0.13)), 0, TWO_PI);
                ctx.fillStyle = '#f97316';
                ctx.fill();
                ctx.strokeStyle = '#fff7ed';
                ctx.lineWidth = 1.8;
                ctx.stroke();
              }
              if (loop.kind === 'button' && sR >= 14) {
                const btnCfg = normalizeButtonData(loop.button);
                if (sR >= 32) {
                  ctx.globalAlpha = isEnabled ? 0.92 : 0.5;
                  ctx.font = `600 ${Math.max(8, Math.min(10.5, sR * 0.14)).toFixed(1)}px "DM Mono", monospace`;
                  ctx.fillStyle = '#fda4af';
                  const noteBadge = `${formatMidiNoteName(btnCfg.midiNote)} · #${btnCfg.midiNote}`;
                  ctx.fillText(noteBadge, center.x, center.y - sR * 0.54);
                }
                if (rt.ringPulse > 0.05) {
                  ctx.beginPath();
                  ctx.arc(center.x, center.y, sR * (0.48 + (1 - rt.ringPulse) * 0.42), 0, TWO_PI);
                  ctx.strokeStyle = '#fb7185';
                  ctx.globalAlpha = rt.ringPulse * 0.75;
                  ctx.lineWidth = 2.4;
                  ctx.stroke();
                }
                const hx = center.x;
                const hy = center.y + sR;
                ctx.globalAlpha = isEnabled ? 1 : 0.45;
                ctx.beginPath();
                ctx.arc(hx, hy, Math.max(5.5, Math.min(9, sR * 0.13)), 0, TWO_PI);
                ctx.fillStyle = '#f43f5e';
                ctx.fill();
                ctx.strokeStyle = '#fff1f2';
                ctx.lineWidth = 1.8;
                ctx.stroke();
              }
            }

            // Trigger-receiving central ring glow when hovered by a dragged trigger wire or pulsed
            if (isTriggerHoverTarget || rt.incomingPulse > 0.05) {
              ctx.save();
              ctx.globalAlpha = isTriggerHoverTarget ? 0.92 : Math.min(0.85, rt.incomingPulse);
              ctx.beginPath();
              ctx.arc(center.x, center.y, Math.max(15, Math.min(26, sR * 0.34)), 0, TWO_PI);
              ctx.strokeStyle = isTriggerHoverTarget ? '#b7ef70' : nodeColor;
              ctx.lineWidth = isTriggerHoverTarget ? 2.6 : 2;
              if (isTriggerHoverTarget) ctx.setLineDash([4, 3]);
              ctx.stroke();
              ctx.restore();
            }

            // SE resize-for-gain grip (shown on hover, selection, or resize drag)
            if ((isSelected || isHovered || isResizingThis) && sR >= 18) {
              const grip = getResizeGripScreenPos(loop, cam, width, height);
              ctx.globalAlpha = 1;
              ctx.beginPath();
              ctx.arc(grip.x, grip.y, isResizingThis ? 7.5 : 6.2, 0, TWO_PI);
              ctx.fillStyle = isResizingThis ? nodeColor : '#151b14';
              ctx.strokeStyle = isResizingThis ? '#ffffff' : nodeColor;
              ctx.lineWidth = 1.6;
              ctx.fill();
              ctx.stroke();

              // Crisp diagonal resize double-tick
              ctx.beginPath();
              ctx.moveTo(grip.x - 2.4, grip.y - 2.4);
              ctx.lineTo(grip.x + 2.4, grip.y + 2.4);
              ctx.moveTo(grip.x + 0.2, grip.y + 2.4);
              ctx.lineTo(grip.x + 2.4, grip.y + 2.4);
              ctx.lineTo(grip.x + 2.4, grip.y + 0.2);
              ctx.strokeStyle = isResizingThis ? '#101410' : nodeColor;
              ctx.lineWidth = 1.2;
              ctx.lineCap = 'round';
              ctx.lineJoin = 'round';
              ctx.stroke();
            }

            ctx.restore();

            const btn = buttonRefs.current.get(loop.id);
            if (btn) {
              if (sR >= 24 && center.x > -40 && center.x < width + 40 && center.y > -40 && center.y < height + 40) {
                const btnSize = loop.kind === 'button'
                  ? Math.max(24, Math.min(44, sR * 0.46))
                  : Math.max(18, Math.min(34, sR * 0.34));
                btn.style.display = 'flex';
                btn.style.width = `${btnSize}px`;
                btn.style.height = `${btnSize}px`;
                btn.style.transform = `translate(${(center.x - btnSize / 2).toFixed(1)}px, ${(center.y - btnSize / 2).toFixed(1)}px)`;
              } else {
                btn.style.display = 'none';
              }
            }

            const lbl = labelRefs.current.get(loop.id);
            if (lbl) {
              if (sR >= 24 && sR <= Math.max(width, height) * 0.9 && center.x > -80 && center.x < width + 80 && center.y > -80 && center.y < height + 80) {
                const yOffset = sR + 13;
                lbl.style.display = 'flex';
                lbl.style.transform = `translate(${center.x.toFixed(1)}px, ${(center.y + yOffset).toFixed(1)}px) translate(-50%, 0)`;
              } else {
                lbl.style.display = 'none';
              }
            }
            continue;
          }

          ctx.save();
          if (isResizingThis && sR < Math.max(width, height) * 2.5) {
            const bounds = getNodeRadiusBounds(loop);
            ctx.save();
            ctx.setLineDash([4, 4]);
            ctx.strokeStyle = hexToRgba(nodeColor, 0.28);
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.arc(center.x, center.y, bounds.min * cam.zoom, 0, TWO_PI);
            ctx.stroke();
            ctx.beginPath();
            ctx.arc(center.x, center.y, bounds.max * cam.zoom, 0, TWO_PI);
            ctx.stroke();
            ctx.restore();
          }
          if (sR < Math.max(width, height) * 2.5) {
            ctx.beginPath();
            ctx.arc(center.x, center.y, sR, 0, TWO_PI);
            ctx.fillStyle = isWaitingMode
              ? 'rgba(42, 34, 18, 0.54)'
              : 'rgba(24, 34, 21, 0.54)';
            ctx.fill();
          }

          // Magnetic polarity glows on every loop node: blue left (input), red right (output)
          if (sR < Math.max(width, height) * 2.5) {
            drawMagneticPolarityGlows(
              ctx,
              center.x,
              center.y,
              sR,
              rt.isReceivingInput ? Math.max(0.7, rt.incomingPulse) : rt.incomingPulse,
              rt.isOutputActive ? Math.max(0.6, rt.outgoingPulse) : rt.outgoingPulse,
            );
          }

          // Primary visual distinction: ONLY waiting loops carry the outer dashed rail
          if (isWaitingMode && sR >= 14 && sR < Math.max(width, height) * 2.5) {
            ctx.save();
            ctx.strokeStyle = WAITING_COLOR;
            ctx.globalAlpha = rt.isWaiting ? 0.95 : 0.52;
            ctx.lineWidth = rt.isWaiting ? 2.4 : 1.7;
            ctx.setLineDash([Math.max(5, sR * 0.13), Math.max(4, sR * 0.085)]);
            ctx.beginPath();
            ctx.arc(center.x, center.y, sR * WAITING_OUTER_RAIL_FACTOR, 0, TWO_PI);
            ctx.stroke();
            ctx.restore();
          }

          const isRecentlyAdded = recentlyAddedRef.current === loop.id;
          if ((isSelected || isRecentlyAdded || rt.ringPulse > 0.04 || rt.isAuditioning || rt.isWaiting) && sR < Math.max(width, height) * 2.5) {
            ctx.beginPath();
            const pulseExpand = isRecentlyAdded ? 6 + Math.sin(nowSec * 9) * 3 : rt.ringPulse * 5;
            ctx.arc(center.x, center.y, sR + 3 + pulseExpand, 0, TWO_PI);
            ctx.strokeStyle = isRecentlyAdded ? '#b7ef70' : rt.isAuditioning ? '#f4f7ef' : nodeColor;
            ctx.globalAlpha = Math.min(0.88, (isRecentlyAdded ? 0.72 : 0) + (isSelected ? 0.38 : 0) + rt.ringPulse * 0.35 + (rt.isWaiting || rt.isAuditioning ? 0.42 : 0));
            ctx.lineWidth = isRecentlyAdded ? 2.6 : isSelected ? 2 : 1.6;
            ctx.stroke();
            ctx.globalAlpha = 1;
          }

          // Primary circumference ring
          ctx.beginPath();
          ctx.arc(center.x, center.y, sR, 0, TWO_PI);
          ctx.strokeStyle = nodeColor;
          ctx.globalAlpha = isSelected || isHovered || rt.isRootPlaying || rt.isTriggeredRunning || rt.isAuditioning || rt.isWaiting ? 0.98 : 0.78;
          ctx.lineWidth = isSelected ? 2.4 : 1.9;
          ctx.stroke();
          ctx.globalAlpha = 1;

          // Unique visual ring interior for AUDIO loops: radial waveform envelope
          if (loop.kind === 'audio' && loop.audio?.waveformPeaks && loop.audio.waveformPeaks.length > 0 && sR >= 24 && sR < Math.max(width, height) * 2.5) {
            const peaks = loop.audio.waveformPeaks;
            const innerR = sR * 0.74;
            const maxBar = sR * 0.16;
            const count = Math.min(peaks.length, 64);
            ctx.save();
            ctx.lineWidth = Math.max(1, Math.min(2.2, sR * 0.03));
            for (let wi = 0; wi < count; wi++) {
              const norm = wi / count;
              const srcIdx = Math.floor((loop.audio.reverse ? 1 - norm : norm) * peaks.length);
              const amp = peaks[Math.max(0, Math.min(peaks.length - 1, srcIdx))] ?? 0;
              const ang = norm * TWO_PI - Math.PI / 2;
              const inSel = norm >= loop.audio.trimStart && norm <= loop.audio.trimEnd;
              const r0 = innerR;
              const r1 = innerR + Math.max(1.5, amp * maxBar);
              ctx.strokeStyle = inSel ? '#7bd3e8' : 'rgba(123,211,232,0.22)';
              ctx.beginPath();
              ctx.moveTo(center.x + Math.cos(ang) * r0, center.y + Math.sin(ang) * r0);
              ctx.lineTo(center.x + Math.cos(ang) * r1, center.y + Math.sin(ang) * r1);
              ctx.stroke();
            }
            ctx.restore();
          }

          // Unique visual ring interior for MIDI loops: radial note arcs
          if (loop.kind === 'midi' && loop.midi && loop.midi.notes.length > 0 && sR >= 24 && sR < Math.max(width, height) * 2.5) {
            const len = Math.max(0.25, loop.midi.lengthBeats);
            const activeSet = new Set(rt.activeMidiNotes);
            ctx.save();
            ctx.lineCap = 'round';
            for (const note of loop.midi.notes) {
              const a0 = ((note.startBeat / len) % 1) * TWO_PI - Math.PI / 2;
              const a1 = a0 + Math.max(0.06, (note.durationBeats / len) * TWO_PI * 0.92);
              const pitchNorm = Math.max(0, Math.min(1, (note.pitch - 36) / 48));
              const arcR = sR * (0.58 + pitchNorm * 0.24);
              const isSounding = activeSet.has(Math.max(0, Math.min(127, note.pitch + loop.midi.transpose)));
              ctx.strokeStyle = isSounding ? '#ffffff' : '#c9a6f7';
              ctx.globalAlpha = isSounding ? 0.98 : 0.6;
              ctx.lineWidth = isSounding ? Math.max(2.6, sR * 0.045) : Math.max(1.8, sR * 0.032);
              ctx.beginPath();
              ctx.arc(center.x, center.y, arcR, a0, a1);
              ctx.stroke();
            }
            ctx.restore();
          }

          // Unique visual ring interior for CURVE loops: normalized [0,1] XY plot preview
          // Sized cleanly inside the span between central In (left) & Out (right) socket handles
          if (loop.kind === 'curve' && sR >= 32 && sR < Math.max(width, height) * 2.5) {
            const boxW = sR * 0.76;
            const boxH = sR * 0.5;
            const bx = center.x - boxW / 2;
            const by = center.y - boxH / 2;
            const pts = loop.curve?.points ?? [];
            ctx.save();
            ctx.fillStyle = 'rgba(20, 18, 15, 0.35)';
            ctx.fillRect(bx, by, boxW, boxH);
            ctx.strokeStyle = 'rgba(242, 166, 109, 0.28)';
            ctx.lineWidth = 1;
            ctx.strokeRect(bx, by, boxW, boxH);

            // Subtle 0.5 midpoint axes
            ctx.beginPath();
            ctx.moveTo(bx, by + boxH / 2);
            ctx.lineTo(bx + boxW, by + boxH / 2);
            ctx.moveTo(bx + boxW / 2, by);
            ctx.lineTo(bx + boxW / 2, by + boxH);
            ctx.strokeStyle = 'rgba(242, 166, 109, 0.12)';
            ctx.stroke();

            if (pts.length > 0) {
              ctx.beginPath();
              pts.forEach((p, idx) => {
                const px = bx + p.x * boxW;
                const py = by + (1 - p.y) * boxH;
                if (idx === 0) ctx.moveTo(px, py);
                else ctx.lineTo(px, py);
              });
              ctx.strokeStyle = CURVE_COLOR;
              ctx.globalAlpha = rt.isReceivingInput ? 0.45 : 0.92;
              ctx.lineWidth = Math.max(1.4, Math.min(2.4, sR * 0.024));
              ctx.lineJoin = 'round';
              ctx.stroke();
            }

            if (rt.currentCurveValue !== null) {
              const phaseX = rt.isReceivingInput ? 1 : rt.isAuditioning ? rt.auditionPhase : rt.phase;
              const dx = bx + phaseX * boxW;
              const dy = by + (1 - rt.currentCurveValue) * boxH;
              ctx.beginPath();
              ctx.arc(dx, dy, Math.max(2.6, Math.min(4.2, sR * 0.045)), 0, TWO_PI);
              ctx.fillStyle = '#fff3e6';
              ctx.globalAlpha = 1;
              ctx.fill();
            }
            ctx.restore();
          }

          // Active playhead sweep
          const showGlobalSweep =
            (isRoot && rt.isRootPlaying) || (!isRoot && (rt.isTriggeredRunning || rt.isWaiting));
          const showAuditionSweep = rt.isAuditioning;

          if (showGlobalSweep && sR >= 10) {
            const headAngle = rt.phase * TWO_PI - Math.PI / 2;
            const trailLen = rt.isWaiting ? 0.14 : Math.min(0.85, 0.45);
            ctx.beginPath();
            ctx.arc(center.x, center.y, sR, headAngle - trailLen, headAngle);
            ctx.strokeStyle = nodeColor;
            ctx.lineWidth = 3.8;
            ctx.lineCap = 'round';
            ctx.globalAlpha = 0.9;
            ctx.stroke();

            const armInner = Math.min(sR * 0.36, 30);
            ctx.beginPath();
            ctx.moveTo(center.x + Math.cos(headAngle) * armInner, center.y + Math.sin(headAngle) * armInner);
            ctx.lineTo(center.x + Math.cos(headAngle) * sR, center.y + Math.sin(headAngle) * sR);
            ctx.lineWidth = 1.4;
            ctx.globalAlpha = 0.62;
            ctx.stroke();

            const hx = center.x + Math.cos(headAngle) * sR;
            const hy = center.y + Math.sin(headAngle) * sR;
            ctx.beginPath();
            ctx.arc(hx, hy, 8.5, 0, TWO_PI);
            ctx.fillStyle = nodeColor;
            ctx.globalAlpha = 0.32;
            ctx.fill();
            ctx.beginPath();
            ctx.arc(hx, hy, 4.4, 0, TWO_PI);
            ctx.fillStyle = isWaitingMode ? '#fff1c4' : '#f6ffea';
            ctx.globalAlpha = 1;
            ctx.fill();
          }

          if (showAuditionSweep && sR >= 10) {
            const headAngle = rt.auditionPhase * TWO_PI - Math.PI / 2;
            ctx.beginPath();
            ctx.arc(center.x, center.y, Math.max(6, sR - 6), headAngle - 0.55, headAngle);
            ctx.strokeStyle = '#f4f7ef';
            ctx.lineWidth = 2.4;
            ctx.lineCap = 'round';
            ctx.globalAlpha = 0.92;
            ctx.stroke();

            const hx = center.x + Math.cos(headAngle) * Math.max(6, sR - 6);
            const hy = center.y + Math.sin(headAngle) * Math.max(6, sR - 6);
            ctx.beginPath();
            ctx.arc(hx, hy, 3.6, 0, TWO_PI);
            ctx.fillStyle = '#f4f7ef';
            ctx.globalAlpha = 1;
            ctx.fill();
          }

          // Circumference subdivision points (smart rendering up to 128!)
          if (sR >= 18) {
            const highRes = loop.numPoints > 24;
            const majorInterval = Math.max(1, Math.round(loop.numPoints / 4));
            const nodeRadius = highRes
              ? Math.max(3.6, Math.min(6, sR * 0.048))
              : Math.max(4.5, Math.min(8.5, sR * 0.068));

            for (let p = 0; p < loop.numPoints; p++) {
              const angle = getPointAngle(p, loop.numPoints);
              const px = center.x + Math.cos(angle) * sR;
              const py = center.y + Math.sin(angle) * sR;
              const isActive = loop.activePoints[p];
              const isPtHovered =
                hoverHandleRef.current?.loopId === loop.id &&
                hoverHandleRef.current?.pointIndex === p;
              const isDraggingThis =
                dragSpawnRef.current?.parentId === loop.id &&
                dragSpawnRef.current?.pointIndex === p;
              const ptPulse = rt.pointPulses[p] ?? 0;
              const branchColors = pointChildrenCount.get(`${loop.id}:${p}`);
              const hasBranch = Boolean(branchColors && branchColors.length > 0);
              const isWaitingHere = rt.isWaiting && rt.waitingPointIndex === p;
              const isMajor = p % majorInterval === 0;

              // Draw crisp spoke ticks for ALL divisions (including 128!)
              if (sR >= 36) {
                const tickLen = p === 0 ? 11 : isMajor ? 8 : highRes ? 4 : 7;
                ctx.beginPath();
                ctx.moveTo(center.x + Math.cos(angle) * (sR - tickLen), center.y + Math.sin(angle) * (sR - tickLen));
                ctx.lineTo(center.x + Math.cos(angle) * sR, center.y + Math.sin(angle) * sR);
                ctx.strokeStyle = nodeColor;
                ctx.globalAlpha = p === 0 ? 0.65 : isMajor ? 0.42 : 0.2;
                ctx.lineWidth = p === 0 ? 1.8 : isMajor ? 1.3 : 0.8;
                ctx.stroke();
                ctx.globalAlpha = 1;
              }

              // On high-res rings (>24 pts), draw full circles only for active/branched/hovered/pulsing/major points so it stays ultra sharp
              const shouldDrawDot =
                !highRes || isActive || hasBranch || isPtHovered || isDraggingThis || isWaitingHere || ptPulse > 0.1 || isMajor;
              if (!shouldDrawDot) continue;

              if (hasBranch) {
                ctx.beginPath();
                ctx.arc(px, py, nodeRadius + 4.5, 0, TWO_PI);
                ctx.strokeStyle = isWaitingHere ? WAITING_COLOR : branchColors![0];
                ctx.globalAlpha = isWaitingHere ? 0.95 : 0.72;
                ctx.lineWidth = isWaitingHere ? 2 : 1.4;
                ctx.stroke();
                ctx.globalAlpha = 1;
              }

              if (isPtHovered || isDraggingThis || ptPulse > 0.08) {
                ctx.beginPath();
                ctx.arc(px, py, nodeRadius + 5 + ptPulse * 5, 0, TWO_PI);
                ctx.strokeStyle = isDraggingThis ? '#ffffff' : nodeColor;
                ctx.globalAlpha = isPtHovered || isDraggingThis ? 0.9 : ptPulse * 0.7;
                ctx.lineWidth = 1.5;
                ctx.stroke();
                ctx.globalAlpha = 1;
              }

              const dotR = isPtHovered || isDraggingThis ? nodeRadius + 2 : (highRes && !isActive && !hasBranch ? 2.4 : nodeRadius);
              ctx.beginPath();
              ctx.arc(px, py, dotR, 0, TWO_PI);
              if (isActive || isDraggingThis || isWaitingHere) {
                ctx.fillStyle = isWaitingHere ? WAITING_COLOR : ptPulse > 0.4 ? '#f7ffea' : nodeColor;
                ctx.strokeStyle = '#101310';
                ctx.lineWidth = 1.5;
                ctx.fill();
                ctx.stroke();
              } else {
                ctx.fillStyle = '#181e17';
                ctx.strokeStyle = isPtHovered ? nodeColor : 'rgba(200, 214, 190, 0.58)';
                ctx.lineWidth = isPtHovered ? 2 : 1.4;
                ctx.fill();
                ctx.stroke();
              }
            }
          }

          // SE resize-for-gain grip on loop nodes (replaces redundant central I/O handles!)
          if ((isSelected || isHovered || isResizingThis) && sR >= 20 && sR < Math.max(width, height) * 2.5) {
            const grip = getResizeGripScreenPos(loop, cam, width, height);
            ctx.save();
            ctx.beginPath();
            ctx.arc(grip.x, grip.y, isResizingThis ? 7.5 : 6.2, 0, TWO_PI);
            ctx.fillStyle = isResizingThis ? nodeColor : '#151b14';
            ctx.strokeStyle = isResizingThis ? '#ffffff' : nodeColor;
            ctx.lineWidth = 1.6;
            ctx.fill();
            ctx.stroke();

            ctx.beginPath();
            ctx.moveTo(grip.x - 2.4, grip.y - 2.4);
            ctx.lineTo(grip.x + 2.4, grip.y + 2.4);
            ctx.moveTo(grip.x + 0.2, grip.y + 2.4);
            ctx.lineTo(grip.x + 2.4, grip.y + 2.4);
            ctx.lineTo(grip.x + 2.4, grip.y + 0.2);
            ctx.strokeStyle = isResizingThis ? '#101410' : nodeColor;
            ctx.lineWidth = 1.2;
            ctx.lineCap = 'round';
            ctx.lineJoin = 'round';
            ctx.stroke();
            ctx.restore();
          }
          ctx.restore();

          const btn = buttonRefs.current.get(loop.id);
          if (btn) {
            if (sR >= 28 && center.x > -40 && center.x < width + 40 && center.y > -40 && center.y < height + 40) {
              const btnSize = Math.max(22, Math.min(54, sR * 0.46));
              btn.style.display = 'flex';
              btn.style.width = `${btnSize}px`;
              btn.style.height = `${btnSize}px`;
              btn.style.transform = `translate(${(center.x - btnSize / 2).toFixed(1)}px, ${(center.y - btnSize / 2).toFixed(1)}px)`;
            } else {
              btn.style.display = 'none';
            }
          }

          const lbl = labelRefs.current.get(loop.id);
          if (lbl) {
            if (sR >= 30 && sR <= Math.max(width, height) * 0.9 && center.x > -80 && center.x < width + 80 && center.y > -80 && center.y < height + 80) {
              const yOffset = isWaitingMode ? sR * WAITING_OUTER_RAIL_FACTOR + 18 : sR + 18;
              lbl.style.display = 'flex';
              lbl.style.transform = `translate(${center.x.toFixed(1)}px, ${(center.y + yOffset).toFixed(1)}px) translate(-50%, 0)`;
            } else {
              lbl.style.display = 'none';
            }
          }
        }

        // Drag spawn / universal trigger wire preview
        if (dragSpawnRef.current && dragSpawnRef.current.movedEnough) {
          const ds = dragSpawnRef.current;
          const parent = loopMap.get(ds.parentId);
          if (parent) {
            const isS2T = ds.pointIndex === null || isTriggerEmitterNonLoop(parent.kind);
            const wp = isS2T
              ? { x: parent.x, y: parent.y + parent.radius }
              : getPointWorldPosition(parent, ds.pointIndex!);
            const pScreen = worldToScreen(wp.x, wp.y, cam, width, height);
            const hoverTarget = ds.hoverTargetLoopId ? loopMap.get(ds.hoverTargetLoopId) : undefined;
            const targetScreen = hoverTarget ? worldToScreen(hoverTarget.x, hoverTarget.y, cam, width, height) : null;
            const ex = targetScreen ? targetScreen.x : ds.currentScreenX;
            const ey = targetScreen ? targetScreen.y : ds.currentScreenY;
            const angle = isS2T ? Math.PI / 2 : getPointAngle(ds.pointIndex!, parent.numPoints);
            const [c1x, c1y, c2x, c2y] = getBezierControlPoints(pScreen.x, pScreen.y, ex, ey, angle);
            const ghostR = Math.max(20, parent.radius * CHILD_SCALE_RATIO * cam.zoom);
            const wireColor = parent.kind === 'button' ? '#f43f5e' : isS2T ? '#f97316' : '#b7ef70';

            ctx.save();
            ctx.beginPath();
            ctx.moveTo(pScreen.x, pScreen.y);
            ctx.bezierCurveTo(c1x, c1y, c2x, c2y, ex, ey);
            ctx.strokeStyle = wireColor;
            ctx.lineWidth = 2.2;
            ctx.setLineDash([6, 5]);
            ctx.stroke();
            ctx.setLineDash([]);

            ctx.beginPath();
            ctx.arc(ex, ey, ghostR, 0, TWO_PI);
            ctx.fillStyle = isS2T ? 'rgba(249, 115, 22, 0.12)' : 'rgba(183, 239, 112, 0.1)';
            ctx.fill();
            ctx.strokeStyle = wireColor;
            ctx.lineWidth = 1.8;
            ctx.setLineDash([5, 4]);
            ctx.stroke();
            ctx.setLineDash([]);

            ctx.font = '500 11px "DM Mono", monospace';
            ctx.textAlign = 'center';
            ctx.fillStyle = isS2T ? '#ffedd5' : '#e6f4d4';
            ctx.fillText(
              hoverTarget
                ? isNonLoopKind(hoverTarget.kind)
                  ? `Toggle ${hoverTarget.name}`
                  : `Trigger ${hoverTarget.name}`
                : isS2T
                  ? 'Connect or spawn triggered loop'
                  : `Wire / branch div ${ds.pointIndex! + 1}/${parent.numPoints}`,
              ex,
              ey + (hoverTarget ? Math.max(24, hoverTarget.radius * cam.zoom * 0.45) : ghostR) + 18,
            );
            ctx.restore();
          }
        }

        // Render queued beam intensity pills on top so they are never clipped by nearby nodes
        if (pendingBeamLabels.length > 0) {
          ctx.save();
          ctx.font = '500 9.5px "DM Mono", monospace';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          for (const lbl of pendingBeamLabels) {
            const tw = ctx.measureText(lbl.text).width;
            const pw = tw + 10;
            const ph = 16;
            ctx.fillStyle = 'rgba(13, 17, 13, 0.94)';
            ctx.strokeStyle = hexToRgba(lbl.beamColor, 0.68);
            ctx.lineWidth = 1;
            traceRoundedRect(ctx, lbl.mx, lbl.my, pw / 2, ph / 2, 4);
            ctx.fill();
            ctx.stroke();
            ctx.fillStyle = lbl.bright ? '#f4f7ef' : lbl.beamColor;
            ctx.fillText(lbl.text, lbl.mx, lbl.my + 0.5);
          }
          ctx.restore();
        }

        // Resize gain floating readout near active node
        if (resizeDragRef.current) {
          const target = loopMap.get(resizeDragRef.current.loopId);
          if (target) {
            const grip = getResizeGripScreenPos(target, cam, width, height);
            const pct = Math.round(target.volume * 100);
            const badge = `Gain ${pct}%`;
            ctx.save();
            ctx.font = '600 10.5px "DM Mono", monospace';
            const tw = ctx.measureText(badge).width;
            const bx = grip.x + 14 + tw / 2;
            const by = grip.y + 12;
            traceRoundedRect(ctx, bx, by, tw / 2 + 7, 10, 4);
            ctx.fillStyle = 'rgba(13, 17, 13, 0.94)';
            ctx.strokeStyle = getNodeVisualColor(target.mode, target.kind, target.fx?.signalType);
            ctx.lineWidth = 1.2;
            ctx.fill();
            ctx.stroke();
            ctx.fillStyle = '#f2f7ec';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(badge, bx, by + 0.5);
            ctx.restore();
          }
        }

        // Selection Box (Marquee)
        if (selectionBoxState) {
          const sb = selectionBoxState;
          const x = Math.min(sb.startX, sb.currentX);
          const y = Math.min(sb.startY, sb.currentY);
          const w = Math.abs(sb.currentX - sb.startX);
          const h = Math.abs(sb.currentY - sb.startY);

          ctx.save();
          ctx.beginPath();
          ctx.rect(x, y, w, h);
          ctx.fillStyle = 'rgba(183, 239, 112, 0.12)';
          ctx.fill();
          ctx.strokeStyle = '#b7ef70';
          ctx.lineWidth = 1.5;
          ctx.setLineDash([4, 3]);
          ctx.stroke();
          ctx.restore();
        }

        ctx.restore();
      }

      if (bestFocusLoop && bestFocusLoop.id !== lastFocusedIdRef.current) {
        lastFocusedIdRef.current = bestFocusLoop.id;
        setVisibleZoomedLoopId(bestFocusLoop.id);
      }

      rafId = requestAnimationFrame(renderFrame);
    };

    rafId = requestAnimationFrame(renderFrame);
    return () => cancelAnimationFrame(rafId);
  }, [selectionBoxState, syncZoomReadout]);

  const breadcrumbChain = getAncestorChain(loops, visibleZoomedLoopId);

  const handleZoomButton = (factor: number) => {
    cameraTargetRef.current = null;
    const { width, height } = sizeRef.current;
    cameraRef.current = zoomAtScreenPoint(cameraRef.current, width / 2, height / 2, factor, width, height);
    syncZoomReadout(cameraRef.current.zoom);
  };

  const handleFitAll = () => {
    const { width, height } = sizeRef.current;
    cameraTargetRef.current = cameraToFitLoops(loopsRef.current, width, height);
  };

  const handleFocusAncestor = (loop: LoopNode) => {
    onSelectLoops([loop.id]);
    const { width, height } = sizeRef.current;
    cameraTargetRef.current = cameraToFocusLoop(loop, width, height);
  };

  const contextNode = contextMenu?.loopId ? loops.find((l) => l.id === contextMenu.loopId) : undefined;
  const canDeleteContextNode = contextNode ? loops.length > 1 : false;

  return (
    <div
      ref={wrapperRef}
      onPointerDown={handlePointerDown}
      onContextMenu={handleContextMenu}
      onDoubleClick={handleDoubleClick}
      className="relative flex-1 min-h-[380px] w-full overflow-hidden touch-none select-none bg-[radial-gradient(ellipse_at_50%_48%,#1f281c_0%,#151a14_55%,#101310_100%)]"
      style={{ cursor: cursorStyle }}
      data-testid="loop-canvas-viewport"
    >
      <canvas
        ref={canvasRef}
        className="block w-full h-full"
        data-testid="loop-canvas"
        aria-label="Infinite zoomable loop canvas"
      />

      {/* Accessible DOM overlay: center Play/Pause/Record button for every visible loop */}
      {overlaySlots.map((slot) => {
        const isRecording = slot.isReceivingInput;
        const isRootPlaying = !isRecording && slot.isRoot && slot.isRootPlaying;
        const isChildAuditioning = !isRecording && !slot.isRoot && slot.isAuditioning;

        if (slot.isNonLoop) {
          const isButtonNode = slot.kind === 'button';
          return (
            <button
              key={slot.loopId}
              ref={(el) => {
                if (el) buttonRefs.current.set(slot.loopId, el);
                else buttonRefs.current.delete(slot.loopId);
              }}
              type="button"
              data-testid={`nonloop-center-${slot.loopId}`}
              data-node-kind={slot.kind}
              data-enabled={slot.enabled ? 'true' : 'false'}
              aria-label={
                isButtonNode
                  ? `Fire trigger button ${slot.name}`
                  : slot.enabled
                    ? `Disable ${slot.name} (trigger receiver)`
                    : `Enable ${slot.name} (trigger receiver)`
              }
              aria-pressed={slot.enabled}
              onClick={(e) => {
                e.stopPropagation();
                onSelectLoops([slot.loopId]);
                if (isButtonNode) {
                  onFireButtonTriggerRef.current?.(slot.loopId);
                } else {
                  onToggleNonLoopEnabledRef.current?.(slot.loopId);
                }
              }}
              {...bindHover(
                isButtonNode
                  ? slot.enabled
                    ? `Trigger ${slot.name}`
                    : `${slot.name} (disabled)`
                  : slot.enabled
                    ? `Disable ${slot.name}`
                    : `Enable ${slot.name}`,
              )}
              style={{
                display: 'none',
                backgroundColor: slot.enabled
                  ? isButtonNode
                    ? slot.color
                    : '#1d241c'
                  : '#141714',
                borderColor: slot.enabled ? slot.color : '#465044',
                color: slot.enabled
                  ? isButtonNode
                    ? '#160d10'
                    : slot.color
                  : '#6e7a6b',
                cursor: 'pointer',
              }}
              className="absolute top-0 left-0 z-20 items-center justify-center rounded-full border-[1.5px] shadow-[0_0_24px_rgba(0,0,0,0.45)] transition-colors duration-150 hover:brightness-110 active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#b7ef70]"
            >
              {isButtonNode ? (
                <Zap className="w-[46%] h-[46%] fill-current" />
              ) : (
                <Power className="w-[46%] h-[46%]" />
              )}
            </button>
          );
        }

        return (
          <button
            key={slot.loopId}
            ref={(el) => {
              if (el) buttonRefs.current.set(slot.loopId, el);
              else buttonRefs.current.delete(slot.loopId);
            }}
            type="button"
            data-testid={`loop-play-${slot.loopId}`}
            data-root={slot.isRoot ? 'true' : 'false'}
            data-playing={isRootPlaying ? 'true' : 'false'}
            data-auditioning={isChildAuditioning ? 'true' : 'false'}
            data-recording={isRecording ? 'true' : 'false'}
            aria-label={
              isRecording
                ? `Recording incoming signal on ${slot.name}`
                : slot.isRoot
                  ? isRootPlaying
                    ? `Stop root loop ${slot.name}`
                    : `Play root loop ${slot.name}`
                  : isChildAuditioning
                    ? `Stop auditioning ${slot.name}`
                    : `Audition ${slot.name}`
            }
            aria-pressed={isRecording ? true : slot.isRoot ? isRootPlaying : isChildAuditioning}
            onClick={(e) => {
              e.stopPropagation();
              onSelectLoops([slot.loopId]);
              if (isRecording) return;
              if (slot.isRoot) {
                onToggleRootPlay(slot.loopId);
              } else {
                onToggleAudition(slot.loopId);
              }
            }}
            {...bindHover(
              isRecording
                ? `Recording ${slot.name}`
                : slot.isRoot
                  ? isRootPlaying
                    ? `Stop ${slot.name}`
                    : `Play ${slot.name}`
                  : isChildAuditioning
                    ? `Stop preview ${slot.name}`
                    : `Preview ${slot.name}`,
            )}
            style={{
              display: 'none',
              backgroundColor: isRecording
                ? '#2f1415'
                : isRootPlaying
                  ? slot.color
                  : isChildAuditioning
                    ? '#f4f7ef'
                    : '#1d241c',
              borderColor: isRecording ? '#ff5a5f' : isChildAuditioning ? '#f4f7ef' : slot.color,
              color: isRecording
                ? '#ff5a5f'
                : isRootPlaying || isChildAuditioning
                  ? '#131910'
                  : slot.color,
              cursor: isRecording ? 'default' : 'pointer',
            }}
            className="absolute top-0 left-0 z-20 items-center justify-center rounded-full border-[1.5px] shadow-[0_0_24px_rgba(0,0,0,0.45)] transition-colors duration-150 hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#b7ef70]"
          >
            {isRecording ? (
              <span className="w-[42%] h-[42%] rounded-full bg-current shadow-[0_0_10px_rgba(255,90,95,0.75)]" />
            ) : slot.isRoot ? (
              isRootPlaying ? (
                <Square className="w-[40%] h-[40%] fill-current" />
              ) : (
                <Play className="w-[42%] h-[42%] fill-current translate-x-[6%]" />
              )
            ) : isChildAuditioning ? (
              <Pause className="w-[44%] h-[44%] fill-current" />
            ) : (
              <Play className="w-[44%] h-[44%] fill-current translate-x-[7%]" />
            )}
          </button>
        );
      })}

      {/* Subtle node labels positioned cleanly under each visible node */}
      {loops.map((loop) => {
        const isSelected = selectedLoopIds.includes(loop.id);
        const isWaitingNow = waitingLoopIds.includes(loop.id);
        const isReceivingNow = receivingInputIds.includes(loop.id);
        const nonLoop = isNonLoopKind(loop.kind);
        const nodeColor = getNodeVisualColor(loop.mode, loop.kind, loop.fx?.signalType);
        const gainPct = Math.round(loop.volume * 100);
        const subtitle = nonLoop
          ? loop.enabled === false
            ? 'disabled'
            : loop.kind === 'masterOut'
              ? `${loop.masterOut?.config === 'custom' ? `${loop.masterOut.channelCount} ch` : (loop.masterOut?.config ?? 'stereo')} · ${gainPct}%`
              : loop.kind === 'fx'
                ? `${loop.fx?.signalType ?? 'audio'} fx · ${gainPct}%`
                : loop.kind === 'signalToTrigger'
                  ? `sig → trg`
                  : loop.kind === 'button'
                    ? `${formatMidiNoteName(normalizeButtonData(loop.button).midiNote)} · midi btn`
                    : `${loop.hardwareInput?.liveEnabled ? 'live' : 'standby'} · ${gainPct}%`
          : isReceivingNow
            ? 'input beam'
            : isWaitingNow
              ? 'waiting'
              : `${getNodeKindLabel(loop.kind, loop.mode, loop)} · ${formatDurationCompact(
                  getEffectiveDurationBeats(loop, bpm),
                  loop.durationMode,
                  getEffectiveDurationSeconds(loop, bpm),
                )}`;
        return (
          <div
            key={`lbl-${loop.id}`}
            ref={(el) => {
              if (el) labelRefs.current.set(loop.id, el);
              else labelRefs.current.delete(loop.id);
            }}
            style={{ display: 'none' }}
            className="pointer-events-none absolute top-0 left-0 z-10 flex-col items-center gap-0.5 text-center whitespace-nowrap"
          >
            <span
              className="font-mono text-[10px] tracking-[0.08em] flex items-center gap-1"
              style={{
                color: isReceivingNow ? nodeColor : isWaitingNow ? '#f0c96d' : isSelected ? '#f1f6ea' : '#cfd8c8',
                textShadow: '0 1px 4px rgba(10, 14, 10, 0.96), 0 0 10px rgba(10, 14, 10, 0.92)',
              }}
            >
              <span>{loop.name}</span>
              <span className="opacity-60">{subtitle}</span>
              {loop.solo && (
                <span className="px-1 rounded bg-[#362c14] text-[#f0c96d] text-[8.5px] font-bold">S</span>
              )}
              {loop.muteSound && (
                <span className="px-1 rounded bg-[#2d1d1a] text-[#e09d88] text-[8.5px] font-bold">M</span>
              )}
              {loop.recordArm && (
                <span className="px-1 rounded bg-[#361618] text-[#ff8e92] text-[8.5px] font-bold">R</span>
              )}
              {loop.crossfadeGroup && loop.crossfadeGroup !== 'none' && (
                <span
                  className={`px-1 rounded text-[8.5px] font-bold ${
                    loop.crossfadeGroup === 'A'
                      ? 'bg-[#1a343b] text-[#7bd3e8]'
                      : 'bg-[#362617] text-[#f2a66d]'
                  }`}
                >
                  {loop.crossfadeGroup}
                </span>
              )}
            </span>
          </div>
        );
      })}

      {/* Top-left depth breadcrumb */}
      {breadcrumbChain.length > 1 && (
        <nav
          data-canvas-ui="true"
          aria-label="Loop hierarchy"
          className="absolute top-3 left-[max(0.75rem,env(safe-area-inset-left))] max-w-[calc(100%-1.5rem)] overflow-x-auto z-30 flex items-center gap-1 bg-[#141914]/94 border border-[#2d362b] rounded-lg px-2.5 py-1.5 text-[11px] font-mono text-[#aeb9a6]"
        >
          {breadcrumbChain.map((item, i) => (
            <React.Fragment key={item.id}>
              {i > 0 && <ChevronRight className="w-3 h-3 text-[#5b6656]" />}
              <button
                type="button"
                onClick={() => handleFocusAncestor(item)}
                className={`px-1.5 py-0.5 rounded transition-colors cursor-pointer whitespace-nowrap ${
                  i === breadcrumbChain.length - 1
                    ? 'text-[#b7ef70]'
                    : 'text-[#aeb9a6] hover:text-[#f0f4ec]'
                }`}
              >
                {item.name}
              </button>
            </React.Fragment>
          ))}
        </nav>
      )}



      {/* Bottom-right compact zoom controls + touch-friendly Add Node button */}
      <div
        data-canvas-ui="true"
        data-testid="zoom-controls"
        className="absolute bottom-3 right-[max(0.75rem,env(safe-area-inset-right))] z-30 flex items-center gap-1 bg-[#141914]/92 border border-[#2d362b] rounded-lg p-1 shadow-lg"
      >
        <button
          type="button"
          data-testid="canvas-add-node-btn"
          aria-label="Add node"
          onClick={() => {
            const { width, height } = sizeRef.current;
            const cam = cameraRef.current;
            const sx = Math.max(16, width * 0.5);
            const sy = Math.max(16, height * 0.45);
            const worldX = (sx - width / 2) / cam.zoom + cam.x;
            const worldY = (sy - height / 2) / cam.zoom + cam.y;
            setContextMenu({ type: 'canvas', x: sx, y: sy, worldX, worldY });
          }}
          {...bindHover('Add loop or non-loop node')}
          className="h-6 px-1.5 rounded flex items-center justify-center gap-1 bg-[#1f2b1b] border border-[#3c5432] text-[#b7ef70] hover:bg-[#2a3b24] cursor-pointer mr-0.5 font-mono text-[10px] font-semibold"
        >
          <Plus className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Add</span>
        </button>
        <button
          type="button"
          data-testid="zoom-out-btn"
          aria-label="Zoom out"
          onClick={() => handleZoomButton(0.8)}
          {...bindHover('Zoom out')}
          className="w-6 h-6 rounded flex items-center justify-center text-[#aeb9a6] hover:text-[#b7ef70] hover:bg-[#222a21] cursor-pointer"
        >
          <ZoomOut className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          data-testid="zoom-reset-btn"
          aria-label="Reset zoom to 100%"
          onClick={() => {
            const cur = cameraRef.current;
            cameraTargetRef.current = { x: cur.x, y: cur.y, zoom: 1 };
          }}
          {...bindHover('Reset zoom to 100% (0)')}
          className="min-w-[44px] h-6 px-1.5 rounded font-mono text-[10px] tabular-nums text-[#dce6d3] hover:text-[#b7ef70] hover:bg-[#222a21] cursor-pointer"
        >
          {zoomLabel}
        </button>
        <button
          type="button"
          data-testid="zoom-in-btn"
          aria-label="Zoom in"
          onClick={() => handleZoomButton(1.25)}
          {...bindHover('Zoom in')}
          className="w-6 h-6 rounded flex items-center justify-center text-[#aeb9a6] hover:text-[#b7ef70] hover:bg-[#222a21] cursor-pointer"
        >
          <ZoomIn className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          data-testid="zoom-fit-btn"
          aria-label="Fit all nodes"
          onClick={handleFitAll}
          {...bindHover('Fit all nodes (Shift+1)')}
          className="w-6 h-6 rounded flex items-center justify-center text-[#aeb9a6] hover:text-[#b7ef70] hover:bg-[#222a21] cursor-pointer border-l border-[#263024] pl-1 ml-0.5"
        >
          <Maximize2 className="w-3 h-3" />
        </button>
      </div>

      {/* Right-click Context Menu */}
      {contextMenu && (
        <div
          data-canvas-ui="true"
          data-testid="canvas-context-menu"
          className="absolute z-50 w-56 max-w-[calc(100%-16px)] bg-[#171d17] border border-[#374433] rounded-xl shadow-2xl py-1.5 text-xs text-[#e5ebe0] max-h-[min(78dvh,420px)] overflow-y-auto overscroll-contain-panel"
          style={{
            top: `${Math.max(8, Math.min(contextMenu.y, Math.max(8, sizeRef.current.height - Math.min(360, sizeRef.current.height - 16))))}px`,
            left: `${Math.max(8, Math.min(contextMenu.x, Math.max(8, sizeRef.current.width - 232)))}px`,
          }}
          onClick={(e) => e.stopPropagation()}
        >
          {contextMenu.type === 'canvas' ? (
            <>
              <div className="px-3 pt-1 pb-1 font-mono text-[9.5px] tracking-[0.08em] text-[#7c8a76]">
                Loop nodes
              </div>
              <button
                type="button"
                onClick={() => {
                  onSpawnRootRef.current(contextMenu.worldX, contextMenu.worldY, 'continuous', 'empty');
                  setContextMenu(null);
                }}
                className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[#212b1e] text-[#dce6d3] transition-colors cursor-pointer"
              >
                <Circle className="w-3.5 h-3.5 text-[#8f9e88]" />
                Empty loop
              </button>
              <button
                type="button"
                onClick={() => {
                  onSpawnRootRef.current(contextMenu.worldX, contextMenu.worldY, 'continuous', 'trigger');
                  setContextMenu(null);
                }}
                className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[#212b1e] text-[#d6e2cc] transition-colors cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5 text-[#b7ef70]" />
                Trigger loop
              </button>
              <button
                type="button"
                onClick={() => {
                  onSpawnRootRef.current(contextMenu.worldX, contextMenu.worldY, 'waiting', 'empty');
                  setContextMenu(null);
                }}
                className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[#2b2416] text-[#f0d998] transition-colors cursor-pointer"
              >
                <Hourglass className="w-3.5 h-3.5 text-[#f0c96d]" />
                Waiting loop
              </button>
              <button
                type="button"
                onClick={() => {
                  onSpawnRootRef.current(contextMenu.worldX, contextMenu.worldY, 'continuous', 'audio');
                  setContextMenu(null);
                }}
                className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[#192c31] text-[#b9e6f0] transition-colors cursor-pointer"
              >
                <AudioWaveform className="w-3.5 h-3.5 text-[#7bd3e8]" />
                Audio loop
              </button>
              <button
                type="button"
                onClick={() => {
                  onSpawnRootRef.current(contextMenu.worldX, contextMenu.worldY, 'continuous', 'midi');
                  setContextMenu(null);
                }}
                className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[#281f34] text-[#dfd0f5] transition-colors cursor-pointer"
              >
                <Music className="w-3.5 h-3.5 text-[#c9a6f7]" />
                MIDI loop
              </button>
              <button
                type="button"
                onClick={() => {
                  onSpawnRootRef.current(contextMenu.worldX, contextMenu.worldY, 'continuous', 'curve');
                  setContextMenu(null);
                }}
                className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[#332318] text-[#f6cba7] transition-colors cursor-pointer"
              >
                <Spline className="w-3.5 h-3.5 text-[#f2a66d]" />
                Curve loop
              </button>

              <div className="my-1.5 border-t border-[#252f23]" />
              <div className="px-3 pb-1 font-mono text-[9.5px] tracking-[0.08em] text-[#7c8a76]">
                Non-loop nodes
              </div>
              <button
                type="button"
                data-testid="ctx-add-master-out"
                onClick={() => {
                  onSpawnNonLoopRef.current('masterOut', contextMenu.worldX, contextMenu.worldY);
                  setContextMenu(null);
                }}
                className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[#2c2116] text-[#f7d3a8] transition-colors cursor-pointer"
              >
                <Speaker className="w-3.5 h-3.5 text-[#ef9a47]" />
                Master Out
              </button>
              <button
                type="button"
                data-testid="ctx-add-audio-in"
                onClick={() => {
                  onSpawnNonLoopRef.current('audioInput', contextMenu.worldX, contextMenu.worldY);
                  setContextMenu(null);
                }}
                className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[#172a27] text-[#b4ece0] transition-colors cursor-pointer"
              >
                <Mic className="w-3.5 h-3.5 text-[#58d1b5]" />
                Hardware Audio In
              </button>
              <button
                type="button"
                data-testid="ctx-add-midi-in"
                onClick={() => {
                  onSpawnNonLoopRef.current('midiInput', contextMenu.worldX, contextMenu.worldY);
                  setContextMenu(null);
                }}
                className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[#241e33] text-[#d9c8fc] transition-colors cursor-pointer"
              >
                <Keyboard className="w-3.5 h-3.5 text-[#b08ef7]" />
                Hardware MIDI In
              </button>
              <button
                type="button"
                data-testid="ctx-add-signal-to-trigger"
                onClick={() => {
                  onSpawnNonLoopRef.current('signalToTrigger', contextMenu.worldX, contextMenu.worldY);
                  setContextMenu(null);
                }}
                className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[#332012] text-[#fdba74] transition-colors cursor-pointer"
              >
                <Zap className="w-3.5 h-3.5 text-[#f97316]" />
                Signal to Trigger
              </button>
              <button
                type="button"
                data-testid="ctx-add-button"
                onClick={() => {
                  onSpawnNonLoopRef.current('button', contextMenu.worldX, contextMenu.worldY);
                  setContextMenu(null);
                }}
                className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[#33141c] text-[#fda4af] transition-colors cursor-pointer"
              >
                <Zap className="w-3.5 h-3.5 text-[#f43f5e]" />
                Trigger Button (MIDI)
              </button>
              <button
                type="button"
                data-testid="ctx-add-fx-reverb"
                onClick={() => {
                  onSpawnNonLoopRef.current('fx', contextMenu.worldX, contextMenu.worldY, { fxType: 'reverb' });
                  setContextMenu(null);
                }}
                className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[#2c2516] text-[#fae2aa] transition-colors cursor-pointer"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-[#f2c15c]" />
                FX · Reverb
              </button>
              <button
                type="button"
                onClick={() => {
                  onSpawnNonLoopRef.current('fx', contextMenu.worldX, contextMenu.worldY, { fxType: 'delay' });
                  setContextMenu(null);
                }}
                className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[#2c2516] text-[#fae2aa] transition-colors cursor-pointer"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-[#f2c15c]" />
                FX · Delay
              </button>
              <button
                type="button"
                onClick={() => {
                  onSpawnNonLoopRef.current('fx', contextMenu.worldX, contextMenu.worldY, { fxType: 'filter' });
                  setContextMenu(null);
                }}
                className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[#2c2516] text-[#fae2aa] transition-colors cursor-pointer"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-[#f2c15c]" />
                FX · Filter
              </button>
              <button
                type="button"
                onClick={() => {
                  onSpawnNonLoopRef.current('fx', contextMenu.worldX, contextMenu.worldY, { fxType: 'distortion' });
                  setContextMenu(null);
                }}
                className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[#2c2516] text-[#fae2aa] transition-colors cursor-pointer"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-[#f2c15c]" />
                FX · Drive
              </button>
              <button
                type="button"
                onClick={() => {
                  onSpawnNonLoopRef.current('fx', contextMenu.worldX, contextMenu.worldY, { fxType: 'midiEcho' });
                  setContextMenu(null);
                }}
                className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[#281f34] text-[#e5cbfc] transition-colors cursor-pointer"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-[#c084fc]" />
                FX · MIDI Echo
              </button>
              <button
                type="button"
                onClick={() => {
                  onSpawnNonLoopRef.current('fx', contextMenu.worldX, contextMenu.worldY, { fxType: 'midiTranspose' });
                  setContextMenu(null);
                }}
                className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[#281f34] text-[#e5cbfc] transition-colors cursor-pointer"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-[#c084fc]" />
                FX · Transpose
              </button>

              <div className="my-1.5 border-t border-[#252f23]" />
              <button
                type="button"
                onClick={() => {
                  handleFitAll();
                  setContextMenu(null);
                }}
                className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[#212b1e] text-[#d6e2cc] transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5 text-[#9fb196]" />
                Fit all
              </button>
            </>
          ) : (
            contextNode && (
              <>
                <div className="px-3 py-1.5 font-mono text-[10px] text-[#818f7a] border-b border-[#252f23] truncate">
                  {contextNode.name}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onSelectLoops([contextNode.id]);
                    const { width, height } = sizeRef.current;
                    cameraTargetRef.current = cameraToFocusLoop(contextNode, width, height);
                    setContextMenu(null);
                  }}
                  className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[#212b1e] text-[#d6e2cc] transition-colors cursor-pointer"
                >
                  <Crosshair className="w-3.5 h-3.5 text-[#b7ef70]" />
                  Zoom in
                </button>
                {(contextNode.kind === 'audioInput' || contextNode.kind === 'midiInput') && onToggleHardwareLiveRef.current && (
                  <button
                    type="button"
                    onClick={() => {
                      onToggleHardwareLiveRef.current?.(contextNode.id);
                      setContextMenu(null);
                    }}
                    className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[#1b2b27] text-[#c7f2e7] transition-colors cursor-pointer"
                  >
                    <Mic className="w-3.5 h-3.5 text-[#58d1b5]" />
                    {contextNode.hardwareInput?.liveEnabled ? 'Stop live beam' : 'Arm live beam'}
                  </button>
                )}
                {!isNonLoopKind(contextNode.kind) && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        onToggleLoopMode(contextNode.id);
                        setContextMenu(null);
                      }}
                      className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[#212b1e] text-[#d6e2cc] transition-colors cursor-pointer"
                    >
                      {contextNode.mode === 'waiting' ? (
                        <>
                          <Repeat className="w-3.5 h-3.5 text-[#b7ef70]" />
                          Non-waiting
                        </>
                      ) : (
                        <>
                          <Hourglass className="w-3.5 h-3.5 text-[#f0c96d]" />
                          Waiting
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const wp = getPointWorldPosition(contextNode, 0);
                        onSpawnRef.current(contextNode.id, 0, wp.x + contextNode.radius * 0.9, wp.y - contextNode.radius * 0.85, 'continuous', 'empty');
                        setContextMenu(null);
                      }}
                      className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[#212b1e] text-[#dce6d3] transition-colors cursor-pointer"
                    >
                      <Circle className="w-3.5 h-3.5 text-[#8f9e88]" />
                      Add empty
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const wp = getPointWorldPosition(contextNode, 0);
                        onSpawnRef.current(contextNode.id, 0, wp.x + contextNode.radius * 0.9, wp.y - contextNode.radius * 0.85, 'continuous', 'trigger');
                        setContextMenu(null);
                      }}
                      className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[#212b1e] text-[#d6e2cc] transition-colors cursor-pointer"
                    >
                      <GitBranch className="w-3.5 h-3.5 text-[#b7ef70]" />
                      Add trigger
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const wp = getPointWorldPosition(contextNode, 0);
                        onSpawnRef.current(contextNode.id, 0, wp.x + contextNode.radius * 1.1, wp.y + contextNode.radius * 0.8, 'waiting', 'empty');
                        setContextMenu(null);
                      }}
                      className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[#2b2416] text-[#f0d998] transition-colors cursor-pointer"
                    >
                      <Hourglass className="w-3.5 h-3.5 text-[#f0c96d]" />
                      Add waiting
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const wp = getPointWorldPosition(contextNode, 0);
                        onSpawnRef.current(contextNode.id, 0, wp.x + contextNode.radius * 1.1, wp.y - contextNode.radius * 0.3, 'continuous', 'audio');
                        setContextMenu(null);
                      }}
                      className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[#192c31] text-[#b9e6f0] transition-colors cursor-pointer"
                    >
                      <AudioWaveform className="w-3.5 h-3.5 text-[#7bd3e8]" />
                      Add audio
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const wp = getPointWorldPosition(contextNode, 0);
                        onSpawnRef.current(contextNode.id, 0, wp.x + contextNode.radius * 1.1, wp.y + contextNode.radius * 0.3, 'continuous', 'midi');
                        setContextMenu(null);
                      }}
                      className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[#281f34] text-[#dfd0f5] transition-colors cursor-pointer"
                    >
                      <Music className="w-3.5 h-3.5 text-[#c9a6f7]" />
                      Add MIDI
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const wp = getPointWorldPosition(contextNode, 0);
                        onSpawnRef.current(contextNode.id, 0, wp.x + contextNode.radius * 1.1, wp.y + contextNode.radius * 0.65, 'continuous', 'curve');
                        setContextMenu(null);
                      }}
                      className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[#332318] text-[#f6cba7] transition-colors cursor-pointer"
                    >
                      <Spline className="w-3.5 h-3.5 text-[#f2a66d]" />
                      Add curve
                    </button>
                  </>
                )}
                {canDeleteContextNode && (
                  <>
                    <div className="my-1 border-t border-[#252f23]" />
                    <button
                      type="button"
                      onClick={() => {
                        onDeleteRef.current(contextNode.id);
                        setContextMenu(null);
                      }}
                      className="w-full flex items-center gap-2 px-3 py-1.5 hover:bg-[#2c1e1a] text-[#f2a291] transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Delete
                    </button>
                  </>
                )}
              </>
            )
          )}
        </div>
      )}
    </div>
  );
};
