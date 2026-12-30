import React, { useState, useEffect, useCallback, useMemo } from 'react';
import type { LoopNode, PresetId } from './types/loop';
import {
  ROOT_LOOP_ID,
  collectSubtreeIds,
  createChildLoop,
  createPresetLoops,
  createStarterLoops,
  getLoopDepth,
  getSuggestedChildPosition,
  resizeLoopPoints,
} from './utils/loopMath';
import { transportEngine } from './engine/transportEngine';
import { synthEngine } from './audio/synthEngine';
import { TopBar } from './components/TopBar';
import { LoopCanvas } from './components/LoopCanvas';
import { InspectorPanel } from './components/InspectorPanel';
import { TransportBar } from './components/TransportBar';

const STORAGE_KEY = 'loopform.studio.v3';

interface SavedSession {
  loops: LoopNode[];
  bpm: number;
  masterVolume: number;
  preset: PresetId;
}

function loadSession(): SavedSession {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<SavedSession>;
      if (Array.isArray(parsed.loops) && parsed.loops.length > 0 && parsed.loops.some((l) => l.id === ROOT_LOOP_ID)) {
        return {
          loops: parsed.loops,
          bpm: typeof parsed.bpm === 'number' && parsed.bpm >= 40 && parsed.bpm <= 240 ? parsed.bpm : 112,
          masterVolume: typeof parsed.masterVolume === 'number' ? Math.max(0, Math.min(1, parsed.masterVolume)) : 0.72,
          preset: parsed.preset ?? 'starter',
        };
      }
    }
  } catch {
    // Ignore storage read errors
  }
  return {
    loops: createStarterLoops(),
    bpm: 112,
    masterVolume: 0.72,
    preset: 'starter',
  };
}

