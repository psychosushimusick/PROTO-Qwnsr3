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
} from 'lucide-react';
import type {
  CameraState,
  DataCableDragState,
  DataConnection,
  DataHandleHit,
  DragSpawnState,
  LoopKind,
  LoopMode,
  LoopNode,
  PointHandleHit,
} from '../types/loop';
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
  getDataHandleWorldPosition,
  getEffectiveDurationBeats,
  getEffectiveDurationSeconds,
  getNearestPointIndex,
  getNodeKindLabel,
  getNodeVisualColor,
  getPointAngle,
  getPointWorldPosition,
  isDataLoopKind,
  screenToWorld,
  worldToScreen,
  zoomAtScreenPoint,
} from '../utils/loopMath';
import { transportEngine } from '../engine/transportEngine';
import { useHoverLabel } from './HoverLabelContext';

interface LoopCanvasProps {
  canvasId: string;
  bpm: number;
  loops: LoopNode[];
  dataConnections: DataConnection[];
  selectedLoopIds: string[];
  playingRootIds: string[];
  auditioningIds: string[];
  waitingLoopIds: string[];
  receivingInputIds: string[];
  focusRequest: { loopId: string; nonce: number } | null;
  resetViewNonce: number;
  zoomCommand: { factor: number; nonce: number } | null;
  onSelectLoops: (loopIds: string[]) => void;
  onToggleRootPlay: (rootId: string) => void;
  onToggleAudition: (loopId: string) => void;
  onTogglePoint: (loopId: string, pointIndex: number) => void;
  onSpawnChildLoop: (parentId: string, pointIndex: number, worldX: number, worldY: number, mode?: LoopMode, kind?: LoopKind) => void;
  onSpawnRootLoopAtCoords: (worldX: number, worldY: number, mode: LoopMode, kind?: LoopKind) => void;
  onToggleLoopMode: (loopId: string) => void;
  onMoveSelectedLoops: (loopIds: string[], dx: number, dy: number) => void;
  onDeleteLoop: (loopId: string) => void;
  onAddDataConnection: (fromLoopId: string, toLoopId: string) => void;
  onRemoveDataConnection: (connectionId: string) => void;
  onNodeClick?: (loopId: string) => void;
  onEmptyCanvasClick?: () => void;
  onTransportReadout?: (beats: number, seconds: number) => void;
}

