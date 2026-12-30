import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import type { LoopKind, LoopMode, LoopNode, StudioCanvas, TransportStatus } from './types/loop';
import {
  clampDivisions,
  collectSubtreeIds,
  createBlankCanvas,
  createChildLoop,
  createRootLoop,
  createStarterCanvases,
  getLoopDepth,
  getNodeVisualColor,
  getRootLoops,
  getSuggestedChildPosition,
  resizeLoopPoints,
  resolveNodeCollisions,
} from './utils/loopMath';
import {
  createWorkspaceCanvas,
  deleteWorkspaceCanvas,
  duplicateWorkspaceCanvas,
  fetchWorkspaceCanvases,
  saveWorkspaceCanvas,
} from './utils/workspaceApi';
import { transportEngine } from './engine/transportEngine';
import { synthEngine } from './audio/synthEngine';
import { HoverLabelProvider } from './components/HoverLabelContext';
import { CanvasLobby } from './components/CanvasLobby';
import { TopBar } from './components/TopBar';
import { LoopCanvas } from './components/LoopCanvas';
import { InspectorPanel } from './components/InspectorPanel';
import { BottomBar } from './components/BottomBar';
import { WorkspaceModal } from './components/WorkspaceModal';

function QwnsrApp() {
  const [workspaceName, setWorkspaceName] = useState('default');
  const [canvases, setCanvases] = useState<StudioCanvas[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [activeCanvasId, setActiveCanvasId] = useState<string | null>(null);
  const [workspaceModalOpen, setWorkspaceModalOpen] = useState(false);

  const [selectedLoopIds, setSelectedLoopIds] = useState<string[]>([]);
  const [transportStatus, setTransportStatus] = useState<TransportStatus>('stopped');
  const [playingRootIds, setPlayingRootIds] = useState<string[]>([]);
  const [auditioningIds, setAuditioningIds] = useState<string[]>([]);
  const [waitingLoopIds, setWaitingLoopIds] = useState<string[]>([]);
  const [beatPosition, setBeatPosition] = useState(0);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  const [isDesktop, setIsDesktop] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true,
  );
  const [inspectorOpen, setInspectorOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true,
  );
  const [focusRequest, setFocusRequest] = useState<{ loopId: string; nonce: number } | null>(null);
  const [resetViewNonce, setResetViewNonce] = useState(0);
  const saveTimerRef = useRef<number | null>(null);

  const reloadFromWorkspace = useCallback(async (keepActive = false) => {
    try {
      const data = await fetchWorkspaceCanvases();
      setWorkspaceName(data.workspaceName);
      setCanvases(data.canvases);

      if (typeof window !== 'undefined' && !loaded) {
        const params = new URLSearchParams(window.location.search);
        const requested = params.get('canvas');
        if (requested) {
          const match = data.canvases.find((c) => c.id === requested || c.folderName === requested);
          if (match) {
            setActiveCanvasId(match.id);
            setSelectedLoopIds(match.loops[0] ? [match.loops[0].id] : []);
          }
        } else if (params.get('autostart') === '1' && data.canvases[0]) {
          setActiveCanvasId(data.canvases[0].id);
          setSelectedLoopIds(data.canvases[0].loops[0] ? [data.canvases[0].loops[0].id] : []);
        }
      } else if (!keepActive) {
        setActiveCanvasId(null);
      }
    } catch {
      const fallback = createStarterCanvases();
      setCanvases(fallback);
    } finally {
      setLoaded(true);
    }
  }, [loaded]);

  useEffect(() => {
    void reloadFromWorkspace(false);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(min-width: 1024px)');
    const onChange = (e: MediaQueryListEvent) => setIsDesktop(e.matches);
    setIsDesktop(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const activeCanvas = useMemo(
    () => (activeCanvasId ? canvases.find((c) => c.id === activeCanvasId) ?? null : null),
    [canvases, activeCanvasId],
  );

  // Sync transport & audio engine with active canvas and preload audio samples
  useEffect(() => {
    if (!activeCanvas) return;
    transportEngine.folderName = activeCanvas.folderName;
    transportEngine.setLoops(activeCanvas.loops);
    transportEngine.bpm = activeCanvas.bpm;
    synthEngine.setMasterVolume(activeCanvas.masterVolume);

    for (const loop of activeCanvas.loops) {
      if (loop.kind === 'audio' && loop.audio?.assetPath) {
        void synthEngine.loadAudioAsset(activeCanvas.folderName, loop.audio.assetPath);
      }
    }
  }, [activeCanvas]);

  // Debounced persistence of active canvas back to its folder's canvas.yaml
  const scheduleCanvasSave = useCallback((canvas: StudioCanvas) => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = window.setTimeout(() => {
      void saveWorkspaceCanvas(canvas).catch((err) => {
        console.warn('Could not save canvas.yaml:', err);
      });
    }, 280);
  }, []);

  // Poll waiting loop ids lightly while transport plays
  useEffect(() => {
    if (!activeCanvas || transportStatus !== 'playing') {
      if (transportStatus === 'stopped') setWaitingLoopIds([]);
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
  }, [activeCanvas, transportStatus]);

  const stopAllAudio = useCallback(() => {
    transportEngine.stopGlobal();
    transportEngine.stopAllAuditions();
    setTransportStatus('stopped');
    setPlayingRootIds([]);
    setAuditioningIds([]);
    setWaitingLoopIds([]);
    setBeatPosition(0);
    setElapsedSeconds(0);
  }, []);

  const updateActiveCanvas = useCallback(
    (updater: (canvas: StudioCanvas) => StudioCanvas) => {
      if (!activeCanvasId) return;
      setCanvases((prev) =>
        prev.map((c) => {
          if (c.id !== activeCanvasId) return c;
          const next = { ...updater(c), updatedAt: Date.now() };
          scheduleCanvasSave(next);
          return next;
        }),
      );
    },
    [activeCanvasId, scheduleCanvasSave],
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

  const handleCreateCanvas = useCallback(async () => {
    stopAllAudio();
    const draft = createBlankCanvas(`Canvas ${canvases.length + 1}`);
    try {
      const res = await createWorkspaceCanvas(draft);
      setCanvases((prev) => [res.canvas, ...prev]);
      setActiveCanvasId(res.canvas.id);
      setSelectedLoopIds(res.canvas.loops[0] ? [res.canvas.loops[0].id] : []);
      setResetViewNonce((n) => n + 1);
    } catch {
      setCanvases((prev) => [draft, ...prev]);
      setActiveCanvasId(draft.id);
      setSelectedLoopIds(draft.loops[0] ? [draft.loops[0].id] : []);
      setResetViewNonce((n) => n + 1);
    }
  }, [canvases.length, stopAllAudio]);

  const handleDuplicateCanvas = useCallback(async (folderName: string) => {
    try {
      const res = await duplicateWorkspaceCanvas(folderName);
      setCanvases((prev) => [res.canvas, ...prev]);
    } catch {
      // Ignore duplicate error
    }
  }, []);

  const handleDeleteCanvas = useCallback(
    async (folderName: string) => {
      const target = canvases.find((c) => c.folderName === folderName);
      if (canvases.length <= 1 || !target) return;
      try {
        await deleteWorkspaceCanvas(folderName);
      } catch {
        // Ignore delete error
      }
      setCanvases((prev) => prev.filter((c) => c.folderName !== folderName));
      if (activeCanvasId === target.id) {
        stopAllAudio();
        setActiveCanvasId(null);
      }
    },
    [canvases, activeCanvasId, stopAllAudio],
  );

  const handleBackToLobby = useCallback(() => {
    stopAllAudio();
    setActiveCanvasId(null);
  }, [stopAllAudio]);

  // Transport actions: Play / Pause / Stop
  const handlePlay = useCallback(() => {
    if (transportEngine.status === 'paused') {
      transportEngine.resumeGlobal();
    } else if (transportEngine.status === 'stopped') {
      transportEngine.startGlobal();
    }
    setTransportStatus(transportEngine.status);
    setPlayingRootIds(transportEngine.getPlayingRootIds());
    setWaitingLoopIds(transportEngine.getWaitingLoopIds());
  }, []);

  const handlePause = useCallback(() => {
    transportEngine.pauseGlobal();
    setTransportStatus(transportEngine.status);
  }, []);

  const handleStop = useCallback(() => {
    transportEngine.stopGlobal();
    setTransportStatus('stopped');
    setPlayingRootIds([]);
    setWaitingLoopIds([]);
    setBeatPosition(0);
    setElapsedSeconds(0);
  }, []);

  const handleToggleRootPlay = useCallback((rootId: string) => {
    transportEngine.toggleRoot(rootId);
    const roots = transportEngine.getPlayingRootIds();
    setPlayingRootIds(roots);
    setTransportStatus(transportEngine.status);
    setWaitingLoopIds(transportEngine.getWaitingLoopIds());
  }, []);

  const handleToggleAudition = useCallback((loopId: string) => {
    transportEngine.toggleAudition(loopId);
    setAuditioningIds(transportEngine.getAuditioningIds());
  }, []);

  // Node editing actions
  const handleSpawnChildLoop = useCallback(
    (
      parentId: string,
      pointIndex: number,
      worldX: number,
      worldY: number,
      mode: LoopMode = 'continuous',
      kind: LoopKind = 'loop',
    ) => {
      if (!activeCanvas) return;
      const parent = activeCanvas.loops.find((l) => l.id === parentId);
      if (!parent) return;
      const nextChild = createChildLoop(parent, pointIndex, worldX, worldY, activeCanvas.loops.length, mode, kind);
      const nextLoops = resolveNodeCollisions([...activeCanvas.loops, nextChild], new Set([parentId]));
      updateActiveCanvas((c) => ({ ...c, loops: nextLoops }));
      setSelectedLoopIds([nextChild.id]);
      transportEngine.setLoops(nextLoops);
      transportEngine.pulsePointPreview(nextChild, 0);
    },
    [activeCanvas, updateActiveCanvas],
  );

  const handleSpawnRootLoopAtCoords = useCallback(
    (worldX: number, worldY: number, mode: LoopMode = 'continuous', kind: LoopKind = 'loop') => {
      if (!activeCanvas) return;
      const rootCount = getRootLoops(activeCanvas.loops).length;
      const newRoot = createRootLoop(worldX, worldY, rootCount, mode, kind, undefined, false);
      const nextLoops = resolveNodeCollisions([...activeCanvas.loops, newRoot], new Set([newRoot.id]));
      updateActiveCanvas((c) => ({ ...c, loops: nextLoops }));
      setSelectedLoopIds([newRoot.id]);
      transportEngine.setLoops(nextLoops);
      transportEngine.pulsePointPreview(newRoot, 0);
    },
    [activeCanvas, updateActiveCanvas],
  );

  const handleAddChildByButton = useCallback(
    (parentId: string, mode: LoopMode = 'continuous', kind: LoopKind = 'loop') => {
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
      handleSpawnChildLoop(parentId, chosenPoint, pos.x, pos.y, mode, kind);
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
      if (loopIds.length === 0 || (dx === 0 && dy === 0)) return;
      const idSet = new Set(loopIds);
      updateActiveCanvas((c) => {
        const translated = c.loops.map((loop) =>
          idSet.has(loop.id) ? { ...loop, x: loop.x + dx, y: loop.y + dy } : loop,
        );
        return { ...c, loops: resolveNodeCollisions(translated, idSet, 24) };
      });
    },
    [updateActiveCanvas],
  );

  const handleUpdateLoop = useCallback(
    (loopId: string, patch: Partial<LoopNode>) => {
      updateActiveCanvas((c) => {
        const updated = c.loops.map((loop) => {
          if (loop.id !== loopId) return loop;
          const nextMode = patch.mode ?? loop.mode;
          const nextKind = patch.kind ?? loop.kind;
          return {
            ...loop,
            ...patch,
            mode: nextMode,
            kind: nextKind,
            color: getNodeVisualColor(nextMode, nextKind),
          };
        });
        const loops = patch.mode ? resolveNodeCollisions(updated, new Set([loopId]), 20) : updated;
        return { ...c, loops };
      });
    },
    [updateActiveCanvas],
  );

  const handleToggleLoopMode = useCallback(
    (loopId: string) => {
      updateActiveCanvas((c) => {
        const updated = c.loops.map((loop) => {
          if (loop.id !== loopId) return loop;
          const nextMode: LoopMode = loop.mode === 'waiting' ? 'continuous' : 'waiting';
          return { ...loop, mode: nextMode, color: getNodeVisualColor(nextMode, loop.kind) };
        });
        return { ...c, loops: resolveNodeCollisions(updated, new Set([loopId]), 20) };
      });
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
            if (loop.id === loopId) return resizeLoopPoints(loop, clamped);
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
      const fallbackSelection =
        target?.parentId && remaining.some((l) => l.id === target.parentId)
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
        if (transportEngine.status === 'playing') {
          handlePause();
        } else {
          handlePlay();
        }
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
  }, [activeCanvas, handlePlay, handlePause, handleDeleteBranch, selectedLoopIds]);

  if (!loaded) {
    return (
      <div className="h-screen w-screen bg-[#101310] text-[#8d9a87] flex items-center justify-center font-mono text-xs">
        Qwnsr
      </div>
    );
  }

  return (
    <>
      {!activeCanvas ? (
        <CanvasLobby
          workspaceName={workspaceName}
          canvases={canvases}
          onOpenCanvas={handleOpenCanvas}
          onCreateCanvas={() => void handleCreateCanvas()}
          onDuplicateCanvas={(folderName) => void handleDuplicateCanvas(folderName)}
          onDeleteCanvas={(folderName) => void handleDeleteCanvas(folderName)}
          onOpenWorkspace={() => setWorkspaceModalOpen(true)}
        />
      ) : (
        <div
          className="h-screen w-screen flex flex-col overflow-hidden bg-[#101310] text-[#eaf0e5]"
          data-transport={transportStatus}
          data-loop-count={activeCanvas.loops.length}
          data-waiting-count={waitingLoopIds.length}
        >
          <TopBar
            canvasName={activeCanvas.name}
            folderName={activeCanvas.folderName}
            onRenameCanvas={(name) => updateActiveCanvas((c) => ({ ...c, name }))}
            onBackToLobby={handleBackToLobby}
            onOpenWorkspace={() => setWorkspaceModalOpen(true)}
            loopCount={activeCanvas.loops.length}
            rootCount={getRootLoops(activeCanvas.loops).length}
            maxDepth={activeCanvas.loops.reduce(
              (max, loop) => Math.max(max, getLoopDepth(activeCanvas.loops, loop.id)),
              0,
            )}
            inspectorOpen={inspectorOpen}
            onToggleInspector={() => setInspectorOpen((o) => !o)}
          />

          <main className="relative flex-1 min-h-0 flex overflow-hidden">
            <LoopCanvas
              canvasId={activeCanvas.id}
              bpm={activeCanvas.bpm}
              loops={activeCanvas.loops}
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
              onTransportReadout={(beats, secs) => {
                setBeatPosition(beats);
                setElapsedSeconds(secs);
              }}
            />

            {inspectorOpen && isDesktop && (() => {
              const primary = activeCanvas.loops.find((l) => l.id === selectedLoopIds[0]) ?? activeCanvas.loops[0];
              if (!primary) return null;
              const selectedRuntime = transportEngine.getRuntime(primary.id);
              return (
                <div className="flex h-full shrink-0">
                  <InspectorPanel
                    folderName={activeCanvas.folderName}
                    bpm={activeCanvas.bpm}
                    loops={activeCanvas.loops}
                    selectedLoop={primary}
                    isRootPlaying={playingRootIds.includes(primary.id)}
                    isAuditioning={auditioningIds.includes(primary.id)}
                    isWaiting={waitingLoopIds.includes(primary.id)}
                    waitingPointIndex={selectedRuntime.waitingPointIndex}
                    canDeleteLoop={activeCanvas.loops.length > 1}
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
              );
            })()}

            {inspectorOpen && !isDesktop && (() => {
              const primary = activeCanvas.loops.find((l) => l.id === selectedLoopIds[0]) ?? activeCanvas.loops[0];
              if (!primary) return null;
              const selectedRuntime = transportEngine.getRuntime(primary.id);
              return (
                <div className="fixed inset-0 z-50 flex justify-end bg-black/55 backdrop-blur-[2px]">
                  <div className="w-[min(320px,92vw)] h-full shadow-2xl">
                    <InspectorPanel
                      folderName={activeCanvas.folderName}
                      bpm={activeCanvas.bpm}
                      loops={activeCanvas.loops}
                      selectedLoop={primary}
                      isRootPlaying={playingRootIds.includes(primary.id)}
                      isAuditioning={auditioningIds.includes(primary.id)}
                      isWaiting={waitingLoopIds.includes(primary.id)}
                      waitingPointIndex={selectedRuntime.waitingPointIndex}
                      canDeleteLoop={activeCanvas.loops.length > 1}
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
              );
            })()}
          </main>

          <BottomBar
            mode="canvas"
            transportStatus={transportStatus}
            bpm={activeCanvas.bpm}
            masterVolume={activeCanvas.masterVolume}
            beatPosition={beatPosition}
            elapsedSeconds={elapsedSeconds}
            onPlay={handlePlay}
            onPause={handlePause}
            onStop={handleStop}
            onChangeBpm={(bpm) => updateActiveCanvas((c) => ({ ...c, bpm }))}
            onChangeVolume={(masterVolume) => updateActiveCanvas((c) => ({ ...c, masterVolume }))}
          />
        </div>
      )}

      <WorkspaceModal
        open={workspaceModalOpen}
        activeCanvas={activeCanvas}
        onClose={() => setWorkspaceModalOpen(false)}
        onWorkspaceChanged={() => {
          stopAllAudio();
          void reloadFromWorkspace(false);
        }}
      />
    </>
  );
}

export default function App() {
  return (
    <HoverLabelProvider>
      <QwnsrApp />
    </HoverLabelProvider>
  );
}
