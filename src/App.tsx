import React, { useState, useEffect, useCallback, useMemo } from 'react';
import type { LoopMode, LoopNode, StudioCanvas } from './types/loop';
import {
  clampDivisions,
  collectSubtreeIds,
  createBlankCanvas,
  createChildLoop,
  createRootLoop,
  createStarterCanvases,
  getLoopDepth,
  getRootLoops,
  getSuggestedChildPosition,
  normalizeLoopNode,
  resizeLoopPoints,
} from './utils/loopMath';
import { transportEngine } from './engine/transportEngine';
import { synthEngine } from './audio/synthEngine';
import { CanvasLobby } from './components/CanvasLobby';
import { TopBar } from './components/TopBar';
import { LoopCanvas } from './components/LoopCanvas';
import { InspectorPanel } from './components/InspectorPanel';
import { TransportBar } from './components/TransportBar';

const WORKSPACE_STORAGE_KEY = 'loopform.workspace.v4';

function loadCanvases(): StudioCanvas[] {
  try {
    const raw = localStorage.getItem(WORKSPACE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as StudioCanvas[];
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed.map((c, idx) => ({
          id: c.id || `canvas-${idx}`,
          name: c.name || `Canvas ${idx + 1}`,
          description: c.description || 'Custom loop workspace.',
          bpm: typeof c.bpm === 'number' && c.bpm >= 40 && c.bpm <= 240 ? c.bpm : 112,
          masterVolume: typeof c.masterVolume === 'number' ? Math.max(0, Math.min(1, c.masterVolume)) : 0.72,
          updatedAt: typeof c.updatedAt === 'number' ? c.updatedAt : Date.now(),
          loops: Array.isArray(c.loops) && c.loops.length > 0
            ? c.loops.map((l, li) => normalizeLoopNode(l, li))
            : createBlankCanvas('Temp').loops,
        }));
      }
    }
  } catch {
    // Ignore storage parse errors
  }
  return createStarterCanvases();
}

