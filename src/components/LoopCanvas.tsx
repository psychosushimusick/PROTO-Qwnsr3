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
} from 'lucide-react';
import type {
  CameraState,
  DragSpawnState,
  LoopMode,
  LoopNode,
  PointHandleHit,
} from '../types/loop';
import {
  CHILD_SCALE_RATIO,
  TWO_PI,
  cameraToFitLoops,
  cameraToFocusLoop,
  formatZoomPercent,
  getAncestorChain,
  getNearestPointIndex,
  getPointAngle,
  getPointWorldPosition,
  screenToWorld,
  worldToScreen,
  zoomAtScreenPoint,
} from '../utils/loopMath';
import { transportEngine } from '../engine/transportEngine';

interface LoopCanvasProps {
  canvasId: string;
  loops: LoopNode[];
  selectedLoopIds: string[];
  playingRootIds: string[];
  auditioningIds: string[];
  waitingLoopIds: string[];
  focusRequest: { loopId: string; nonce: number } | null;
  resetViewNonce: number;
  zoomCommand: { factor: number; nonce: number } | null;
  onSelectLoops: (loopIds: string[]) => void;
  onToggleRootPlay: (rootId: string) => void;
  onToggleAudition: (loopId: string) => void;
  onTogglePoint: (loopId: string, pointIndex: number) => void;
  onSpawnChildLoop: (parentId: string, pointIndex: number, worldX: number, worldY: number, mode?: LoopMode) => void;
  onSpawnRootLoopAtCoords: (worldX: number, worldY: number, mode: LoopMode) => void;
  onToggleLoopMode: (loopId: string) => void;
  onMoveSelectedLoops: (loopIds: string[], dx: number, dy: number) => void;
  onDeleteLoop: (loopId: string) => void;
  onBeatReadout?: (beats: number) => void;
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
  loops,
  selectedLoopIds,
  playingRootIds,
  auditioningIds,
  waitingLoopIds,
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
  onBeatReadout,
}) => {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const buttonRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const labelRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  const cameraRef = useRef<CameraState>({ x: 0, y: 0, zoom: 1 });
  const cameraTargetRef = useRef<CameraState | null>(null);
  const sizeRef = useRef({ width: 900, height: 640 });
  const lastFittedCanvasIdRef = useRef<string | null>(null);

  const loopsRef = useRef<LoopNode[]>(loops);
  const selectedIdsRef = useRef<string[]>(selectedLoopIds);
  const onSelectRef = useRef(onSelectLoops);
  const onTogglePointRef = useRef(onTogglePoint);
  const onSpawnRef = useRef(onSpawnChildLoop);
  const onSpawnRootRef = useRef(onSpawnRootLoopAtCoords);
  const onMoveSelectedLoopsRef = useRef(onMoveSelectedLoops);
  const onDeleteRef = useRef(onDeleteLoop);
  const onBeatRef = useRef(onBeatReadout);

  loopsRef.current = loops;
  selectedIdsRef.current = selectedLoopIds;
  onSelectRef.current = onSelectLoops;
  onTogglePointRef.current = onTogglePoint;
  onSpawnRef.current = onSpawnChildLoop;
  onSpawnRootRef.current = onSpawnRootLoopAtCoords;
  onMoveSelectedLoopsRef.current = onMoveSelectedLoops;
  onDeleteRef.current = onDeleteLoop;
  onBeatRef.current = onBeatReadout;

  const [zoomLabel, setZoomLabel] = useState('100%');
  const [cursorStyle, setCursorStyle] = useState<'grab' | 'grabbing' | 'crosshair' | 'pointer' | 'move'>('grab');
  const [activeHoverInfo, setActiveHoverInfo] = useState<string | null>(null);
  const [visibleZoomedLoopId, setVisibleZoomedLoopId] = useState<string>(selectedLoopIds[0] ?? loops[0]?.id ?? '');
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [selectionBoxState, setSelectionBoxState] = useState<{ startX: number; startY: number; currentX: number; currentY: number } | null>(null);

  const dragSpawnRef = useRef<DragSpawnState | null>(null);
  const panDragRef = useRef<{ startX: number; startY: number; camX: number; camY: number; moved: boolean } | null>(null);
  const moveLoopRef = useRef<{ startX: number; startY: number; initialWorldX: number; initialWorldY: number; moved: boolean } | null>(null);
  const hoverHandleRef = useRef<{ loopId: string; pointIndex: number } | null>(null);
  const hoverLoopIdRef = useRef<string | null>(null);
  const pinchRef = useRef<{ dist: number; midX: number; midY: number } | null>(null);
  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const lastZoomDisplayRef = useRef(1);
  const lastBeatEmitRef = useRef(0);
  const lastFocusedIdRef = useRef<string>(selectedLoopIds[0] ?? '');

  const overlaySlots: ButtonOverlaySlot[] = loops.map((loop) => ({
    loopId: loop.id,
    name: loop.name,
    isRoot: loop.parentId === null,
    color: loop.color,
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

    // 1. Snapped rim subdivision point -> drag to branch, click to toggle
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

    // 2. Loop body -> select & group-drag (keeps origin root anchored!)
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

      if (!loop.isOrigin) {
        const { width, height } = sizeRef.current;
        const wp = screenToWorld(x, y, cameraRef.current, width, height);
        moveLoopRef.current = {
          startX: x,
          startY: y,
          initialWorldX: wp.x,
          initialWorldY: wp.y,
          moved: false,
        };
        setCursorStyle('move');
      }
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
        hoverLoopIdRef.current = null;
        return;
      }

      const handle = hitTestPointHandle(x, y);
      if (handle) {
        hoverHandleRef.current = { loopId: handle.loopId, pointIndex: handle.pointIndex };
        hoverLoopIdRef.current = handle.loopId;
        setCursorStyle('crosshair');
        const loop = loopsRef.current.find((l) => l.id === handle.loopId);
        if (loop) {
          const info = `${loop.name} · div ${handle.pointIndex + 1}/${loop.numPoints} — drag to branch, click to toggle`;
          setActiveHoverInfo((prev) => (prev === info ? prev : info));
        }
        return;
      }
      hoverHandleRef.current = null;

      const loop = hitTestLoopBody(x, y);
      if (loop) {
        hoverLoopIdRef.current = loop.id;
        setCursorStyle(loop.isOrigin ? 'pointer' : 'move');
        const modeTag = loop.mode === 'waiting' ? 'waiting' : 'non-waiting';
        const info = `${loop.name} (${modeTag}) — ${loop.isOrigin ? 'drag rim to branch' : 'drag to move, right-click for options'}`;
        setActiveHoverInfo((prev) => (prev === info ? prev : info));
      } else {
        hoverLoopIdRef.current = null;
        setCursorStyle('grab');
        setActiveHoverInfo((prev) => (prev === null ? prev : null));
      }
    };

    const onWindowPointerUp = (e: PointerEvent) => {
      activePointersRef.current.delete(e.pointerId);
      if (activePointersRef.current.size < 2) pinchRef.current = null;

      if (dragSpawnRef.current) {
        const ds = dragSpawnRef.current;
        const { x, y } = getLocalCoords(e.clientX, e.clientY);
        dragSpawnRef.current = null;
        if (ds.movedEnough) {
          const { width, height } = sizeRef.current;
          const worldDrop = screenToWorld(x, y, cameraRef.current, width, height);
          onSpawnRef.current(ds.parentId, ds.pointIndex, worldDrop.x, worldDrop.y, 'continuous');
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
        }
        setCursorStyle('grab');
        return;
      }

      if (moveLoopRef.current) {
        moveLoopRef.current = null;
        setCursorStyle('grab');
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
  }, [hitTestLoopBody, hitTestPointHandle, selectionBoxState, syncZoomReadout]);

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
      if (onBeatRef.current && now - lastBeatEmitRef.current > 80) {
        lastBeatEmitRef.current = now;
        onBeatRef.current(stepResult.beatPosition);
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
            arr.push(l.color);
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

          ctx.save();
          ctx.beginPath();
          ctx.moveTo(pScreen.x, pScreen.y);
          ctx.bezierCurveTo(c1x, c1y, c2x, c2y, cScreen.x, cScreen.y);
          ctx.strokeStyle = isAwaited ? '#f0c96d' : loop.color;
          ctx.globalAlpha = Math.min(0.95, (isAwaited ? 0.85 : isHighlighted ? 0.44 : 0.25) + rt.ringPulse * 0.4);
          ctx.lineWidth = isAwaited ? 2.4 : isHighlighted ? 1.8 : 1.3;
          if (parent.mode === 'waiting') {
            ctx.setLineDash([6, 4]);
          }
          ctx.stroke();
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

          ctx.save();
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, 9, 0, TWO_PI);
          ctx.fillStyle = pulse.color;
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
            ctx.fillStyle = loop.color;
            ctx.globalAlpha = 0.72 + rt.ringPulse * 0.28;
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
              ? 'rgba(42, 35, 21, 0.48)'
              : isRoot
                ? 'rgba(30, 41, 25, 0.55)'
                : 'rgba(22, 28, 21, 0.52)';
            ctx.fill();
          }

          // Waiting loop distinctive outer dashed rail (always visible!)
          if (isWaitingMode && sR >= 18 && sR < Math.max(width, height) * 2.5) {
            ctx.save();
            ctx.strokeStyle = rt.isWaiting ? '#f0c96d' : loop.color;
            ctx.globalAlpha = rt.isWaiting ? 0.85 : 0.42;
            ctx.lineWidth = rt.isWaiting ? 2.4 : 1.6;
            ctx.setLineDash([Math.max(5, sR * 0.12), Math.max(4, sR * 0.08)]);
            ctx.beginPath();
            ctx.arc(center.x, center.y, sR + Math.max(6, Math.min(11, sR * 0.08)), 0, TWO_PI);
            ctx.stroke();
            ctx.restore();
          } else if (isRoot && sR >= 45 && sR < Math.max(width, height) * 2.5) {
            ctx.save();
            ctx.strokeStyle = loop.color;
            ctx.globalAlpha = 0.25;
            ctx.lineWidth = Math.max(2, Math.min(6, sR * 0.038));
            ctx.setLineDash([Math.max(4, sR * 0.08), Math.max(6, sR * 0.095)]);
            ctx.beginPath();
            ctx.arc(center.x, center.y, sR + Math.max(5, Math.min(12, sR * 0.075)), 0, TWO_PI);
            ctx.stroke();
            ctx.restore();
          }

          if ((isSelected || rt.ringPulse > 0.04 || rt.isAuditioning || rt.isWaiting) && sR < Math.max(width, height) * 2.5) {
            ctx.beginPath();
            ctx.arc(center.x, center.y, sR + 3 + rt.ringPulse * 5, 0, TWO_PI);
            ctx.strokeStyle = rt.isWaiting || rt.isAuditioning ? '#f0c96d' : loop.color;
            ctx.globalAlpha = Math.min(0.7, (isSelected ? 0.35 : 0) + rt.ringPulse * 0.35 + (rt.isWaiting || rt.isAuditioning ? 0.4 : 0));
            ctx.lineWidth = isSelected ? 2 : 1.6;
            ctx.stroke();
            ctx.globalAlpha = 1;
          }

          // Primary circumference ring
          ctx.beginPath();
          ctx.arc(center.x, center.y, sR, 0, TWO_PI);
          ctx.strokeStyle = loop.color;
          ctx.globalAlpha = isSelected || isHovered || rt.isRootPlaying || rt.isTriggeredRunning || rt.isAuditioning || rt.isWaiting ? 0.96 : 0.68;
          ctx.lineWidth = isRoot ? 2.4 : isSelected ? 2.2 : 1.7;
          ctx.stroke();
          ctx.globalAlpha = 1;

          // Active playhead sweep
          const showGlobalSweep =
            (isRoot && rt.isRootPlaying) || (!isRoot && (rt.isTriggeredRunning || rt.isWaiting));
          const showAuditionSweep = rt.isAuditioning;

          if (showGlobalSweep && sR >= 10) {
            const headAngle = rt.phase * TWO_PI - Math.PI / 2;
            const trailLen = rt.isWaiting ? 0.14 : Math.min(0.85, 0.45);
            ctx.beginPath();
            ctx.arc(center.x, center.y, sR, headAngle - trailLen, headAngle);
            ctx.strokeStyle = rt.isWaiting ? '#f0c96d' : loop.color;
            ctx.lineWidth = isRoot ? 4.5 : 3.2;
            ctx.lineCap = 'round';
            ctx.globalAlpha = 0.88;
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
            ctx.arc(hx, hy, isRoot ? 10 : 7.5, 0, TWO_PI);
            ctx.fillStyle = rt.isWaiting ? '#f0c96d' : loop.color;
            ctx.globalAlpha = 0.32;
            ctx.fill();
            ctx.beginPath();
            ctx.arc(hx, hy, isRoot ? 5.2 : 4, 0, TWO_PI);
            ctx.fillStyle = rt.isWaiting ? '#fff1c4' : '#f6ffea';
            ctx.globalAlpha = 1;
            ctx.fill();
          }

          if (showAuditionSweep && sR >= 10) {
            const headAngle = rt.auditionPhase * TWO_PI - Math.PI / 2;
            ctx.beginPath();
            ctx.arc(center.x, center.y, Math.max(6, sR - 6), headAngle - 0.55, headAngle);
            ctx.strokeStyle = '#f0c96d';
            ctx.lineWidth = 2.6;
            ctx.lineCap = 'round';
            ctx.globalAlpha = 0.9;
            ctx.stroke();

            const hx = center.x + Math.cos(headAngle) * Math.max(6, sR - 6);
            const hy = center.y + Math.sin(headAngle) * Math.max(6, sR - 6);
            ctx.beginPath();
            ctx.arc(hx, hy, 3.6, 0, TWO_PI);
            ctx.fillStyle = '#f0c96d';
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
                ctx.strokeStyle = loop.color;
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
                ctx.strokeStyle = isWaitingHere ? '#f0c96d' : branchColors![0];
                ctx.globalAlpha = isWaitingHere ? 0.95 : 0.72;
                ctx.lineWidth = isWaitingHere ? 2 : 1.4;
                ctx.stroke();
                ctx.globalAlpha = 1;
              }

              if (isPtHovered || isDraggingThis || ptPulse > 0.08) {
                ctx.beginPath();
                ctx.arc(px, py, nodeRadius + 5 + ptPulse * 5, 0, TWO_PI);
                ctx.strokeStyle = isDraggingThis ? '#ffffff' : loop.color;
                ctx.globalAlpha = isPtHovered || isDraggingThis ? 0.9 : ptPulse * 0.7;
                ctx.lineWidth = 1.5;
                ctx.stroke();
                ctx.globalAlpha = 1;
              }

              const dotR = isPtHovered || isDraggingThis ? nodeRadius + 2 : (highRes && !isActive && !hasBranch ? 2.4 : nodeRadius);
              ctx.beginPath();
              ctx.arc(px, py, dotR, 0, TWO_PI);
              if (isActive || isDraggingThis || isWaitingHere) {
                ctx.fillStyle = isWaitingHere ? '#f0c96d' : ptPulse > 0.4 ? '#f7ffea' : loop.color;
                ctx.strokeStyle = '#101310';
                ctx.lineWidth = 1.5;
                ctx.fill();
                ctx.stroke();
              } else {
                ctx.fillStyle = '#181e17';
                ctx.strokeStyle = isPtHovered ? loop.color : 'rgba(200, 214, 190, 0.58)';
                ctx.lineWidth = isPtHovered ? 2 : 1.4;
                ctx.fill();
                ctx.stroke();
              }
            }
          }
          ctx.restore();

          const btn = buttonRefs.current.get(loop.id);
          if (btn) {
            if (sR >= 28 && center.x > -40 && center.x < width + 40 && center.y > -40 && center.y < height + 40) {
              const btnSize = isRoot
                ? Math.max(40, Math.min(58, sR * 0.46))
                : Math.max(22, Math.min(42, sR * 0.5));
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
              const yOffset = isRoot || isWaitingMode ? sR + 19 : sR + 12;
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
            style={{
              display: 'none',
              backgroundColor: slot.isRoot
                ? isRootPlaying
                  ? slot.color
                  : '#222b1e'
                : isChildAuditioning
                  ? '#f0c96d'
                  : '#1d241c',
              borderColor: isChildAuditioning ? '#f0c96d' : slot.color,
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
        const isWaitingType = loop.mode === 'waiting';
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
              className="font-mono text-[10px] tracking-[0.11em]"
              style={{ color: isWaitingNow ? '#f0c96d' : isSelected ? '#f1f6ea' : '#cfd8c8' }}
            >
              {loop.name.toUpperCase()}
              <span className="ml-1.5 opacity-65">
                {isWaitingNow ? 'waiting' : isWaitingType ? `wait · ${loop.numPoints}` : `${loop.voice} · ${loop.numPoints}`}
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

      {/* Top-right zoom controls */}
      <div
        data-canvas-ui="true"
        className="absolute top-3.5 right-4 z-30 flex items-center gap-1 bg-[#141914]/95 border border-[#2d362b] rounded-lg p-1"
      >
        <button
          type="button"
          onClick={() => handleZoomButton(0.68)}
          aria-label="Zoom out"
          title="Zoom out"
          className="w-7 h-7 flex items-center justify-center rounded-md text-[#b2bda9] hover:text-[#b7ef70] hover:bg-[#222a20] transition-colors cursor-pointer"
        >
          <ZoomOut className="w-3.5 h-3.5" />
        </button>
        <span
          data-testid="zoom-readout"
          className="min-w-[56px] text-center font-mono text-[11px] tabular-nums text-[#dce6d3] px-1"
        >
          {zoomLabel}
        </span>
        <button
          type="button"
          onClick={() => handleZoomButton(1.48)}
          aria-label="Zoom in"
          title="Zoom in"
          className="w-7 h-7 flex items-center justify-center rounded-md text-[#b2bda9] hover:text-[#b7ef70] hover:bg-[#222a20] transition-colors cursor-pointer"
        >
          <ZoomIn className="w-3.5 h-3.5" />
        </button>
        <div className="w-px h-4 bg-[#2c342a] mx-0.5" />
        <button
          type="button"
          onClick={handleFitAll}
          aria-label="Fit all loops"
          title="Fit all loops"
          className="w-7 h-7 flex items-center justify-center rounded-md text-[#b2bda9] hover:text-[#b7ef70] hover:bg-[#222a20] transition-colors cursor-pointer"
        >
          <Maximize2 className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Right-click Context Menu */}
      {contextMenu && (
        <div
          data-canvas-ui="true"
          data-testid="canvas-context-menu"
          className="absolute z-50 w-56 bg-[#171d17] border border-[#374433] rounded-xl shadow-2xl py-1.5 text-xs text-[#e5ebe0]"
          style={{
            top: `${Math.max(8, Math.min(contextMenu.y, sizeRef.current.height - 230))}px`,
            left: `${Math.max(8, Math.min(contextMenu.x, sizeRef.current.width - 232))}px`,
          }}
          onClick={(e) => e.stopPropagation()}
        >
          {contextMenu.type === 'canvas' ? (
            <>
              <div className="px-3 py-1.5 font-mono text-[10px] text-[#818f7a] border-b border-[#252f23]">
                Spawn on canvas
              </div>
              <button
                type="button"
                onClick={() => {
                  onSpawnRootRef.current(contextMenu.worldX, contextMenu.worldY, 'continuous');
                  setContextMenu(null);
                }}
                className="w-full flex items-center gap-2 px-3 py-2 hover:bg-[#212b1e] text-[#d6e2cc] transition-colors cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5 text-[#b7ef70]" />
                New root loop
              </button>
              <button
                type="button"
                onClick={() => {
                  onSpawnRootRef.current(contextMenu.worldX, contextMenu.worldY, 'waiting');
                  setContextMenu(null);
                }}
                className="w-full flex items-center gap-2 px-3 py-2 hover:bg-[#2b2416] text-[#f0d998] transition-colors cursor-pointer"
              >
                <Hourglass className="w-3.5 h-3.5 text-[#f0c96d]" />
                New waiting root (show)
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
                Fit all loops
              </button>
            </>
          ) : (
            contextNode && (
              <>
                <div className="px-3 py-1.5 font-mono text-[10px] text-[#818f7a] border-b border-[#252f23] truncate">
                  {contextNode.name} · {contextNode.mode}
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
                  Zoom into loop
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
                      Switch to non-waiting
                    </>
                  ) : (
                    <>
                      <Hourglass className="w-3.5 h-3.5 text-[#f0c96d]" />
                      Switch to waiting loop
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const wp = getPointWorldPosition(contextNode, 0);
                    onSpawnRef.current(contextNode.id, 0, wp.x + contextNode.radius * 0.9, wp.y - contextNode.radius * 0.85, 'continuous');
                    setContextMenu(null);
                  }}
                  className="w-full flex items-center gap-2 px-3 py-2 hover:bg-[#212b1e] text-[#d6e2cc] transition-colors cursor-pointer"
                >
                  <GitBranch className="w-3.5 h-3.5 text-[#b7ef70]" />
                  Add child branch
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const wp = getPointWorldPosition(contextNode, 0);
                    onSpawnRef.current(contextNode.id, 0, wp.x + contextNode.radius * 1.1, wp.y + contextNode.radius * 0.8, 'waiting');
                    setContextMenu(null);
                  }}
                  className="w-full flex items-center gap-2 px-3 py-2 hover:bg-[#2b2416] text-[#f0d998] transition-colors cursor-pointer"
                >
                  <Hourglass className="w-3.5 h-3.5 text-[#f0c96d]" />
                  Add waiting child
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
                      Delete {contextNode.parentId === null ? 'root' : 'branch'}
                    </button>
                  </>
                )}
              </>
            )
          )}
        </div>
      )}

      {/* Subtle bottom instruction / live hover cue */}
      <div
        data-canvas-ui="true"
        className="pointer-events-none absolute bottom-3 left-4 right-4 z-20 flex items-center text-[11px] font-mono text-[#94a08e]"
      >
        <span className="truncate bg-[#121611]/86 px-2.5 py-1 rounded-md border border-[#242c23]">
          {activeHoverInfo ?? 'Middle-drag pan · Left-drag marquee select · Right-click spawn root or waiting show · Rim drag snaps up to 128 divs'}
        </span>
      </div>
    </div>
  );
};