interface ButtonOverlaySlot {
  loopId: string;
  name: string;
  isRoot: boolean;
  color: string;
  isRootPlaying: boolean;
  isAuditioning: boolean;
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

export const LoopCanvas: React.FC<LoopCanvasProps> = ({
  canvasId,
  bpm,
  loops,
  dataConnections,
  selectedLoopIds,
  playingRootIds,
  auditioningIds,
  waitingLoopIds,
  receivingInputIds,
  focusRequest,
  resetViewNonce,
  zoomCommand,
  onSelectLoops,
  onToggleRootPlay,
  onToggleAudition,
  onTogglePoint,
  onSpawnChildLoop,
  onSpawnRootLoopAtCoords,
  onToggleLoopMode,
  onMoveSelectedLoops,
  onDeleteLoop,
  onAddDataConnection,
  onRemoveDataConnection,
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
  const dataConnectionsRef = useRef<DataConnection[]>(dataConnections);
  const selectedIdsRef = useRef<string[]>(selectedLoopIds);
  const onSelectRef = useRef(onSelectLoops);
  const onTogglePointRef = useRef(onTogglePoint);
  const onSpawnRef = useRef(onSpawnChildLoop);
  const onSpawnRootRef = useRef(onSpawnRootLoopAtCoords);
  const onMoveSelectedLoopsRef = useRef(onMoveSelectedLoops);
  const onDeleteRef = useRef(onDeleteLoop);
  const onAddDataConnRef = useRef(onAddDataConnection);
  const onRemoveDataConnRef = useRef(onRemoveDataConnection);
  const onNodeClickRef = useRef(onNodeClick);
  const onEmptyCanvasClickRef = useRef(onEmptyCanvasClick);
  const onTransportRef = useRef(onTransportReadout);

  loopsRef.current = loops;
  dataConnectionsRef.current = dataConnections;
  selectedIdsRef.current = selectedLoopIds;
  onSelectRef.current = onSelectLoops;
  onTogglePointRef.current = onTogglePoint;
  onSpawnRef.current = onSpawnChildLoop;
  onSpawnRootRef.current = onSpawnRootLoopAtCoords;
  onMoveSelectedLoopsRef.current = onMoveSelectedLoops;
  onDeleteRef.current = onDeleteLoop;
  onAddDataConnRef.current = onAddDataConnection;
  onRemoveDataConnRef.current = onRemoveDataConnection;
  onNodeClickRef.current = onNodeClick;
  onEmptyCanvasClickRef.current = onEmptyCanvasClick;
  onTransportRef.current = onTransportReadout;

  const [zoomLabel, setZoomLabel] = useState('100%');
  const [cursorStyle, setCursorStyle] = useState<'grab' | 'grabbing' | 'crosshair' | 'pointer' | 'move'>('grab');
  const [visibleZoomedLoopId, setVisibleZoomedLoopId] = useState<string>(selectedLoopIds[0] ?? loops[0]?.id ?? '');
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [selectionBoxState, setSelectionBoxState] = useState<{ startX: number; startY: number; currentX: number; currentY: number } | null>(null);

  const dragSpawnRef = useRef<DragSpawnState | null>(null);
  const dragDataCableRef = useRef<DataCableDragState | null>(null);
  const panDragRef = useRef<{ startX: number; startY: number; camX: number; camY: number; moved: boolean } | null>(null);
  const moveLoopRef = useRef<{ startX: number; startY: number; initialWorldX: number; initialWorldY: number; moved: boolean; loopId?: string } | null>(null);
  const hoverHandleRef = useRef<{ loopId: string; pointIndex: number } | null>(null);
  const hoverDataHandleRef = useRef<{ loopId: string; port: 'in' | 'out' } | null>(null);
  const hoverLoopIdRef = useRef<string | null>(null);
  const lastCanvasHoverTextRef = useRef<string | null>(null);
  const pinchRef = useRef<{ dist: number; midX: number; midY: number } | null>(null);
  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const lastZoomDisplayRef = useRef(1);
  const lastBeatEmitRef = useRef(0);
  const lastFocusedIdRef = useRef<string>(selectedLoopIds[0] ?? '');

  const overlaySlots: ButtonOverlaySlot[] = loops.map((loop) => ({
    loopId: loop.id,
    name: loop.name,
    isRoot: loop.parentId === null,
    color: getNodeVisualColor(loop.mode, loop.kind),
    isRootPlaying: playingRootIds.includes(loop.id),
    isAuditioning: auditioningIds.includes(loop.id),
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
    cameraTargetRef.current = null;
    const { width, height } = sizeRef.current;
    cameraRef.current = zoomAtScreenPoint(cameraRef.current, width / 2, height / 2, zoomCommand.factor, width, height);
    syncZoomReadout(cameraRef.current.zoom);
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
   * Hit-testing for central data Input (left) & Output (right) handles on data loops (audio, midi, curve).
   */
  const hitTestDataHandle = useCallback((sx: number, sy: number): DataHandleHit | null => {
    const cam = cameraRef.current;
    const { width, height } = sizeRef.current;
    const list = loopsRef.current;
    let best: (DataHandleHit & { dist: number }) | null = null;

    for (let idx = list.length - 1; idx >= 0; idx--) {
      const loop = list[idx];
      if (!isDataLoopKind(loop.kind)) continue;
      const sR = loop.radius * cam.zoom;
      if (sR < 32 || sR > Math.max(width, height) * 4) continue;
      const hitRadius = Math.max(10, Math.min(16, sR * 0.14));

      for (const port of ['in', 'out'] as const) {
        const wp = getDataHandleWorldPosition(loop, port);
        const sp = worldToScreen(wp.x, wp.y, cam, width, height);
        const dist = Math.hypot(sx - sp.x, sy - sp.y);
        if (dist <= hitRadius && (!best || dist < best.dist)) {
          best = {
            loopId: loop.id,
            port,
            dataType: loop.kind,
            worldX: wp.x,
            worldY: wp.y,
            screenX: sp.x,
            screenY: sp.y,
            dist,
          };
        }
      }
    }

    if (!best) return null;
    return {
      loopId: best.loopId,
      port: best.port,
      dataType: best.dataType,
      worldX: best.worldX,
      worldY: best.worldY,
      screenX: best.screenX,
      screenY: best.screenY,
    };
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

    // 1. Central Data Output handle -> drag to patch a data cable into another loop's Input handle
    const dataHandle = hitTestDataHandle(x, y);
    if (dataHandle) {
      e.preventDefault();
      if (!selectedIdsRef.current.includes(dataHandle.loopId)) {
        onSelectRef.current([dataHandle.loopId]);
      }
      if (dataHandle.port === 'out') {
        dragDataCableRef.current = {
          fromLoopId: dataHandle.loopId,
          dataType: dataHandle.dataType,
          startScreenX: dataHandle.screenX,
          startScreenY: dataHandle.screenY,
          currentScreenX: x,
          currentScreenY: y,
        };
        setCursorStyle('crosshair');
        return;
      }
    }

    // 2. Snapped rim subdivision point -> drag to branch, click to toggle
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

      if (dragDataCableRef.current) {
        dragDataCableRef.current.currentScreenX = x;
        dragDataCableRef.current.currentScreenY = y;
        const hovered = hitTestDataHandle(x, y);
        hoverDataHandleRef.current =
          hovered && hovered.port === 'in' && hovered.loopId !== dragDataCableRef.current.fromLoopId
            ? { loopId: hovered.loopId, port: 'in' }
            : null;
        setCursorStyle('crosshair');
        return;
      }

      if (dragSpawnRef.current) {
        const ds = dragSpawnRef.current;
        ds.currentScreenX = x;
        ds.currentScreenY = y;
        if (Math.hypot(x - ds.startScreenX, y - ds.startScreenY) >= 10) ds.movedEnough = true;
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
        hoverDataHandleRef.current = null;
        hoverLoopIdRef.current = null;
        if (lastCanvasHoverTextRef.current !== null) {
          lastCanvasHoverTextRef.current = null;
          setLabel(null);
        }
        return;
      }

      const dh = hitTestDataHandle(x, y);
      if (dh) {
        hoverDataHandleRef.current = { loopId: dh.loopId, port: dh.port };
        hoverHandleRef.current = null;
        hoverLoopIdRef.current = dh.loopId;
        setCursorStyle('crosshair');
        const loop = loopsRef.current.find((l) => l.id === dh.loopId);
        if (loop) {
          const info =
            dh.port === 'in'
              ? `${loop.name} · ${dh.dataType} input`
              : `${loop.name} · ${dh.dataType} output (drag to patch)`;
          if (lastCanvasHoverTextRef.current !== info) {
            lastCanvasHoverTextRef.current = info;
            setLabel(info);
          }
        }
        return;
      }
      hoverDataHandleRef.current = null;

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
        const info = `${loop.name} · ${getNodeKindLabel(loop.kind, loop.mode)}`;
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

      if (dragDataCableRef.current) {
        const dc = dragDataCableRef.current;
        const { x, y } = getLocalCoords(e.clientX, e.clientY);
        dragDataCableRef.current = null;
        hoverDataHandleRef.current = null;
        const dropHandle = hitTestDataHandle(x, y);
        if (
          dropHandle &&
          dropHandle.port === 'in' &&
          dropHandle.loopId !== dc.fromLoopId &&
          dropHandle.dataType === dc.dataType
        ) {
          onAddDataConnRef.current(dc.fromLoopId, dropHandle.loopId);
        }
        setCursorStyle('grab');
        return;
      }

      if (dragSpawnRef.current) {
        const ds = dragSpawnRef.current;
        const { x, y } = getLocalCoords(e.clientX, e.clientY);
        dragSpawnRef.current = null;
        if (ds.movedEnough) {
          const { width, height } = sizeRef.current;
          const worldDrop = screenToWorld(x, y, cameraRef.current, width, height);
          onSpawnRef.current(ds.parentId, ds.pointIndex, worldDrop.x, worldDrop.y, 'continuous', 'empty');
        } else {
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
  }, [hitTestDataHandle, hitTestLoopBody, hitTestPointHandle, selectionBoxState, syncZoomReadout]);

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

        const pointChildrenCount = new Map<string, string[]>();
        for (const l of list) {
          if (l.parentId !== null && l.parentPointIndex !== null) {
            const key = `${l.parentId}:${l.parentPointIndex}`;
            const arr = pointChildrenCount.get(key) ?? [];
            arr.push(getNodeVisualColor(l.mode, l.kind));
            pointChildrenCount.set(key, arr);
          }
        }

        // Tethers
        for (const loop of list) {
          if (!loop.parentId || loop.parentPointIndex === null) continue;
          const parent = loopMap.get(loop.parentId);
          if (!parent) continue;

          const pRadius = parent.radius * cam.zoom;
          const cRadius = loop.radius * cam.zoom;
          if (pRadius < 4 && cRadius < 4) continue;

          const wp = getPointWorldPosition(parent, loop.parentPointIndex);
          const pScreen = worldToScreen(wp.x, wp.y, cam, width, height);
          const cScreen = worldToScreen(loop.x, loop.y, cam, width, height);

          const minX = Math.min(pScreen.x, cScreen.x);
          const maxX = Math.max(pScreen.x, cScreen.x);
          const minY = Math.min(pScreen.y, cScreen.y);
          const maxY = Math.max(pScreen.y, cScreen.y);
          if (maxX < -100 || minX > width + 100 || maxY < -100 || minY > height + 100) continue;

          const angle = getPointAngle(loop.parentPointIndex, parent.numPoints);
          const [c1x, c1y, c2x, c2y] = getBezierControlPoints(pScreen.x, pScreen.y, cScreen.x, cScreen.y, angle);

          const parentRt = transportEngine.getRuntime(parent.id);
          const isAwaited = parentRt.isWaiting && parentRt.waitingForChildIds.includes(loop.id);
          const isHighlighted = isAwaited || selIds.includes(loop.id) || selIds.includes(parent.id);
          const rt = transportEngine.getRuntime(loop.id);

          const tetherColor = getNodeVisualColor(parent.mode, parent.kind);
          ctx.save();
          ctx.beginPath();
          ctx.moveTo(pScreen.x, pScreen.y);
          ctx.bezierCurveTo(c1x, c1y, c2x, c2y, cScreen.x, cScreen.y);
          ctx.strokeStyle = isAwaited ? WAITING_COLOR : tetherColor;
          ctx.globalAlpha = Math.min(0.95, (isAwaited ? 0.88 : isHighlighted ? 0.48 : 0.28) + rt.ringPulse * 0.4);
          ctx.lineWidth = isAwaited ? 2.4 : isHighlighted ? 1.8 : 1.3;
          if (parent.mode === 'waiting') {
            ctx.setLineDash([6, 4]);
          }
          ctx.stroke();
          ctx.restore();
        }

        // Data Connection Cables (connecting central Output handle -> central Input handle)
        const nowSec = now / 1000;
        for (const conn of dataConnectionsRef.current) {
          const src = loopMap.get(conn.fromLoopId);
          const dst = loopMap.get(conn.toLoopId);
          if (!src || !dst) continue;
          const outWp = getDataHandleWorldPosition(src, 'out');
          const inWp = getDataHandleWorldPosition(dst, 'in');
          const pOut = worldToScreen(outWp.x, outWp.y, cam, width, height);
          const pIn = worldToScreen(inWp.x, inWp.y, cam, width, height);
          const dx = Math.max(48, Math.abs(pIn.x - pOut.x) * 0.52);
          const c1x = pOut.x + dx;
          const c1y = pOut.y;
          const c2x = pIn.x - dx;
          const c2y = pIn.y;

          const srcRt = transportEngine.getRuntime(src.id);
          const isLive = srcRt.isOutputActive;
          const cableColor = getNodeVisualColor('continuous', conn.dataType);

          ctx.save();
          // Outer soft glow when live signal flows
          if (isLive) {
            ctx.beginPath();
            ctx.moveTo(pOut.x, pOut.y);
            ctx.bezierCurveTo(c1x, c1y, c2x, c2y, pIn.x, pIn.y);
            ctx.strokeStyle = cableColor;
            ctx.globalAlpha = 0.25;
            ctx.lineWidth = 7;
            ctx.stroke();
          }

          ctx.beginPath();
          ctx.moveTo(pOut.x, pOut.y);
          ctx.bezierCurveTo(c1x, c1y, c2x, c2y, pIn.x, pIn.y);
          ctx.strokeStyle = cableColor;
          ctx.globalAlpha = isLive ? 0.96 : 0.62;
          ctx.lineWidth = isLive ? 2.8 : 2.1;
          ctx.stroke();

          // Animated flow bead along active data cable
          if (isLive) {
            const t = (nowSec * 1.1) % 1;
            const bead = sampleCubicBezier(t, pOut.x, pOut.y, c1x, c1y, c2x, c2y, pIn.x, pIn.y);
            ctx.beginPath();
            ctx.arc(bead.x, bead.y, 4.2, 0, TWO_PI);
            ctx.fillStyle = '#ffffff';
            ctx.globalAlpha = 0.95;
            ctx.fill();
          }
          ctx.restore();
        }

        // Pulses
        for (const pulse of transportEngine.pulses) {
          const parent = loopMap.get(pulse.fromLoopId);
          const child = loopMap.get(pulse.toLoopId);
          if (!parent || !child) continue;
          const wp = getPointWorldPosition(parent, pulse.fromPointIndex);
          const pScreen = worldToScreen(wp.x, wp.y, cam, width, height);
          const cScreen = worldToScreen(child.x, child.y, cam, width, height);
          const angle = getPointAngle(pulse.fromPointIndex, parent.numPoints);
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

        // Loops
        for (const loop of list) {
          const center = worldToScreen(loop.x, loop.y, cam, width, height);
          const sR = loop.radius * cam.zoom;
          const isRoot = loop.parentId === null;
          const isWaitingMode = loop.mode === 'waiting';
          const nodeColor = getNodeVisualColor(loop.mode, loop.kind);
          const isSelected = selIds.includes(loop.id);
          const isHovered = hoverLoopIdRef.current === loop.id;
          const rt = transportEngine.getRuntime(loop.id);

          if (sR >= 36 && sR <= Math.max(width, height) * 0.45) {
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

          ctx.save();
          if (sR < Math.max(width, height) * 2.5) {
            ctx.beginPath();
            ctx.arc(center.x, center.y, sR, 0, TWO_PI);
            ctx.fillStyle = isWaitingMode
              ? 'rgba(42, 34, 18, 0.54)'
              : 'rgba(24, 34, 21, 0.54)';
            ctx.fill();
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

          if ((isSelected || rt.ringPulse > 0.04 || rt.isAuditioning || rt.isWaiting) && sR < Math.max(width, height) * 2.5) {
            ctx.beginPath();
            ctx.arc(center.x, center.y, sR + 3 + rt.ringPulse * 5, 0, TWO_PI);
            ctx.strokeStyle = rt.isAuditioning ? '#f4f7ef' : nodeColor;
            ctx.globalAlpha = Math.min(0.75, (isSelected ? 0.38 : 0) + rt.ringPulse * 0.35 + (rt.isWaiting || rt.isAuditioning ? 0.42 : 0));
            ctx.lineWidth = isSelected ? 2 : 1.6;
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

          // Central Data Input (left) & Output (right) handles for data loops (audio, midi, curve)
          if (isDataLoopKind(loop.kind) && sR >= 32 && sR < Math.max(width, height) * 2.5) {
            const handleR = Math.max(4.5, Math.min(7.5, sR * 0.095));
            for (const port of ['in', 'out'] as const) {
              const wp = getDataHandleWorldPosition(loop, port);
              const sp = worldToScreen(wp.x, wp.y, cam, width, height);
              const isPortHovered =
                hoverDataHandleRef.current?.loopId === loop.id &&
                hoverDataHandleRef.current?.port === port;
              const isCompatibleDrop =
                dragDataCableRef.current &&
                port === 'in' &&
                dragDataCableRef.current.fromLoopId !== loop.id &&
                dragDataCableRef.current.dataType === loop.kind;
              const isLivePort =
                port === 'in' ? rt.isReceivingInput || rt.incomingPulse > 0.1 : rt.isOutputActive || rt.outgoingPulse > 0.1;

              ctx.save();
              if (isLivePort || isCompatibleDrop || isPortHovered) {
                ctx.beginPath();
                ctx.arc(sp.x, sp.y, handleR + 4.5, 0, TWO_PI);
                ctx.fillStyle = isCompatibleDrop ? '#ffffff' : nodeColor;
                ctx.globalAlpha = isCompatibleDrop ? 0.35 : 0.25;
                ctx.fill();
              }

              ctx.beginPath();
              ctx.arc(sp.x, sp.y, isPortHovered || isCompatibleDrop ? handleR + 1.2 : handleR, 0, TWO_PI);
              ctx.fillStyle = isLivePort ? nodeColor : '#151b14';
              ctx.strokeStyle = isCompatibleDrop || isPortHovered ? '#ffffff' : nodeColor;
              ctx.lineWidth = isPortHovered || isCompatibleDrop ? 2 : 1.6;
              ctx.globalAlpha = 1;
              ctx.fill();
              ctx.stroke();

              // Crisp tiny chevron glyph indicating direction (▶ inward on left, ▶ outward on right)
              const chev = handleR * 0.42;
              ctx.beginPath();
              ctx.moveTo(sp.x - chev * 0.6, sp.y - chev);
              ctx.lineTo(sp.x + chev * 0.8, sp.y);
              ctx.lineTo(sp.x - chev * 0.6, sp.y + chev);
              ctx.strokeStyle = isLivePort ? '#121811' : nodeColor;
              ctx.lineWidth = 1.4;
              ctx.lineCap = 'round';
              ctx.lineJoin = 'round';
              ctx.stroke();
              ctx.restore();
            }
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
              const yOffset = isWaitingMode ? sR * WAITING_OUTER_RAIL_FACTOR + 13 : sR + 13;
              lbl.style.display = 'flex';
              lbl.style.transform = `translate(${center.x.toFixed(1)}px, ${(center.y + yOffset).toFixed(1)}px) translate(-50%, 0)`;
            } else {
              lbl.style.display = 'none';
            }
          }
        }

        // Drag spawn preview
        if (dragSpawnRef.current && dragSpawnRef.current.movedEnough) {
          const ds = dragSpawnRef.current;
          const parent = loopMap.get(ds.parentId);
          if (parent) {
            const wp = getPointWorldPosition(parent, ds.pointIndex);
            const pScreen = worldToScreen(wp.x, wp.y, cam, width, height);
            const ex = ds.currentScreenX;
            const ey = ds.currentScreenY;
            const angle = getPointAngle(ds.pointIndex, parent.numPoints);
            const [c1x, c1y, c2x, c2y] = getBezierControlPoints(pScreen.x, pScreen.y, ex, ey, angle);
            const ghostR = Math.max(20, parent.radius * CHILD_SCALE_RATIO * cam.zoom);

            ctx.save();
            ctx.beginPath();
            ctx.moveTo(pScreen.x, pScreen.y);
            ctx.bezierCurveTo(c1x, c1y, c2x, c2y, ex, ey);
            ctx.strokeStyle = '#b7ef70';
            ctx.lineWidth = 2;
            ctx.setLineDash([6, 5]);
            ctx.stroke();
            ctx.setLineDash([]);

            ctx.beginPath();
            ctx.arc(ex, ey, ghostR, 0, TWO_PI);
            ctx.fillStyle = 'rgba(183, 239, 112, 0.1)';
            ctx.fill();
            ctx.strokeStyle = '#b7ef70';
            ctx.lineWidth = 1.8;
            ctx.setLineDash([5, 4]);
            ctx.stroke();
            ctx.setLineDash([]);

            ctx.font = '500 11px "DM Mono", monospace';
            ctx.textAlign = 'center';
            ctx.fillStyle = '#e6f4d4';
            ctx.fillText(`Branch at div ${ds.pointIndex + 1}/${parent.numPoints}`, ex, ey + ghostR + 18);
            ctx.restore();
          }
        }

        // Drag data cable preview
        if (dragDataCableRef.current) {
          const dc = dragDataCableRef.current;
          const dx = Math.max(40, Math.abs(dc.currentScreenX - dc.startScreenX) * 0.5);
          const cableColor = getNodeVisualColor('continuous', dc.dataType);
          ctx.save();
          ctx.beginPath();
          ctx.moveTo(dc.startScreenX, dc.startScreenY);
          ctx.bezierCurveTo(
            dc.startScreenX + dx,
            dc.startScreenY,
            dc.currentScreenX - dx,
            dc.currentScreenY,
            dc.currentScreenX,
            dc.currentScreenY,
          );
          ctx.strokeStyle = cableColor;
          ctx.lineWidth = 2.4;
          ctx.setLineDash([7, 5]);
          ctx.stroke();
          ctx.restore();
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

      {/* Accessible DOM overlay: center Play/Pause button for every visible loop */}
      {overlaySlots.map((slot) => {
        const isRootPlaying = slot.isRoot && slot.isRootPlaying;
        const isChildAuditioning = !slot.isRoot && slot.isAuditioning;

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
            aria-label={
              slot.isRoot
                ? isRootPlaying
                  ? `Stop root loop ${slot.name}`
                  : `Play root loop ${slot.name}`
                : isChildAuditioning
                  ? `Stop auditioning ${slot.name}`
                  : `Audition ${slot.name}`
            }
            aria-pressed={slot.isRoot ? isRootPlaying : isChildAuditioning}
            onClick={(e) => {
              e.stopPropagation();
              onSelectLoops([slot.loopId]);
              if (slot.isRoot) {
                onToggleRootPlay(slot.loopId);
              } else {
                onToggleAudition(slot.loopId);
              }
            }}
            {...bindHover(
              slot.isRoot
                ? isRootPlaying
                  ? `Stop ${slot.name}`
                  : `Play ${slot.name}`
                : isChildAuditioning
                  ? `Stop preview ${slot.name}`
                  : `Preview ${slot.name}`,
            )}
            style={{
              display: 'none',
              backgroundColor: isRootPlaying
                ? slot.color
                : isChildAuditioning
                  ? '#f4f7ef'
                  : '#1d241c',
              borderColor: isChildAuditioning ? '#f4f7ef' : slot.color,
              color: isRootPlaying || isChildAuditioning ? '#131910' : slot.color,
            }}
            className="absolute top-0 left-0 z-20 items-center justify-center rounded-full border-[1.5px] shadow-[0_0_24px_rgba(0,0,0,0.45)] transition-colors duration-150 hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#b7ef70] cursor-pointer"
          >
            {slot.isRoot ? (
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

      {/* Subtle loop labels positioned cleanly under each visible circle */}
      {loops.map((loop) => {
        const isSelected = selectedLoopIds.includes(loop.id);
        const isWaitingNow = waitingLoopIds.includes(loop.id);
        const isReceivingNow = receivingInputIds.includes(loop.id);
        const durText = formatDurationCompact(
          getEffectiveDurationBeats(loop, bpm),
          loop.durationMode,
          getEffectiveDurationSeconds(loop, bpm),
        );
        const nodeColor = getNodeVisualColor(loop.mode, loop.kind);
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
              className="font-mono text-[10px] tracking-[0.08em]"
              style={{
                color: isReceivingNow ? nodeColor : isWaitingNow ? '#f0c96d' : isSelected ? '#f1f6ea' : '#cfd8c8',
                textShadow: '0 1px 4px rgba(10, 14, 10, 0.96), 0 0 10px rgba(10, 14, 10, 0.92)',
              }}
            >
              {loop.name}
              <span className="ml-1.5 opacity-60">
                {isReceivingNow
                  ? 'passthrough'
                  : isWaitingNow
                    ? 'waiting'
                    : `${getNodeKindLabel(loop.kind, loop.mode)} · ${durText}`}
              </span>
            </span>
          </div>
        );
      })}

      {/* Top-left depth breadcrumb */}
      {breadcrumbChain.length > 1 && (
        <nav
          data-canvas-ui="true"
          aria-label="Loop hierarchy"
          className="absolute top-3.5 left-4 z-30 flex items-center gap-1 bg-[#141914]/94 border border-[#2d362b] rounded-lg px-2.5 py-1.5 text-[11px] font-mono text-[#aeb9a6]"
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



      {/* Right-click Context Menu */}
      {contextMenu && (
        <div
          data-canvas-ui="true"
          data-testid="canvas-context-menu"
          className="absolute z-50 w-52 bg-[#171d17] border border-[#374433] rounded-xl shadow-2xl py-1.5 text-xs text-[#e5ebe0]"
          style={{
            top: `${Math.max(8, Math.min(contextMenu.y, sizeRef.current.height - 260))}px`,
            left: `${Math.max(8, Math.min(contextMenu.x, sizeRef.current.width - 220))}px`,
          }}
          onClick={(e) => e.stopPropagation()}
        >
          {contextMenu.type === 'canvas' ? (
            <>
              <button
                type="button"
                onClick={() => {
                  onSpawnRootRef.current(contextMenu.worldX, contextMenu.worldY, 'continuous', 'empty');
                  setContextMenu(null);
                }}
                className="w-full flex items-center gap-2 px-3 py-2 hover:bg-[#212b1e] text-[#dce6d3] transition-colors cursor-pointer"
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
                className="w-full flex items-center gap-2 px-3 py-2 hover:bg-[#212b1e] text-[#d6e2cc] transition-colors cursor-pointer"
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
                className="w-full flex items-center gap-2 px-3 py-2 hover:bg-[#2b2416] text-[#f0d998] transition-colors cursor-pointer"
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
                className="w-full flex items-center gap-2 px-3 py-2 hover:bg-[#192c31] text-[#b9e6f0] transition-colors cursor-pointer"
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
                className="w-full flex items-center gap-2 px-3 py-2 hover:bg-[#281f34] text-[#dfd0f5] transition-colors cursor-pointer"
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
                className="w-full flex items-center gap-2 px-3 py-2 hover:bg-[#332318] text-[#f6cba7] transition-colors cursor-pointer"
              >
                <Spline className="w-3.5 h-3.5 text-[#f2a66d]" />
                Curve loop
              </button>
              <div className="my-1 border-t border-[#252f23]" />
              <button
                type="button"
                onClick={() => {
                  handleFitAll();
                  setContextMenu(null);
                }}
                className="w-full flex items-center gap-2 px-3 py-2 hover:bg-[#212b1e] text-[#d6e2cc] transition-colors cursor-pointer"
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
                  className="w-full flex items-center gap-2 px-3 py-2 hover:bg-[#212b1e] text-[#d6e2cc] transition-colors cursor-pointer"
                >
                  <Crosshair className="w-3.5 h-3.5 text-[#b7ef70]" />
                  Zoom in
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onToggleLoopMode(contextNode.id);
                    setContextMenu(null);
                  }}
                  className="w-full flex items-center gap-2 px-3 py-2 hover:bg-[#212b1e] text-[#d6e2cc] transition-colors cursor-pointer"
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
                  className="w-full flex items-center gap-2 px-3 py-2 hover:bg-[#212b1e] text-[#dce6d3] transition-colors cursor-pointer"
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
                  className="w-full flex items-center gap-2 px-3 py-2 hover:bg-[#212b1e] text-[#d6e2cc] transition-colors cursor-pointer"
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
                  className="w-full flex items-center gap-2 px-3 py-2 hover:bg-[#2b2416] text-[#f0d998] transition-colors cursor-pointer"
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
                  className="w-full flex items-center gap-2 px-3 py-2 hover:bg-[#192c31] text-[#b9e6f0] transition-colors cursor-pointer"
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
                  className="w-full flex items-center gap-2 px-3 py-2 hover:bg-[#281f34] text-[#dfd0f5] transition-colors cursor-pointer"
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
                  className="w-full flex items-center gap-2 px-3 py-2 hover:bg-[#332318] text-[#f6cba7] transition-colors cursor-pointer"
                >
                  <Spline className="w-3.5 h-3.5 text-[#f2a66d]" />
                  Add curve
                </button>
                {canDeleteContextNode && (
                  <>
                    <div className="my-1 border-t border-[#252f23]" />
                    <button
                      type="button"
                      onClick={() => {
                        onDeleteRef.current(contextNode.id);
                        setContextMenu(null);
                      }}
                      className="w-full flex items-center gap-2 px-3 py-2 hover:bg-[#2c1e1a] text-[#f2a291] transition-colors cursor-pointer"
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