export default function App() {
  const initialCanvases = useMemo(() => loadCanvases(), []);

  const [canvases, setCanvases] = useState<StudioCanvas[]>(initialCanvases);
  const [activeCanvasId, setActiveCanvasId] = useState<string | null>(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const requested = params.get('canvas');
      if (requested && initialCanvases.some((c) => c.id === requested)) {
        return requested;
      }
      if (params.get('autostart') === '1') {
        return initialCanvases[0]?.id ?? null;
      }
    }
    return null;
  });

  const activeCanvas = useMemo(
    () => (activeCanvasId ? canvases.find((c) => c.id === activeCanvasId) ?? null : null),
    [canvases, activeCanvasId],
  );

  const [selectedLoopIds, setSelectedLoopIds] = useState<string[]>(() =>
    activeCanvas?.loops[0] ? [activeCanvas.loops[0].id] : [],
  );
  const [isPlaying, setIsPlaying] = useState(false);
  const [playingRootIds, setPlayingRootIds] = useState<string[]>([]);
  const [auditioningIds, setAuditioningIds] = useState<string[]>([]);
  const [waitingLoopIds, setWaitingLoopIds] = useState<string[]>([]);
  const [beatPosition, setBeatPosition] = useState(0);
  const [isDesktop, setIsDesktop] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true,
  );
  const [inspectorOpen, setInspectorOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true,
  );
  const [focusRequest, setFocusRequest] = useState<{ loopId: string; nonce: number } | null>(null);
  const [resetViewNonce, setResetViewNonce] = useState(0);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(min-width: 1024px)');
    const onChange = (e: MediaQueryListEvent) => setIsDesktop(e.matches);
    setIsDesktop(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  // Persist entire canvas library to localStorage
  useEffect(() => {
    try {
      localStorage.setItem(WORKSPACE_STORAGE_KEY, JSON.stringify(canvases));
    } catch {
      // Ignore quota errors
    }
  }, [canvases]);

  // Keep transport & audio engine synchronized with the active canvas
  useEffect(() => {
    if (!activeCanvas) return;
    transportEngine.setLoops(activeCanvas.loops);
    transportEngine.bpm = activeCanvas.bpm;
    synthEngine.setMasterVolume(activeCanvas.masterVolume);
  }, [activeCanvas]);

  // Lightweight polling to keep waiting indicator badges synced while transport runs
  useEffect(() => {
    if (!activeCanvas || (!isPlaying && playingRootIds.length === 0)) {
      setWaitingLoopIds([]);
      return;
    }
    const timer = window.setInterval(() => {
      const nextWaiting = transportEngine.getWaitingLoopIds();
      setWaitingLoopIds((prev) =>
        prev.length === nextWaiting.length && prev.every((id, i) => id === nextWaiting[i])
          ? prev
          : nextWaiting,
      );
    }, 100);
    return () => window.clearInterval(timer);
  }, [activeCanvas, isPlaying, playingRootIds.length]);

  const stopAllAudio = useCallback(() => {
    transportEngine.stopGlobal();
    transportEngine.stopAllAuditions();
    setIsPlaying(false);
    setPlayingRootIds([]);
    setAuditioningIds([]);
    setWaitingLoopIds([]);
    setBeatPosition(0);
  }, []);

  const updateActiveCanvas = useCallback(
    (updater: (canvas: StudioCanvas) => StudioCanvas) => {
      if (!activeCanvasId) return;
      setCanvases((prev) =>
        prev.map((c) => (c.id === activeCanvasId ? { ...updater(c), updatedAt: Date.now() } : c)),
      );
    },
    [activeCanvasId],
  );

  // Lobby actions
  const handleOpenCanvas = useCallback(
    (canvasId: string) => {
      stopAllAudio();
      const target = canvases.find((c) => c.id === canvasId);
      if (!target) return;
      setActiveCanvasId(canvasId);
      setSelectedLoopIds(target.loops[0] ? [target.loops[0].id] : []);
      setResetViewNonce((n) => n + 1);
    },
    [canvases, stopAllAudio],
  );

  const handleCreateCanvas = useCallback(() => {
    stopAllAudio();
    const created = createBlankCanvas(`Canvas ${canvases.length + 1}`);
    setCanvases((prev) => [created, ...prev]);
    setActiveCanvasId(created.id);
    setSelectedLoopIds([created.loops[0].id]);
    setResetViewNonce((n) => n + 1);
  }, [canvases.length, stopAllAudio]);

  const handleDuplicateCanvas = useCallback((canvasId: string) => {
    setCanvases((prev) => {
      const source = prev.find((c) => c.id === canvasId);
      if (!source) return prev;
      const copy: StudioCanvas = {
        ...source,
        id: `canvas-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        name: `${source.name} copy`,
        updatedAt: Date.now(),
        loops: source.loops.map((l) => ({ ...l, activePoints: [...l.activePoints] })),
      };
      return [copy, ...prev];
    });
  }, []);

  const handleDeleteCanvas = useCallback(
    (canvasId: string) => {
      setCanvases((prev) => {
        if (prev.length <= 1) return prev;
        return prev.filter((c) => c.id !== canvasId);
      });
      if (activeCanvasId === canvasId) {
        stopAllAudio();
        setActiveCanvasId(null);
      }
    },
    [activeCanvasId, stopAllAudio],
  );

  const handleBackToLobby = useCallback(() => {
    stopAllAudio();
    setActiveCanvasId(null);
  }, [stopAllAudio]);

  // Transport actions
  const handleToggleGlobalPlay = useCallback(() => {
    const next = transportEngine.toggleGlobal();
    setIsPlaying(next);
    setPlayingRootIds(transportEngine.getPlayingRootIds());
    setWaitingLoopIds(transportEngine.getWaitingLoopIds());
    if (!next) setBeatPosition(0);
  }, []);

  const handleToggleRootPlay = useCallback((rootId: string) => {
    transportEngine.toggleRoot(rootId);
    const roots = transportEngine.getPlayingRootIds();
    setPlayingRootIds(roots);
    setIsPlaying(roots.length > 0);
    setWaitingLoopIds(transportEngine.getWaitingLoopIds());
  }, []);

  const handleToggleAudition = useCallback((loopId: string) => {
    transportEngine.toggleAudition(loopId);
    setAuditioningIds(transportEngine.getAuditioningIds());
  }, []);

  // Loop editing actions
  const handleSpawnChildLoop = useCallback(
    (parentId: string, pointIndex: number, worldX: number, worldY: number, mode: LoopMode = 'continuous') => {
      if (!activeCanvas) return;
      const parent = activeCanvas.loops.find((l) => l.id === parentId);
      if (!parent) return;
      const nextChild = createChildLoop(parent, pointIndex, worldX, worldY, activeCanvas.loops.length, undefined, mode);
      const nextLoops = [...activeCanvas.loops, nextChild];
      updateActiveCanvas((c) => ({ ...c, loops: nextLoops }));
      setSelectedLoopIds([nextChild.id]);
      transportEngine.setLoops(nextLoops);
      transportEngine.pulsePointPreview(nextChild, 0);
    },
    [activeCanvas, updateActiveCanvas],
  );

  const handleSpawnRootLoopAtCoords = useCallback(
    (worldX: number, worldY: number, mode: LoopMode = 'continuous') => {
      if (!activeCanvas) return;
      const rootCount = getRootLoops(activeCanvas.loops).length;
      const newRoot = createRootLoop(worldX, worldY, rootCount, mode, undefined, false);
      const nextLoops = [...activeCanvas.loops, newRoot];
      updateActiveCanvas((c) => ({ ...c, loops: nextLoops }));
      setSelectedLoopIds([newRoot.id]);
      transportEngine.setLoops(nextLoops);
      transportEngine.pulsePointPreview(newRoot, 0);
    },
    [activeCanvas, updateActiveCanvas],
  );

  const handleAddRootFromToolbar = useCallback(() => {
    if (!activeCanvas) return;
    const roots = getRootLoops(activeCanvas.loops);
    const rightmost = roots.reduce((max, r) => Math.max(max, r.x + r.radius), 0);
    handleSpawnRootLoopAtCoords(rightmost + 280, 0, 'waiting');
  }, [activeCanvas, handleSpawnRootLoopAtCoords]);

  const handleAddChildByButton = useCallback(
    (parentId: string, mode: LoopMode = 'continuous') => {
      if (!activeCanvas) return;
      const parent = activeCanvas.loops.find((l) => l.id === parentId);
      if (!parent) return;
      const children = activeCanvas.loops.filter((l) => l.parentId === parentId);
      let chosenPoint = 0;
      for (let i = 0; i < parent.numPoints; i++) {
        if (!children.some((c) => c.parentPointIndex === i)) {
          chosenPoint = i;
          break;
        }
      }
      const siblingsAtPoint = children.filter((c) => c.parentPointIndex === chosenPoint).length;
      const pos = getSuggestedChildPosition(parent, chosenPoint, siblingsAtPoint);
      handleSpawnChildLoop(parentId, chosenPoint, pos.x, pos.y, mode);
    },
    [activeCanvas, handleSpawnChildLoop],
  );

  const handleTogglePoint = useCallback(
    (loopId: string, pointIndex: number) => {
      updateActiveCanvas((c) => ({
        ...c,
        loops: c.loops.map((loop) => {
          if (loop.id !== loopId) return loop;
          const nextActive = [...loop.activePoints];
          nextActive[pointIndex] = !nextActive[pointIndex];
          const updated = { ...loop, activePoints: nextActive };
          if (nextActive[pointIndex]) {
            transportEngine.pulsePointPreview(updated, pointIndex);
          }
          return updated;
        }),
      }));
    },
    [updateActiveCanvas],
  );

  const handleMoveSelectedLoops = useCallback(
    (loopIds: string[], dx: number, dy: number) => {
      const idSet = new Set(loopIds);
      updateActiveCanvas((c) => ({
        ...c,
        loops: c.loops.map((loop) => {
          // Primary origin node stays anchored during multi-select group moves
          if (loop.isOrigin) return loop;
          if (idSet.has(loop.id)) {
            return { ...loop, x: loop.x + dx, y: loop.y + dy };
          }
          return loop;
        }),
      }));
    },
    [updateActiveCanvas],
  );

  const handleUpdateLoop = useCallback(
    (loopId: string, patch: Partial<LoopNode>) => {
      updateActiveCanvas((c) => ({
        ...c,
        loops: c.loops.map((loop) => (loop.id === loopId ? { ...loop, ...patch } : loop)),
      }));
    },
    [updateActiveCanvas],
  );

  const handleToggleLoopMode = useCallback(
    (loopId: string) => {
      updateActiveCanvas((c) => ({
        ...c,
        loops: c.loops.map((loop) => {
          if (loop.id !== loopId) return loop;
          const nextMode: LoopMode = loop.mode === 'waiting' ? 'continuous' : 'waiting';
          return { ...loop, mode: nextMode };
        }),
      }));
    },
    [updateActiveCanvas],
  );

  const handleResizePoints = useCallback(
    (loopId: string, nextCount: number) => {
      const clamped = clampDivisions(nextCount);
      updateActiveCanvas((c) => {
        const target = c.loops.find((l) => l.id === loopId);
        const prevCount = target?.numPoints ?? 8;
        return {
          ...c,
          loops: c.loops.map((loop) => {
            if (loop.id === loopId) {
              return resizeLoopPoints(loop, clamped);
            }
            if (loop.parentId === loopId && loop.parentPointIndex !== null) {
              const mapped = Math.min(clamped - 1, Math.round((loop.parentPointIndex / Math.max(1, prevCount)) * clamped));
              return { ...loop, parentPointIndex: mapped };
            }
            return loop;
          }),
        };
      });
    },
    [updateActiveCanvas],
  );

  const handleDeleteBranch = useCallback(
    (loopId: string) => {
      if (!activeCanvas || activeCanvas.loops.length <= 1) return;
      const removeIds = collectSubtreeIds(activeCanvas.loops, loopId);
      const remaining = activeCanvas.loops.filter((l) => !removeIds.has(l.id));
      if (remaining.length === 0) return;

      const target = activeCanvas.loops.find((l) => l.id === loopId);
      const fallbackSelection = target?.parentId && remaining.some((l) => l.id === target.parentId)
        ? target.parentId
        : remaining[0].id;

      updateActiveCanvas((c) => ({ ...c, loops: remaining }));
      setSelectedLoopIds([fallbackSelection]);
      setAuditioningIds((prev) => prev.filter((id) => !removeIds.has(id)));
      setPlayingRootIds((prev) => prev.filter((id) => !removeIds.has(id)));
      transportEngine.setLoops(remaining);
    },
    [activeCanvas, updateActiveCanvas],
  );

  const handleFocusLoop = useCallback((loopId: string) => {
    setSelectedLoopIds([loopId]);
    setFocusRequest((prev) => ({ loopId, nonce: (prev?.nonce ?? 0) + 1 }));
  }, []);

  // Keyboard shortcuts
  useEffect(() => {
    if (!activeCanvas) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;

      if (e.code === 'Space') {
        e.preventDefault();
        handleToggleGlobalPlay();
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedLoopIds.length > 0) {
        e.preventDefault();
        for (const id of selectedLoopIds) {
          if (activeCanvas.loops.length > 1) {
            handleDeleteBranch(id);
          }
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeCanvas, handleToggleGlobalPlay, handleDeleteBranch, selectedLoopIds]);

  // Starting page: Canvas Tiles Lobby
  if (!activeCanvas) {
    return (
      <CanvasLobby
        canvases={canvases}
        onOpenCanvas={handleOpenCanvas}
        onCreateCanvas={handleCreateCanvas}
        onDuplicateCanvas={handleDuplicateCanvas}
        onDeleteCanvas={handleDeleteCanvas}
      />
    );
  }

  const loops = activeCanvas.loops;
  const primarySelectedLoop = loops.find((l) => l.id === selectedLoopIds[0]) ?? loops[0];
  const rootCount = getRootLoops(loops).length;
  const maxDepth = loops.reduce((max, loop) => Math.max(max, getLoopDepth(loops, loop.id)), 0);
  const selectedRuntime = transportEngine.getRuntime(primarySelectedLoop.id);

  return (
    <div
      className="h-screen w-screen flex flex-col overflow-hidden bg-[#101310] text-[#eaf0e5]"
      data-transport={isPlaying ? 'playing' : 'stopped'}
      data-loop-count={loops.length}
      data-root-count={rootCount}
      data-waiting-count={waitingLoopIds.length}
    >
      <TopBar
        canvasName={activeCanvas.name}
        onRenameCanvas={(name) => updateActiveCanvas((c) => ({ ...c, name }))}
        onBackToLobby={handleBackToLobby}
        onAddRootLoop={handleAddRootFromToolbar}
        loopCount={loops.length}
        rootCount={rootCount}
        maxDepth={maxDepth}
        inspectorOpen={inspectorOpen}
        onToggleInspector={() => setInspectorOpen((o) => !o)}
      />

      <main className="relative flex-1 min-h-0 flex overflow-hidden">
        <LoopCanvas
          canvasId={activeCanvas.id}
          loops={loops}
          selectedLoopIds={selectedLoopIds}
          playingRootIds={playingRootIds}
          auditioningIds={auditioningIds}
          waitingLoopIds={waitingLoopIds}
          focusRequest={focusRequest}
          resetViewNonce={resetViewNonce}
          zoomCommand={null}
          onSelectLoops={setSelectedLoopIds}
          onToggleRootPlay={handleToggleRootPlay}
          onToggleAudition={handleToggleAudition}
          onTogglePoint={handleTogglePoint}
          onSpawnChildLoop={handleSpawnChildLoop}
          onSpawnRootLoopAtCoords={handleSpawnRootLoopAtCoords}
          onToggleLoopMode={handleToggleLoopMode}
          onMoveSelectedLoops={handleMoveSelectedLoops}
          onDeleteLoop={handleDeleteBranch}
          onBeatReadout={setBeatPosition}
        />

        {inspectorOpen && isDesktop && (
          <div className="flex h-full shrink-0">
            <InspectorPanel
              loops={loops}
              selectedLoop={primarySelectedLoop}
              isRootPlaying={playingRootIds.includes(primarySelectedLoop.id)}
              isAuditioning={auditioningIds.includes(primarySelectedLoop.id)}
              isWaiting={waitingLoopIds.includes(primarySelectedLoop.id)}
              waitingPointIndex={selectedRuntime.waitingPointIndex}
              canDeleteLoop={loops.length > 1}
              onUpdateLoop={handleUpdateLoop}
              onResizePoints={handleResizePoints}
              onTogglePoint={handleTogglePoint}
              onAddChild={handleAddChildByButton}
              onFocusLoop={handleFocusLoop}
              onDeleteBranch={handleDeleteBranch}
              onToggleRootPlay={handleToggleRootPlay}
              onToggleAudition={handleToggleAudition}
            />
          </div>
        )}

        {inspectorOpen && !isDesktop && (
          <div className="fixed inset-0 z-50 flex justify-end bg-black/55 backdrop-blur-[2px]">
            <div className="w-[min(320px,92vw)] h-full shadow-2xl">
              <InspectorPanel
                loops={loops}
                selectedLoop={primarySelectedLoop}
                isRootPlaying={playingRootIds.includes(primarySelectedLoop.id)}
                isAuditioning={auditioningIds.includes(primarySelectedLoop.id)}
                isWaiting={waitingLoopIds.includes(primarySelectedLoop.id)}
                waitingPointIndex={selectedRuntime.waitingPointIndex}
                canDeleteLoop={loops.length > 1}
                onCloseMobile={() => setInspectorOpen(false)}
                onUpdateLoop={handleUpdateLoop}
                onResizePoints={handleResizePoints}
                onTogglePoint={handleTogglePoint}
                onAddChild={handleAddChildByButton}
                onFocusLoop={handleFocusLoop}
                onDeleteBranch={handleDeleteBranch}
                onToggleRootPlay={handleToggleRootPlay}
                onToggleAudition={handleToggleAudition}
              />
            </div>
          </div>
        )}
      </main>

      <TransportBar
        isPlaying={isPlaying}
        bpm={activeCanvas.bpm}
        masterVolume={activeCanvas.masterVolume}
        beatPosition={beatPosition}
        auditionCount={auditioningIds.length}
        onTogglePlay={handleToggleGlobalPlay}
        onChangeBpm={(bpm) => updateActiveCanvas((c) => ({ ...c, bpm }))}
        onChangeVolume={(masterVolume) => updateActiveCanvas((c) => ({ ...c, masterVolume }))}
      />
    </div>
  );
}