export default function App() {
  const initial = useMemo(() => loadSession(), []);

  const [loops, setLoops] = useState<LoopNode[]>(initial.loops);
  const [selectedLoopIds, setSelectedLoopIds] = useState<string[]>([ROOT_LOOP_ID]);
  const [activePreset, setActivePreset] = useState<PresetId>(initial.preset);
  const [isPlaying, setIsPlaying] = useState(false);
  const [auditioningIds, setAuditioningIds] = useState<string[]>([]);
  const [bpm, setBpm] = useState(initial.bpm);
  const [masterVolume, setMasterVolume] = useState(initial.masterVolume);
  const [beatPosition, setBeatPosition] = useState(0);
  const [inspectorOpen, setInspectorOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true,
  );
  const [focusRequest, setFocusRequest] = useState<{ loopId: string; nonce: number } | null>(null);
  const [resetViewNonce, setResetViewNonce] = useState(0);

  useEffect(() => {
    transportEngine.setLoops(loops);
  }, [loops]);

  useEffect(() => {
    transportEngine.bpm = bpm;
  }, [bpm]);

  useEffect(() => {
    synthEngine.setMasterVolume(masterVolume);
  }, [masterVolume]);

  useEffect(() => {
    try {
      const payload: SavedSession = { loops, bpm, masterVolume, preset: activePreset };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore quota errors
    }
  }, [loops, bpm, masterVolume, activePreset]);

  const handleToggleGlobalPlay = useCallback(() => {
    const next = transportEngine.toggleGlobal();
    setIsPlaying(next);
    if (!next) setBeatPosition(0);
  }, []);

  const handleToggleAudition = useCallback((loopId: string) => {
    transportEngine.toggleAudition(loopId);
    setAuditioningIds(transportEngine.getAuditioningIds());
  }, []);

  const handleSpawnChildLoop = useCallback(
    (parentId: string, pointIndex: number, worldX: number, worldY: number) => {
      let created: LoopNode | null = null;
      setLoops((prev) => {
        const parent = prev.find((l) => l.id === parentId);
        if (!parent) return prev;
        const nextChild = createChildLoop(parent, pointIndex, worldX, worldY, prev.length);
        created = nextChild;
        return [...prev, nextChild];
      });
      if (created) {
        const node = created as LoopNode;
        setSelectedLoopIds([node.id]);
        transportEngine.setLoops([...loops, node]);
        transportEngine.pulsePointPreview(node, 0);
      }
    },
    [loops],
  );

  const handleSpawnRootChildAtCoords = useCallback((worldX: number, worldY: number) => {
    let created: LoopNode | null = null;
    setLoops((prev) => {
      const root = prev.find((l) => l.id === ROOT_LOOP_ID) ?? prev[0];
      if (!root) return prev;
      const nextChild = createChildLoop(root, 0, worldX, worldY, prev.length);
      created = nextChild;
      return [...prev, nextChild];
    });
    if (created) {
      const node = created as LoopNode;
      setSelectedLoopIds([node.id]);
      transportEngine.setLoops([...loops, node]);
      transportEngine.pulsePointPreview(node, 0);
    }
  }, [loops]);

  const handleAddChildByButton = useCallback((parentId: string) => {
    let created: LoopNode | null = null;
    setLoops((prev) => {
      const parent = prev.find((l) => l.id === parentId);
      if (!parent) return prev;

      const children = prev.filter((l) => l.parentId === parentId);
      let chosenPoint = 0;
      for (let i = 0; i < parent.numPoints; i++) {
        if (!children.some((c) => c.parentPointIndex === i)) {
          chosenPoint = i;
          break;
        }
      }
      const siblingsAtPoint = children.filter((c) => c.parentPointIndex === chosenPoint).length;
      const pos = getSuggestedChildPosition(parent, chosenPoint, siblingsAtPoint);
      const nextChild = createChildLoop(parent, chosenPoint, pos.x, pos.y, prev.length);
      created = nextChild;
      return [...prev, nextChild];
    });
    if (created) {
      const node = created as LoopNode;
      setSelectedLoopIds([node.id]);
      setFocusRequest((prev) => ({ loopId: node.id, nonce: (prev?.nonce ?? 0) + 1 }));
      transportEngine.setLoops([...loops, node]);
      transportEngine.pulsePointPreview(node, 0);
    }
  }, [loops]);

  const handleTogglePoint = useCallback((loopId: string, pointIndex: number) => {
    setLoops((prev) =>
      prev.map((loop) => {
        if (loop.id !== loopId) return loop;
        const nextActive = [...loop.activePoints];
        nextActive[pointIndex] = !nextActive[pointIndex];
        const updated = { ...loop, activePoints: nextActive };
        if (nextActive[pointIndex]) {
          transportEngine.pulsePointPreview(updated, pointIndex);
        }
        return updated;
      }),
    );
  }, []);

  const handleMoveSelectedLoops = useCallback((loopIds: string[], dx: number, dy: number) => {
    setLoops((prev) => {
      const idSet = new Set(loopIds);
      return prev.map((loop) => {
        // Base root node / origin node is never moved
        if (loop.parentId === null || loop.id === ROOT_LOOP_ID) return loop;
        if (idSet.has(loop.id)) {
          return {
            ...loop,
            x: loop.x + dx,
            y: loop.y + dy,
          };
        }
        return loop;
      });
    });
  }, []);

  const handleUpdateLoop = useCallback((loopId: string, patch: Partial<LoopNode>) => {
    setLoops((prev) =>
      prev.map((loop) => (loop.id === loopId ? { ...loop, ...patch } : loop)),
    );
  }, []);

  const handleResizePoints = useCallback((loopId: string, nextCount: number) => {
    setLoops((prev) => {
      const clamped = Math.min(16, Math.max(2, Math.round(nextCount)));
      return prev.map((loop) => {
        if (loop.id === loopId) {
          return resizeLoopPoints(loop, clamped);
        }
        if (loop.parentId === loopId && loop.parentPointIndex !== null && loop.parentPointIndex >= clamped) {
          return { ...loop, parentPointIndex: loop.parentPointIndex % clamped };
        }
        return loop;
      });
    });
  }, []);

  const handleDeleteBranch = useCallback((loopId: string) => {
    if (loopId === ROOT_LOOP_ID) return;
    setLoops((prev) => {
      const removeIds = collectSubtreeIds(prev, loopId);
      const target = prev.find((l) => l.id === loopId);
      const next = prev.filter((l) => !removeIds.has(l.id));
      setSelectedLoopIds([target?.parentId ?? ROOT_LOOP_ID]);
      return next;
    });
    setAuditioningIds((prev) => prev.filter((id) => !id.startsWith(loopId)));
  }, []);

  const handleSelectPreset = useCallback((preset: PresetId) => {
    transportEngine.stopGlobal();
    transportEngine.stopAllAuditions();
    setIsPlaying(false);
    setAuditioningIds([]);
    setBeatPosition(0);
    setActivePreset(preset);
    const nextLoops = createPresetLoops(preset);
    setLoops(nextLoops);
    setSelectedLoopIds([ROOT_LOOP_ID]);
    setResetViewNonce((n) => n + 1);
  }, []);

  const handleFocusLoop = useCallback((loopId: string) => {
    setSelectedLoopIds([loopId]);
    setFocusRequest((prev) => ({ loopId, nonce: (prev?.nonce ?? 0) + 1 }));
  }, []);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;

      if (e.code === 'Space') {
        e.preventDefault();
        handleToggleGlobalPlay();
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedLoopIds.length > 0) {
        e.preventDefault();
        for (const id of selectedLoopIds) {
          if (id !== ROOT_LOOP_ID) {
            handleDeleteBranch(id);
          }
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleToggleGlobalPlay, handleDeleteBranch, selectedLoopIds]);

  const primarySelectedLoop = useMemo(
    () => loops.find((l) => l.id === selectedLoopIds[0]) ?? loops[0],
    [loops, selectedLoopIds],
  );

  const maxDepth = useMemo(
    () => loops.reduce((max, loop) => Math.max(max, getLoopDepth(loops, loop.id)), 0),
    [loops],
  );

  return (
    <div
      className="h-screen w-screen flex flex-col overflow-hidden bg-[#101310] text-[#eaf0e5]"
      data-transport={isPlaying ? 'playing' : 'stopped'}
      data-loop-count={loops.length}
    >
      <TopBar
        activePreset={activePreset}
        onSelectPreset={handleSelectPreset}
        loopCount={loops.length}
        maxDepth={maxDepth}
        inspectorOpen={inspectorOpen}
        onToggleInspector={() => setInspectorOpen((o) => !o)}
      />

      <main className="relative flex-1 min-h-0 flex overflow-hidden">
        <LoopCanvas
          loops={loops}
          selectedLoopIds={selectedLoopIds}
          isPlaying={isPlaying}
          auditioningIds={auditioningIds}
          focusRequest={focusRequest}
          resetViewNonce={resetViewNonce}
          zoomCommand={null}
          onSelectLoops={setSelectedLoopIds}
          onToggleGlobalPlay={handleToggleGlobalPlay}
          onToggleAudition={handleToggleAudition}
          onTogglePoint={handleTogglePoint}
          onSpawnChildLoop={handleSpawnChildLoop}
          onSpawnRootChildAtCoords={handleSpawnRootChildAtCoords}
          onMoveSelectedLoops={handleMoveSelectedLoops}
          onDeleteLoop={handleDeleteBranch}
          onBeatReadout={setBeatPosition}
        />

        {inspectorOpen && (
          <div className="hidden lg:flex h-full shrink-0">
            <InspectorPanel
              loops={loops}
              selectedLoop={primarySelectedLoop}
              isGlobalPlaying={isPlaying}
              isAuditioning={auditioningIds.includes(primarySelectedLoop.id)}
              activePreset={activePreset}
              onSelectPreset={handleSelectPreset}
              onUpdateLoop={handleUpdateLoop}
              onResizePoints={handleResizePoints}
              onTogglePoint={handleTogglePoint}
              onAddChild={handleAddChildByButton}
              onFocusLoop={handleFocusLoop}
              onDeleteBranch={handleDeleteBranch}
              onToggleGlobalPlay={handleToggleGlobalPlay}
              onToggleAudition={handleToggleAudition}
            />
          </div>
        )}

        {inspectorOpen && (
          <div className="lg:hidden fixed inset-0 z-50 flex justify-end bg-black/55 backdrop-blur-[2px]">
            <div className="w-[min(320px,90vw)] h-full shadow-2xl">
              <InspectorPanel
                loops={loops}
                selectedLoop={primarySelectedLoop}
                isGlobalPlaying={isPlaying}
                isAuditioning={auditioningIds.includes(primarySelectedLoop.id)}
                activePreset={activePreset}
                onSelectPreset={handleSelectPreset}
                onCloseMobile={() => setInspectorOpen(false)}
                onUpdateLoop={handleUpdateLoop}
                onResizePoints={handleResizePoints}
                onTogglePoint={handleTogglePoint}
                onAddChild={handleAddChildByButton}
                onFocusLoop={handleFocusLoop}
                onDeleteBranch={handleDeleteBranch}
                onToggleGlobalPlay={handleToggleGlobalPlay}
                onToggleAudition={handleToggleAudition}
              />
            </div>
          </div>
        )}
      </main>

      <TransportBar
        isPlaying={isPlaying}
        bpm={bpm}
        masterVolume={masterVolume}
        beatPosition={beatPosition}
        auditionCount={auditioningIds.length}
        onTogglePlay={handleToggleGlobalPlay}
        onChangeBpm={setBpm}
        onChangeVolume={setMasterVolume}
      />
    </div>
  );
}
