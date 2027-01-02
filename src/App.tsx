import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { formatMidiNoteName, normalizeButtonData } from './engine/buttonNode';
import type {
  AudioLoopData,
  CurvePoint,
  FxType,
  LaunchQuantization,
  LoopKind,
  LoopMode,
  LoopNode,
  MetronomeConfig,
  MidiLoopData,
  MidiMapping,
  MidiMappingTarget,
  NonLoopKind,
  StudioCanvas,
  TimeSignature,
  TransportStatus,
} from './types/loop';
import {
  clampDivisions,
  collectSubtreeIds,
  createBlankCanvas,
  createChildLoop,
  createNonLoopNode,
  createRootLoop,
  createStarterCanvases,
  findNonOverlappingPosition,
  getLoopDepth,
  getNodeVisualColor,
  getRootLoops,
  getSuggestedChildPosition,
  getUniqueNodeName,
  resizeLoopPoints,
  resolveNodeCollisions,
} from './utils/loopMath';
import {
  applyNodeResize,
  computeProximityBeams,
  gainToRadius,
  getNodeRadiusBounds,
  isNonLoopKind,
} from './utils/proximityMath';
import {
  DEFAULT_METRONOME,
  applySceneSnapshot,
  captureSceneSnapshot,
  clampBpm,
  formatMidiTargetLabel,
  matchMidiMappings,
} from './utils/dawMath';
import {
  createHistory,
  pushHistory,
  reconcileSelectionAfterLoopsChange,
  redoHistory,
  resetHistory,
  undoHistory,
  type HistoryStack,
} from './utils/historyStack';
import { serializeCanvasToYaml } from './utils/canvasYaml';
import {
  createWorkspaceCanvas,
  deleteWorkspaceCanvas,
  duplicateWorkspaceCanvas,
  fetchWorkspaceCanvases,
  saveWorkspaceCanvas,
} from './utils/workspaceApi';
import { transportEngine, type BufferCommitEvent } from './engine/transportEngine';
import { synthEngine } from './audio/synthEngine';
import { hardwareIoEngine } from './audio/hardwareIoEngine';
import type { LibraryClipEntry, LibraryClipKind } from './types/hardware';
import { parseMidiFile } from './utils/midiCodec';
import { fetchCurveClip, getCanvasAssetUrl } from './utils/workspaceApi';
import { AssetLibraryModal } from './components/AssetLibraryModal';
import { encodeWavPcm16, extractWaveformPeaks } from './utils/wavCodec';
import { HoverLabelProvider } from './components/HoverLabelContext';
import { CanvasLobby } from './components/CanvasLobby';
import { TopBar } from './components/TopBar';
import { LoopCanvas } from './components/LoopCanvas';
import { InspectorPanel } from './components/InspectorPanel';
import { BottomBar } from './components/BottomBar';
import { WorkspaceModal } from './components/WorkspaceModal';
import { HardwareIoPanel } from './components/HardwareIoPanel';
import { LibrariesPanel } from './components/LibrariesPanel';
import { ToastHost, type ToastItem } from './components/ToastHost';
import { ShortcutsModal } from './components/ShortcutsModal';
import { PerformanceDrawer } from './components/PerformanceDrawer';
import { useViewportLayout } from './utils/useViewportLayout';

function cloneNodeDeep(node: LoopNode): LoopNode {
  return JSON.parse(JSON.stringify(node)) as LoopNode;
}

function isEditableEventTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return true;
  if (el.isContentEditable) return true;
  return false;
}

function QwnsrApp() {
  const [workspaceName, setWorkspaceName] = useState('default');
  const [canvases, setCanvases] = useState<StudioCanvas[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [activeCanvasId, setActiveCanvasId] = useState<string | null>(null);
  const [workspaceModalOpen, setWorkspaceModalOpen] = useState(false);
  const [hardwareIoOpen, setHardwareIoOpen] = useState(false);
  const [librariesOpen, setLibrariesOpen] = useState(false);
  const [librariesTab, setLibrariesTab] = useState<LibraryClipKind>('audio');
  const [performanceOpen, setPerformanceOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);

  const [selectedLoopIds, setSelectedLoopIds] = useState<string[]>([]);
  const [transportStatus, setTransportStatus] = useState<TransportStatus>('stopped');
  const [playingRootIds, setPlayingRootIds] = useState<string[]>([]);
  const [auditioningIds, setAuditioningIds] = useState<string[]>([]);
  const [waitingLoopIds, setWaitingLoopIds] = useState<string[]>([]);
  const [receivingInputIds, setReceivingInputIds] = useState<string[]>([]);
  const [beatPosition, setBeatPosition] = useState(0);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [countInBeatsRemaining, setCountInBeatsRemaining] = useState(0);
  const [metronomeFlash, setMetronomeFlash] = useState<'accent' | 'beat' | null>(null);
  const [activeSceneId, setActiveSceneId] = useState<string | null>(null);
  const [learningTarget, setLearningTarget] = useState<MidiMappingTarget | null>(null);
  const [midiLearnButtonNodeId, setMidiLearnButtonNodeId] = useState<string | null>(null);
  const midiLearnButtonNodeIdRef = useRef<string | null>(null);
  midiLearnButtonNodeIdRef.current = midiLearnButtonNodeId;
  const [isExportingWav, setIsExportingWav] = useState(false);
  const [confirmDeleteNodeId, setConfirmDeleteNodeId] = useState<string | null>(null);

  const layout = useViewportLayout();
  const [autoInspectorOnNodeClick, setAutoInspectorOnNodeClick] = useState(true);
  const [inspectorOpen, setInspectorOpen] = useState(() =>
    typeof window === 'undefined' ? true : window.innerWidth >= 1024 && window.innerHeight >= 620,
  );
  const [assetBrowserLoopId, setAssetBrowserLoopId] = useState<string | null>(null);
  const [focusRequest, setFocusRequest] = useState<{ loopId: string; nonce: number } | null>(null);
  const [resetViewNonce, setResetViewNonce] = useState(0);
  const [zoomCommand, setZoomCommand] = useState<{
    type: 'fit' | 'reset' | 'in' | 'out';
    nonce: number;
  } | null>(null);
  const [recentlyAddedId, setRecentlyAddedId] = useState<string | null>(null);
  const [lastSavedAt, setLastSavedAt] = useState<number | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const historyRef = useRef<HistoryStack<StudioCanvas> | null>(null);
  const [historyVersion, setHistoryVersion] = useState(0);
  const clipboardRef = useRef<LoopNode[]>([]);
  const saveTimerRef = useRef<number | null>(null);
  const pendingSaveCanvasRef = useRef<StudioCanvas | null>(null);
  const flashTimerRef = useRef<number | null>(null);
  const recentTimerRef = useRef<number | null>(null);
  const toastSeqRef = useRef(1);
  const activeCanvasRef = useRef<StudioCanvas | null>(null);

  const pushToast = useCallback((message: string, tone: ToastItem['tone'] = 'info') => {
    const id = toastSeqRef.current++;
    setToasts((prev) => [...prev.slice(-3), { id, message, tone }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 2600);
  }, []);

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const markRecentlyAdded = useCallback((nodeId: string) => {
    if (recentTimerRef.current !== null) {
      window.clearTimeout(recentTimerRef.current);
    }
    setRecentlyAddedId(nodeId);
    recentTimerRef.current = window.setTimeout(() => {
      setRecentlyAddedId((cur) => (cur === nodeId ? null : cur));
    }, 1800);
  }, []);

  const persistCanvasNow = useCallback((canvas: StudioCanvas) => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    pendingSaveCanvasRef.current = null;
    return saveWorkspaceCanvas(canvas)
      .then(() => {
        setLastSavedAt(Date.now());
      })
      .catch((err) => {
        console.warn('Could not save canvas.yaml:', err);
      });
  }, []);

  const flushPendingSave = useCallback(() => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const pending = pendingSaveCanvasRef.current;
    if (pending) {
      pendingSaveCanvasRef.current = null;
      void saveWorkspaceCanvas(pending)
        .then(() => {
          setLastSavedAt(Date.now());
        })
        .catch((err) => {
          console.warn('Could not flush canvas.yaml:', err);
        });
    }
  }, []);

  const scheduleCanvasSave = useCallback(
    (canvas: StudioCanvas, immediate = false) => {
      if (immediate) {
        void persistCanvasNow(canvas);
        return;
      }
      pendingSaveCanvasRef.current = canvas;
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
      saveTimerRef.current = window.setTimeout(() => {
        const toSave = pendingSaveCanvasRef.current ?? canvas;
        pendingSaveCanvasRef.current = null;
        saveTimerRef.current = null;
        void saveWorkspaceCanvas(toSave)
          .then(() => {
            setLastSavedAt(Date.now());
          })
          .catch((err) => {
            console.warn('Could not save canvas.yaml:', err);
          });
      }, 220);
    },
    [persistCanvasNow],
  );

  // Flush any pending save on page unload / hide
  useEffect(() => {
    const onBeforeUnload = () => {
      const pending = pendingSaveCanvasRef.current;
      if (pending) {
        pendingSaveCanvasRef.current = null;
        try {
          const url = `/api/workspace/canvases/${encodeURIComponent(pending.folderName)}`;
          const body = JSON.stringify({ canvas: pending });
          void fetch(url, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body,
            keepalive: true,
          });
        } catch {
          // ignore
        }
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    window.addEventListener('pagehide', onBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      window.removeEventListener('pagehide', onBeforeUnload);
    };
  }, []);

  const reloadFromWorkspace = useCallback(
    async (keepActive = false) => {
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
              historyRef.current = createHistory(match);
              setHistoryVersion((v) => v + 1);
              setSelectedLoopIds(match.loops[0] ? [match.loops[0].id] : []);
            }
          } else if (params.get('autostart') === '1' && data.canvases[0]) {
            const first = data.canvases[0];
            setActiveCanvasId(first.id);
            historyRef.current = createHistory(first);
            setHistoryVersion((v) => v + 1);
            setSelectedLoopIds(first.loops[0] ? [first.loops[0].id] : []);
          }
        } else if (!keepActive) {
          setActiveCanvasId(null);
          historyRef.current = null;
          setHistoryVersion((v) => v + 1);
        }
      } catch {
        const fallback = createStarterCanvases();
        setCanvases(fallback);
      } finally {
        setLoaded(true);
      }
    },
    [loaded],
  );

  useEffect(() => {
    void reloadFromWorkspace(false);
    void hardwareIoEngine.initialize();
  }, []);

  const activeCanvas = useMemo(
    () => (activeCanvasId ? canvases.find((c) => c.id === activeCanvasId) ?? null : null),
    [canvases, activeCanvasId],
  );
  activeCanvasRef.current = activeCanvas;

  // Keep history stack initialized when switching active canvas
  useEffect(() => {
    if (!activeCanvas) {
      historyRef.current = null;
      return;
    }
    if (!historyRef.current || historyRef.current.present.id !== activeCanvas.id) {
      historyRef.current = createHistory(activeCanvas);
      setHistoryVersion((v) => v + 1);
    }
  }, [activeCanvas?.id]);

  // Wire metronome beat flash callback
  useEffect(() => {
    const handler = (_beatInBar: number, isAccent: boolean) => {
      setMetronomeFlash(isAccent ? 'accent' : 'beat');
      if (flashTimerRef.current !== null) {
        window.clearTimeout(flashTimerRef.current);
      }
      flashTimerRef.current = window.setTimeout(() => {
        setMetronomeFlash(null);
      }, 130);
    };
    transportEngine.onMetronomeBeat = handler;
    return () => {
      if (transportEngine.onMetronomeBeat === handler) {
        transportEngine.onMetronomeBeat = null;
      }
    };
  }, []);

  // Sync transport & audio engine with active canvas and preload audio samples
  useEffect(() => {
    if (!activeCanvas) return;
    transportEngine.folderName = activeCanvas.folderName;
    transportEngine.setLoops(activeCanvas.loops);
    transportEngine.setTriggerConnections(activeCanvas.triggerConnections ?? []);
    transportEngine.setDataConnections(activeCanvas.dataConnections ?? []);
    transportEngine.bpm = clampBpm(activeCanvas.bpm);
    transportEngine.setDawSettings({
      timeSignature: activeCanvas.timeSignature ?? '4/4',
      swing: activeCanvas.swing ?? 0,
      launchQuantization: activeCanvas.launchQuantization ?? 'bar',
      crossfader: activeCanvas.crossfader ?? 0.5,
      metronome: activeCanvas.metronome ?? DEFAULT_METRONOME,
    });
    synthEngine.setMasterVolume(activeCanvas.masterVolume);

    for (const loop of activeCanvas.loops) {
      if (loop.kind === 'audio' && loop.audio?.assetPath) {
        void synthEngine.loadAudioAsset(activeCanvas.folderName, loop.audio.assetPath);
      }
    }
  }, [activeCanvas]);

  const syncTransportSnapshots = useCallback(() => {
    const nextWaiting = transportEngine.getWaitingLoopIds();
    setWaitingLoopIds((prev) =>
      prev.length === nextWaiting.length && prev.every((id, i) => id === nextWaiting[i])
        ? prev
        : nextWaiting,
    );
    const nextReceiving = transportEngine.getReceivingInputIds();
    setReceivingInputIds((prev) =>
      prev.length === nextReceiving.length && prev.every((id, i) => id === nextReceiving[i])
        ? prev
        : nextReceiving,
    );
    const nextRoots = transportEngine.getPlayingRootIds();
    setPlayingRootIds((prev) =>
      prev.length === nextRoots.length && prev.every((id, i) => id === nextRoots[i])
        ? prev
        : nextRoots,
    );
    const nextAuditioning = transportEngine.getAuditioningIds();
    setAuditioningIds((prev) =>
      prev.length === nextAuditioning.length && prev.every((id, i) => id === nextAuditioning[i])
        ? prev
        : nextAuditioning,
    );
    const nextStatus = transportEngine.status;
    setTransportStatus((prev) => (prev === nextStatus ? prev : nextStatus));
    const nextCountIn = transportEngine.countInBeatsRemaining;
    setCountInBeatsRemaining((prev) => (Math.abs(prev - nextCountIn) < 0.05 ? prev : nextCountIn));
  }, []);

  // Poll transport state lightly while active so button states never drift
  useEffect(() => {
    if (!activeCanvas) {
      setWaitingLoopIds([]);
      setReceivingInputIds([]);
      setPlayingRootIds([]);
      setAuditioningIds([]);
      setCountInBeatsRemaining(0);
      return;
    }
    syncTransportSnapshots();
    const timer = window.setInterval(syncTransportSnapshots, 100);
    return () => window.clearInterval(timer);
  }, [activeCanvas, syncTransportSnapshots]);

  const stopAllAudio = useCallback(() => {
    transportEngine.stopGlobal();
    transportEngine.stopAllAuditions();
    setTransportStatus('stopped');
    setPlayingRootIds([]);
    setAuditioningIds([]);
    setWaitingLoopIds([]);
    setBeatPosition(0);
    setElapsedSeconds(0);
    setCountInBeatsRemaining(0);
  }, []);

  const updateActiveCanvas = useCallback(
    (
      updater: (canvas: StudioCanvas) => StudioCanvas,
      options?: {
        immediate?: boolean;
        history?: boolean;
        coalesceKey?: string;
      },
    ) => {
      const id = activeCanvasId;
      if (!id) return;
      const shouldRecordHistory = options?.history !== false;
      setCanvases((prev) =>
        prev.map((c) => {
          if (c.id !== id) return c;
          const next = { ...updater(c), updatedAt: Date.now() };
          if (shouldRecordHistory) {
            const stack = historyRef.current ?? createHistory(c);
            historyRef.current = pushHistory(stack, next, options?.coalesceKey ? { coalesceKey: options.coalesceKey } : undefined);
            setHistoryVersion((v) => v + 1);
          }
          scheduleCanvasSave(next, Boolean(options?.immediate));
          return next;
        }),
      );
    },
    [activeCanvasId, scheduleCanvasSave],
  );

  // Undo / Redo handlers
  const canUndo = useMemo(
    () => Boolean(historyRef.current && historyRef.current.past.length > 0),
    [historyVersion],
  );
  const canRedo = useMemo(
    () => Boolean(historyRef.current && historyRef.current.future.length > 0),
    [historyVersion],
  );

  const handleUndo = useCallback(() => {
    const stack = historyRef.current;
    if (!stack || stack.past.length === 0) return;
    const prevLoops = stack.present.loops;
    const nextStack = undoHistory(stack);
    historyRef.current = nextStack;
    setHistoryVersion((v) => v + 1);
    const restored = { ...nextStack.present, updatedAt: Date.now() };
    setCanvases((prev) => prev.map((c) => (c.id === restored.id ? restored : c)));
    transportEngine.setLoops(restored.loops);
    transportEngine.bpm = clampBpm(restored.bpm);

    const reconciled = reconcileSelectionAfterLoopsChange(
      prevLoops,
      restored.loops,
      selectedLoopIds,
      'undo',
    );
    setSelectedLoopIds(reconciled.selectedIds);
    if (reconciled.shouldCloseInspector) {
      setInspectorOpen(false);
    }
    setConfirmDeleteNodeId((prev) =>
      prev && !restored.loops.some((l) => l.id === prev) ? null : prev,
    );

    scheduleCanvasSave(restored, true);
    pushToast('Undid last change', 'info');
  }, [selectedLoopIds, scheduleCanvasSave, pushToast]);

  const handleRedo = useCallback(() => {
    const stack = historyRef.current;
    if (!stack || stack.future.length === 0) return;
    const prevLoops = stack.present.loops;
    const nextStack = redoHistory(stack);
    historyRef.current = nextStack;
    setHistoryVersion((v) => v + 1);
    const restored = { ...nextStack.present, updatedAt: Date.now() };
    setCanvases((prev) => prev.map((c) => (c.id === restored.id ? restored : c)));
    transportEngine.setLoops(restored.loops);
    transportEngine.bpm = clampBpm(restored.bpm);

    const reconciled = reconcileSelectionAfterLoopsChange(
      prevLoops,
      restored.loops,
      selectedLoopIds,
      'redo',
    );
    setSelectedLoopIds(reconciled.selectedIds);
    if (reconciled.shouldCloseInspector) {
      setInspectorOpen(false);
    }
    setConfirmDeleteNodeId((prev) =>
      prev && !restored.loops.some((l) => l.id === prev) ? null : prev,
    );

    scheduleCanvasSave(restored, true);
    pushToast('Redid change', 'info');
  }, [selectedLoopIds, scheduleCanvasSave, pushToast]);

  // Apply scene snapshot immediately (called either directly or via quantized scheduler)
  const applySceneById = useCallback(
    (sceneId: string) => {
      const current = activeCanvasRef.current;
      if (!current) return;
      const scene = (current.scenes ?? []).find((s) => s.id === sceneId);
      if (!scene) return;
      updateActiveCanvas(
        (c) => {
          const applied = applySceneSnapshot(c, scene);
          transportEngine.setLoops(applied.loops);
          return applied;
        },
        { immediate: true },
      );
      setActiveSceneId(scene.id);
      pushToast(`Scene: ${scene.name}`, 'success');
    },
    [updateActiveCanvas, pushToast],
  );

  // Wire scene launch & follow action callbacks on transportEngine
  useEffect(() => {
    transportEngine.setSceneLaunchHandler((sceneId) => {
      applySceneById(sceneId);
    });
    const followHandler = (loop: LoopNode, action: 'stop' | 'playNext' | 'randomScene') => {
      const current = activeCanvasRef.current;
      if (!current) return;
      const loopId = loop.id;
      if (action === 'stop') {
        transportEngine.toggleRoot(loopId);
        syncTransportSnapshots();
      } else if (action === 'playNext') {
        const roots = getRootLoops(current.loops.filter((l) => !isNonLoopKind(l.kind)));
        if (roots.length === 0) return;
        const idx = roots.findIndex((r) => r.id === loopId);
        const nextRoot = roots[(idx + 1) % roots.length];
        if (transportEngine.getPlayingRootIds().includes(loopId)) {
          transportEngine.toggleRoot(loopId);
        }
        if (nextRoot && !transportEngine.getPlayingRootIds().includes(nextRoot.id)) {
          transportEngine.toggleRoot(nextRoot.id);
        }
        syncTransportSnapshots();
      } else if (action === 'randomScene') {
        const scenes = current.scenes ?? [];
        if (scenes.length === 0) return;
        const pick = scenes[Math.floor(Math.random() * scenes.length)];
        if (pick) applySceneById(pick.id);
      }
    };
    transportEngine.onFollowAction = followHandler;
    return () => {
      transportEngine.setSceneLaunchHandler(null);
      if (transportEngine.onFollowAction === followHandler) {
        transportEngine.onFollowAction = null;
      }
    };
  }, [applySceneById, syncTransportSnapshots]);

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
    setCountInBeatsRemaining(0);
  }, []);

  const handleToggleRootPlay = useCallback(
    (rootId: string) => {
      transportEngine.queueToggleRoot(rootId);
      syncTransportSnapshots();
    },
    [syncTransportSnapshots],
  );

  const handleToggleAudition = useCallback((loopId: string) => {
    transportEngine.toggleAudition(loopId);
    setAuditioningIds(transportEngine.getAuditioningIds());
  }, []);

  const handlePunchInRecord = useCallback(
    (loopId: string) => {
      updateActiveCanvas((c) => ({
        ...c,
        loops: c.loops.map((l) => (l.id === loopId ? { ...l, recordArm: true } : l)),
      }));
      transportEngine.queuePunchInRecord(loopId);
      pushToast('Queued quantized punch-in record', 'info');
    },
    [updateActiveCanvas, pushToast],
  );

  // Wire hardware MIDI output, note input, and MIDI Learn CC/note dispatch
  useEffect(() => {
    const outHandler = (loop: LoopNode, pitch: number, durationSec: number, velocity: number) => {
      if (loop.midiOutputDeviceId) {
        hardwareIoEngine.sendMidiNote(loop.midiOutputDeviceId, pitch, durationSec, velocity);
      }
    };
    transportEngine.onMidiNoteOut = outHandler;
    transportEngine.onNodeEnabledChange = (nodeId: string, enabled: boolean) => {
      updateActiveCanvas(
        (c) => ({
          ...c,
          loops: c.loops.map((l) => (l.id === nodeId ? { ...l, enabled } : l)),
        }),
        { immediate: false },
      );
    };

    const unsubIn = hardwareIoEngine.onMidiNoteIn((ev) => {
      const current = activeCanvasRef.current;
      if (ev.type !== 'noteon' || !current) return;

      // MIDI Learn for a Trigger Button node
      const learnBtnId = midiLearnButtonNodeIdRef.current;
      if (learnBtnId && ev.velocity > 0) {
        const port = hardwareIoEngine.getMidiPorts().find((p) => p.id === ev.deviceId);
        updateActiveCanvas(
          (c) => ({
            ...c,
            loops: c.loops.map((l) =>
              l.id === learnBtnId
                ? {
                    ...l,
                    button: {
                      ...normalizeButtonData(l.button),
                      midiDeviceId: ev.deviceId || null,
                      midiDeviceName: port?.name ?? null,
                      midiNote: ev.pitch,
                      midiChannel: ev.channel,
                    },
                  }
                : l,
            ),
          }),
          { immediate: true },
        );
        setMidiLearnButtonNodeId(null);
        pushToast(
          `Linked Button to ${formatMidiNoteName(ev.pitch)} (#${ev.pitch})${port?.name ? ` on ${port.name}` : ''}`,
          'success',
        );
        return;
      }

      // Immediately fire any enabled Button nodes linked to this MIDI device + note
      transportEngine.handleMidiNoteForButtons(ev);

      const midiInNodes = current.loops.filter(
        (l) =>
          l.kind === 'midiInput' &&
          l.enabled !== false &&
          Boolean(l.hardwareInput?.liveEnabled) &&
          (!l.hardwareInput?.deviceId || l.hardwareInput.deviceId === ev.deviceId),
      );
      for (const hwNode of midiInNodes) {
        transportEngine.pushExternalMidiNote(hwNode.id, {
          pitch: ev.pitch,
          startBeat: 0,
          durationBeats: 0.5,
          velocity: ev.velocity,
        });
      }

      const targets = current.loops.filter(
        (l) =>
          l.kind === 'midi' &&
          (l.midiInputDeviceId === ev.deviceId ||
            (!l.midiInputDeviceId && selectedLoopIds.includes(l.id))),
      );
      for (const loop of targets) {
        if (!loop.muteSound || loop.inputMonitor) {
          synthEngine.triggerMidiNote(ev.pitch, 0.28, ev.velocity, loop.midi?.wave ?? 'triangle', loop.volume);
        }
        transportEngine.pushExternalMidiNote(loop.id, {
          pitch: ev.pitch,
          startBeat: 0,
          durationBeats: 0.5,
          velocity: ev.velocity,
        });
      }
    });

    const unsubCtrl = hardwareIoEngine.onMidiControlMessage((ev) => {
      const current = activeCanvasRef.current;
      if (!current) return;

      if (learningTarget) {
        const nextMapping: MidiMapping = {
          id: `mm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
          label: formatMidiTargetLabel(learningTarget, current.loops, current.scenes ?? []),
          deviceId: ev.deviceId || 'any',
          channel: ev.channel,
          messageType: ev.messageType,
          number: ev.number,
          target: learningTarget,
        };
        updateActiveCanvas(
          (c) => ({
            ...c,
            midiMappings: [...(c.midiMappings ?? []), nextMapping],
          }),
          { immediate: true },
        );
        pushToast(
          `Mapped ${ev.messageType.toUpperCase()} ${ev.number} → ${formatMidiTargetLabel(
            learningTarget,
            current.loops,
            current.scenes ?? [],
          )}`,
          'success',
        );
        setLearningTarget(null);
        return;
      }

      const matches = matchMidiMappings(current.midiMappings ?? [], {
        deviceId: ev.deviceId,
        channel: ev.channel,
        messageType: ev.messageType,
        number: ev.number,
      });
      for (const mapping of matches) {
        const t = mapping.target;
        if (t.type === 'transportPlayStop') {
          if (ev.value > 0) {
            if (transportEngine.status === 'playing') handlePause();
            else handlePlay();
          }
        } else if (t.type === 'transportStop') {
          if (ev.value > 0) handleStop();
        } else if (t.type === 'tempo') {
          const nextBpm = clampBpm(20 + (ev.value / 127) * 220);
          updateActiveCanvas((c) => ({ ...c, bpm: nextBpm }), { coalesceKey: 'midi-tempo' });
        } else if (t.type === 'crossfader') {
          const val = Math.max(0, Math.min(1, ev.value / 127));
          updateActiveCanvas((c) => ({ ...c, crossfader: val }), { coalesceKey: 'midi-xfade' });
        } else if (t.type === 'metronomeToggle') {
          if (ev.value > 0) {
            updateActiveCanvas((c) => ({
              ...c,
              metronome: { ...(c.metronome ?? DEFAULT_METRONOME), enabled: !(c.metronome?.enabled ?? false) },
            }));
          }
        } else if (t.type === 'nodeMute') {
          if (ev.value > 0) {
            updateActiveCanvas((c) => ({
              ...c,
              loops: c.loops.map((l) => (l.id === t.nodeId ? { ...l, muteSound: !l.muteSound } : l)),
            }));
          }
        } else if (t.type === 'nodeSolo') {
          if (ev.value > 0) {
            updateActiveCanvas((c) => ({
              ...c,
              loops: c.loops.map((l) => (l.id === t.nodeId ? { ...l, solo: !l.solo } : l)),
            }));
          }
        } else if (t.type === 'nodeGain') {
          const vol = Math.max(0, Math.min(1, ev.value / 127));
          updateActiveCanvas(
            (c) => ({
              ...c,
              loops: c.loops.map((l) => {
                if (l.id !== t.nodeId) return l;
                const bounds = getNodeRadiusBounds(l);
                const r = Math.round(gainToRadius(vol, bounds) * 10) / 10;
                return { ...l, volume: vol, radius: r };
              }),
            }),
            { coalesceKey: `midi-gain-${t.nodeId}` },
          );
        } else if (t.type === 'nodeLaunch') {
          if (ev.value > 0) handleToggleRootPlay(t.nodeId);
        } else if (t.type === 'sceneLaunch') {
          if (ev.value > 0) transportEngine.queueSceneLaunch(t.sceneId);
        }
      }
    });

    return () => {
      if (transportEngine.onMidiNoteOut === outHandler) {
        transportEngine.onMidiNoteOut = null;
      }
      unsubIn();
      unsubCtrl();
    };
  }, [activeCanvas, selectedLoopIds, learningTarget, updateActiveCanvas, pushToast, handlePause, handlePlay, handleStop, handleToggleRootPlay]);

  // Subscribe to retrospective buffer clear/commit events from transportEngine
  useEffect(() => {
    const handler = (event: BufferCommitEvent) => {
      if (event.kind === 'clear') {
        updateActiveCanvas((c) => ({
          ...c,
          loops: c.loops.map((loop) => {
            if (loop.id !== event.loopId) return loop;
            if (event.dataType === 'audio' && loop.audio) {
              return {
                ...loop,
                audio: {
                  ...loop.audio,
                  assetPath: null,
                  fileName: null,
                  originalDurationSec: 0,
                  waveformPeaks: [],
                },
              };
            }
            if (event.dataType === 'midi' && loop.midi) {
              return {
                ...loop,
                midi: {
                  ...loop.midi,
                  assetPath: null,
                  fileName: null,
                  notes: [],
                },
              };
            }
            if (event.dataType === 'curve' && loop.curve) {
              return {
                ...loop,
                curve: { points: [] },
              };
            }
            return loop;
          }),
        }));
      } else if (event.kind === 'midi') {
        updateActiveCanvas((c) => ({
          ...c,
          loops: c.loops.map((loop) => {
            if (loop.id !== event.loopId || loop.kind !== 'midi' || !loop.midi) return loop;
            return {
              ...loop,
              midi: {
                ...loop.midi,
                lengthBeats: event.lengthBeats,
                notes: event.notes,
              },
            };
          }),
        }));
      } else if (event.kind === 'curve') {
        updateActiveCanvas((c) => ({
          ...c,
          loops: c.loops.map((loop) => {
            if (loop.id !== event.loopId || loop.kind !== 'curve') return loop;
            return {
              ...loop,
              curve: { points: event.points },
            };
          }),
        }));
      } else if (event.kind === 'audio' && activeCanvas) {
        const peaks = extractWaveformPeaks(event.samples, 96);
        const wavBytes = encodeWavPcm16([event.samples], event.sampleRate);
        const wavBlob = new Blob([new Uint8Array(wavBytes)], { type: 'audio/wav' });
        const fileName = `retro-${Date.now().toString(36)}.wav`;
        void synthEngine
          .importAudioBlob(activeCanvas.folderName, 'recordings', fileName, wavBlob)
          .then((imported) => {
            updateActiveCanvas((c) => ({
              ...c,
              loops: c.loops.map((loop) => {
                if (loop.id !== event.loopId || loop.kind !== 'audio') return loop;
                return {
                  ...loop,
                  muteSound: false,
                  audio: {
                    ...(loop.audio ?? {
                      assetPath: null,
                      fileName: null,
                      originalDurationSec: 0,
                      trimStart: 0,
                      trimEnd: 1,
                      reverse: false,
                      stretchRatio: 1,
                      pitchSemitones: 0,
                      fadeInSec: 0.01,
                      fadeOutSec: 0.02,
                    }),
                    assetPath: imported.assetPath,
                    fileName: imported.fileName,
                    originalDurationSec: event.durationSec,
                    trimStart: 0,
                    trimEnd: 1,
                    reverse: false,
                    stretchRatio: 1,
                    waveformPeaks: peaks,
                  },
                };
              }),
            }));
          })
          .catch((err) => console.warn('Could not save retrospective audio recording:', err));
      }
    };
    transportEngine.onBufferEvent = handler;
    return () => {
      if (transportEngine.onBufferEvent === handler) {
        transportEngine.onBufferEvent = null;
      }
    };
  }, [activeCanvas, updateActiveCanvas]);

  // Lobby actions
  const handleOpenCanvas = useCallback(
    (canvasId: string) => {
      flushPendingSave();
      stopAllAudio();
      const target = canvases.find((c) => c.id === canvasId);
      if (!target) return;
      setActiveCanvasId(canvasId);
      historyRef.current = historyRef.current ? resetHistory(historyRef.current, target) : createHistory(target);
      setHistoryVersion((v) => v + 1);
      setSelectedLoopIds(target.loops[0] ? [target.loops[0].id] : []);
      setActiveSceneId(null);
      setResetViewNonce((n) => n + 1);
    },
    [canvases, stopAllAudio, flushPendingSave],
  );

  const handleCreateCanvas = useCallback(async () => {
    flushPendingSave();
    stopAllAudio();
    const draft = createBlankCanvas(`Canvas ${canvases.length + 1}`);
    try {
      const res = await createWorkspaceCanvas(draft);
      setCanvases((prev) => [res.canvas, ...prev]);
      setActiveCanvasId(res.canvas.id);
      historyRef.current = historyRef.current ? resetHistory(historyRef.current, res.canvas) : createHistory(res.canvas);
      setHistoryVersion((v) => v + 1);
      setSelectedLoopIds(res.canvas.loops[0] ? [res.canvas.loops[0].id] : []);
      setLastSavedAt(Date.now());
      setResetViewNonce((n) => n + 1);
    } catch {
      setCanvases((prev) => [draft, ...prev]);
      setActiveCanvasId(draft.id);
      historyRef.current = historyRef.current ? resetHistory(historyRef.current, draft) : createHistory(draft);
      setHistoryVersion((v) => v + 1);
      setSelectedLoopIds(draft.loops[0] ? [draft.loops[0].id] : []);
      setResetViewNonce((n) => n + 1);
    }
  }, [canvases.length, stopAllAudio, flushPendingSave]);

  const handleRenameCanvasById = useCallback(
    (canvasId: string, name: string) => {
      setCanvases((prev) =>
        prev.map((c) => {
          if (c.id !== canvasId) return c;
          const next = { ...c, name, updatedAt: Date.now() };
          void persistCanvasNow(next);
          return next;
        }),
      );
      pushToast(`Renamed canvas to "${name}"`, 'success');
    },
    [persistCanvasNow, pushToast],
  );

  const handleDuplicateCanvas = useCallback(
    async (folderName: string) => {
      try {
        const res = await duplicateWorkspaceCanvas(folderName);
        setCanvases((prev) => [res.canvas, ...prev]);
        setLastSavedAt(Date.now());
        pushToast(`Duplicated "${res.canvas.name}"`, 'success');
      } catch {
        pushToast('Could not duplicate canvas', 'error');
      }
    },
    [pushToast],
  );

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
      pushToast(`Deleted "${target.name}"`, 'warn');
    },
    [canvases, activeCanvasId, stopAllAudio, pushToast],
  );

  const handleBackToLobby = useCallback(() => {
    flushPendingSave();
    stopAllAudio();
    setPerformanceOpen(false);
    setActiveCanvasId(null);
  }, [stopAllAudio, flushPendingSave]);

  // Node editing actions
  const handleAddTriggerConnection = useCallback(
    (fromLoopId: string, fromPointIndex: number | null, toLoopId: string) => {
      if (!activeCanvas || fromLoopId === toLoopId) return;
      const existing = activeCanvas.triggerConnections ?? [];
      if (
        existing.some(
          (w) =>
            w.fromLoopId === fromLoopId &&
            w.fromPointIndex === fromPointIndex &&
            w.toLoopId === toLoopId,
        )
      ) {
        return;
      }
      const wire = {
        id: `trig-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        fromLoopId,
        fromPointIndex,
        toLoopId,
      };
      const nextConns = [...existing, wire];
      updateActiveCanvas((c) => ({ ...c, triggerConnections: nextConns }), { immediate: true });
      transportEngine.setTriggerConnections(nextConns);
      pushToast('Connected trigger wire', 'success');
    },
    [activeCanvas, updateActiveCanvas, pushToast],
  );

  const handleRemoveTriggerConnection = useCallback(
    (connectionId: string) => {
      if (!activeCanvas) return;
      const nextConns = (activeCanvas.triggerConnections ?? []).filter((w) => w.id !== connectionId);
      updateActiveCanvas((c) => ({ ...c, triggerConnections: nextConns }), { immediate: true });
      transportEngine.setTriggerConnections(nextConns);
    },
    [activeCanvas, updateActiveCanvas],
  );

  const handleToggleNonLoopEnabled = useCallback(
    (loopId: string) => {
      if (!activeCanvas) return;
      const target = activeCanvas.loops.find((l) => l.id === loopId);
      if (!target) return;
      const nextEnabled = target.enabled === false;
      const nextLoops = activeCanvas.loops.map((l) => (l.id === loopId ? { ...l, enabled: nextEnabled } : l));
      updateActiveCanvas((c) => ({ ...c, loops: nextLoops }), { immediate: true });
      transportEngine.setLoops(nextLoops);
    },
    [activeCanvas, updateActiveCanvas],
  );

  const handleFireButtonTrigger = useCallback((loopId: string) => {
    transportEngine.fireButtonTrigger(loopId);
  }, []);

  const handleToggleButtonMidiLearn = useCallback((loopId: string) => {
    setMidiLearnButtonNodeId((prev) => (prev === loopId ? null : loopId));
  }, []);

  const handleSpawnChildLoop = useCallback(
    (
      parentId: string,
      pointIndex: number | null,
      worldX: number,
      worldY: number,
      mode: LoopMode = 'continuous',
      kind: LoopKind = 'empty',
    ) => {
      if (!activeCanvas) return;
      const parent = activeCanvas.loops.find((l) => l.id === parentId);
      if (!parent) return;

      const isFromS2T = pointIndex === null || parent.kind === 'signalToTrigger' || parent.kind === 'button';
      const draft = isFromS2T
        ? createRootLoop(
            worldX,
            worldY,
            getRootLoops(activeCanvas.loops).length,
            mode,
            kind,
            undefined,
            false,
            activeCanvas.loops,
          )
        : createChildLoop(
            parent,
            pointIndex,
            worldX,
            worldY,
            activeCanvas.loops.length,
            mode,
            kind,
            activeCanvas.loops,
          );
      const safePos = findNonOverlappingPosition(activeCanvas.loops, worldX, worldY, draft.radius, mode, 28);
      const nextChild: LoopNode = { ...draft, x: safePos.x, y: safePos.y };
      const nextLoops = resolveNodeCollisions([...activeCanvas.loops, nextChild], new Set([parentId]));
      const wire = {
        id: `trig-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        fromLoopId: parentId,
        fromPointIndex: isFromS2T ? null : pointIndex,
        toLoopId: nextChild.id,
      };
      const nextConns = [...(activeCanvas.triggerConnections ?? []), wire];
      updateActiveCanvas((c) => ({ ...c, loops: nextLoops, triggerConnections: nextConns }), { immediate: true });
      setSelectedLoopIds([nextChild.id]);
      markRecentlyAdded(nextChild.id);
      transportEngine.setLoops(nextLoops);
      transportEngine.setTriggerConnections(nextConns);
      transportEngine.pulsePointPreview(nextChild, 0);
      pushToast(`Added ${nextChild.name}`, 'success');
    },
    [activeCanvas, updateActiveCanvas, markRecentlyAdded, pushToast],
  );

  const handleSpawnRootLoopAtCoords = useCallback(
    (worldX: number, worldY: number, mode: LoopMode = 'continuous', kind: LoopKind = 'empty') => {
      if (!activeCanvas) return;
      const rootCount = getRootLoops(activeCanvas.loops).length;
      const draft = createRootLoop(worldX, worldY, rootCount, mode, kind, undefined, false, activeCanvas.loops);
      const safePos = findNonOverlappingPosition(activeCanvas.loops, worldX, worldY, draft.radius, mode, 32);
      const newRoot: LoopNode = { ...draft, x: safePos.x, y: safePos.y };
      const nextLoops = resolveNodeCollisions([...activeCanvas.loops, newRoot], new Set([newRoot.id]));
      updateActiveCanvas((c) => ({ ...c, loops: nextLoops }), { immediate: true });
      setSelectedLoopIds([newRoot.id]);
      markRecentlyAdded(newRoot.id);
      transportEngine.setLoops(nextLoops);
      transportEngine.pulsePointPreview(newRoot, 0);
      pushToast(`Added ${newRoot.name}`, 'success');
    },
    [activeCanvas, updateActiveCanvas, markRecentlyAdded, pushToast],
  );

  const handleAddChildByButton = useCallback(
    (parentId: string, mode: LoopMode = 'continuous', kind: LoopKind = 'empty') => {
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

  const handleSpawnNonLoopAtCoords = useCallback(
    (kind: NonLoopKind, worldX: number, worldY: number, options?: { fxType?: FxType }) => {
      if (!activeCanvas) return;
      const draft = createNonLoopNode(kind, worldX, worldY, activeCanvas.loops.length, {
        ...options,
        existingLoops: activeCanvas.loops,
      });
      const safePos = findNonOverlappingPosition(activeCanvas.loops, worldX, worldY, draft.radius, 'continuous', 32);
      const newNode: LoopNode = { ...draft, x: safePos.x, y: safePos.y };
      const nextLoops = resolveNodeCollisions([...activeCanvas.loops, newNode], new Set([newNode.id]));
      updateActiveCanvas((c) => ({ ...c, loops: nextLoops }), { immediate: true });
      setSelectedLoopIds([newNode.id]);
      markRecentlyAdded(newNode.id);
      setInspectorOpen(true);
      transportEngine.setLoops(nextLoops);
      pushToast(`Added ${newNode.name}`, 'success');
    },
    [activeCanvas, updateActiveCanvas, markRecentlyAdded, pushToast],
  );

  const handleDuplicateNodes = useCallback(
    (nodeIds: string[]) => {
      const current = activeCanvasRef.current;
      if (!current || nodeIds.length === 0) return;
      const newIds: string[] = [];
      let nextLoops = [...current.loops];
      for (const id of nodeIds) {
        const src = current.loops.find((l) => l.id === id);
        if (!src) continue;
        const copy = cloneNodeDeep(src);
        copy.id = `node-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
        copy.name = getUniqueNodeName(nextLoops, src.kind, src.fx?.fxType);
        const safePos = findNonOverlappingPosition(nextLoops, src.x + src.radius * 2.2, src.y + 40, copy.radius, copy.mode, 28);
        copy.x = safePos.x;
        copy.y = safePos.y;
        nextLoops.push(copy);
        newIds.push(copy.id);
      }
      if (newIds.length === 0) return;
      nextLoops = resolveNodeCollisions(nextLoops, new Set(newIds));
      updateActiveCanvas((c) => ({ ...c, loops: nextLoops }), { immediate: true });
      setSelectedLoopIds(newIds);
      markRecentlyAdded(newIds[0]);
      transportEngine.setLoops(nextLoops);
      pushToast(`Duplicated ${newIds.length} node${newIds.length > 1 ? 's' : ''}`, 'success');
    },
    [updateActiveCanvas, markRecentlyAdded, pushToast],
  );

  const handleCopyNodes = useCallback(() => {
    const current = activeCanvasRef.current;
    if (!current || selectedLoopIds.length === 0) return;
    const copied = current.loops.filter((l) => selectedLoopIds.includes(l.id)).map(cloneNodeDeep);
    if (copied.length === 0) return;
    clipboardRef.current = copied;
    pushToast(`Copied ${copied.length} node${copied.length > 1 ? 's' : ''}`, 'info');
  }, [selectedLoopIds, pushToast]);

  const handlePasteNodes = useCallback(() => {
    const current = activeCanvasRef.current;
    const clip = clipboardRef.current;
    if (!current || clip.length === 0) return;
    let nextLoops = [...current.loops];
    const newIds: string[] = [];
    for (const src of clip) {
      const copy = cloneNodeDeep(src);
      copy.id = `node-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      copy.name = getUniqueNodeName(nextLoops, src.kind, src.fx?.fxType);
      const safePos = findNonOverlappingPosition(nextLoops, src.x + src.radius * 2.4, src.y + 56, copy.radius, copy.mode, 28);
      copy.x = safePos.x;
      copy.y = safePos.y;
      nextLoops.push(copy);
      newIds.push(copy.id);
    }
    nextLoops = resolveNodeCollisions(nextLoops, new Set(newIds));
    updateActiveCanvas((c) => ({ ...c, loops: nextLoops }), { immediate: true });
    setSelectedLoopIds(newIds);
    markRecentlyAdded(newIds[0]);
    transportEngine.setLoops(nextLoops);
    pushToast(`Pasted ${newIds.length} node${newIds.length > 1 ? 's' : ''}`, 'success');
  }, [updateActiveCanvas, markRecentlyAdded, pushToast]);

  const handleResizeNode = useCallback(
    (loopId: string, nextRadius: number) => {
      const current = activeCanvasRef.current;
      if (!current || !current.loops.some((l) => l.id === loopId)) return;
      updateActiveCanvas(
        (c) => {
          const nextLoops = c.loops.map((loop) => {
            if (loop.id !== loopId) return loop;
            const resized = applyNodeResize(loop, nextRadius);
            return { ...loop, ...resized };
          });
          transportEngine.setLoops(nextLoops);
          return { ...c, loops: nextLoops };
        },
        { coalesceKey: `resize-${loopId}` },
      );
    },
    [updateActiveCanvas],
  );

  const handleToggleHardwareLive = useCallback(
    (loopId: string) => {
      const current = activeCanvas?.loops.find((l) => l.id === loopId);
      const willEnable =
        current && (current.kind === 'audioInput' || current.kind === 'midiInput')
          ? !current.hardwareInput?.liveEnabled
          : false;
      const busId = current?.hardwareInput?.busId || 'bus-in-stereo-1';

      if (current?.kind === 'audioInput') {
        if (willEnable) {
          const deviceId = hardwareIoEngine.resolveInputDeviceId(busId) ?? undefined;
          void hardwareIoEngine.startInputMeter(busId, deviceId).then((ok) => {
            if (ok) {
              const srcNode = hardwareIoEngine.getInputSourceNode(busId);
              if (srcNode) synthEngine.attachExternalSource(loopId, srcNode);
            }
          });
        } else {
          synthEngine.detachExternalSource(loopId);
          hardwareIoEngine.stopInputMeter(busId);
        }
      }

      updateActiveCanvas((c) => {
        const nextLoops = c.loops.map((loop) => {
          if (loop.id !== loopId || (loop.kind !== 'audioInput' && loop.kind !== 'midiInput')) return loop;
          const hw = loop.hardwareInput ?? { busId: null, deviceId: null, label: loop.name, liveEnabled: false };
          return { ...loop, hardwareInput: { ...hw, liveEnabled: !hw.liveEnabled } };
        });
        transportEngine.setLoops(nextLoops);
        return { ...c, loops: nextLoops };
      });
      syncTransportSnapshots();
    },
    [activeCanvas, updateActiveCanvas, syncTransportSnapshots],
  );

  const handleTogglePoint = useCallback(
    (loopId: string, pointIndex: number) => {
      const current = activeCanvasRef.current;
      if (!current || !current.loops.some((l) => l.id === loopId)) return;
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
      const current = activeCanvasRef.current;
      if (!current || loopIds.length === 0 || (dx === 0 && dy === 0)) return;
      const validIds = loopIds.filter((id) => current.loops.some((l) => l.id === id));
      if (validIds.length === 0) return;
      const idSet = new Set(validIds);
      updateActiveCanvas(
        (c) => {
          const translated = c.loops.map((loop) =>
            idSet.has(loop.id) ? { ...loop, x: loop.x + dx, y: loop.y + dy } : loop,
          );
          const resolved = resolveNodeCollisions(translated, idSet, 24);
          transportEngine.setLoops(resolved);
          return { ...c, loops: resolved };
        },
        { coalesceKey: `move-${validIds.join(',')}` },
      );
      syncTransportSnapshots();
    },
    [updateActiveCanvas, syncTransportSnapshots],
  );

  const handleUpdateLoop = useCallback(
    (loopId: string, patch: Partial<LoopNode>) => {
      const current = activeCanvasRef.current;
      if (!current || !current.loops.some((l) => l.id === loopId)) return;
      const isSliderCoalesce =
        patch.fx !== undefined || (patch.volume !== undefined && Object.keys(patch).length <= 3);
      updateActiveCanvas(
        (c) => {
          const updated = c.loops.map((loop) => {
            if (loop.id !== loopId) return loop;
            const nextMode = patch.mode ?? loop.mode;
            const nextKind = patch.kind ?? loop.kind;

            let nextMidi = patch.midi !== undefined ? patch.midi : loop.midi;
            let nextAudio = patch.audio !== undefined ? patch.audio : loop.audio;
            const nextCurve = patch.curve !== undefined ? patch.curve : loop.curve;

            const durationBeatsChanged = patch.durationBeats !== undefined && patch.durationBeats !== loop.durationBeats;
            const durationSecondsChanged = patch.durationSeconds !== undefined && patch.durationSeconds !== loop.durationSeconds;

            if (durationBeatsChanged && nextMidi) {
              const prevBeats = loop.durationBeats;
              const nextBeats = patch.durationBeats!;
              const scaleBeats = prevBeats > 0 && nextBeats > 0 ? nextBeats / prevBeats : 1;
              if (scaleBeats !== 1) {
                nextMidi = {
                  ...nextMidi,
                  lengthBeats: nextBeats,
                  notes: nextMidi.notes.map((n) => ({
                    ...n,
                    startBeat: Number((n.startBeat * scaleBeats).toFixed(4)),
                    durationBeats: Number((n.durationBeats * scaleBeats).toFixed(4)),
                  })),
                };
              }
            }

            if (durationSecondsChanged && nextAudio) {
              const prevSec = loop.durationSeconds;
              const nextSec = patch.durationSeconds!;
              const scaleSec = prevSec > 0 && nextSec > 0 ? nextSec / prevSec : 1;
              if (scaleSec !== 1) {
                nextAudio = {
                  ...nextAudio,
                  stretchRatio: Number(Math.max(0.25, Math.min(4, nextAudio.stretchRatio * scaleSec)).toFixed(3)),
                };
              }
            }

            // Canonical gain <-> radius sync if volume patched directly without radius
            let nextRadius = patch.radius ?? loop.radius;
            let nextRefRadius = patch.refRadius ?? loop.refRadius;
            if (patch.volume !== undefined && patch.radius === undefined) {
              const bounds = getNodeRadiusBounds({ kind: nextKind, radius: nextRadius, refRadius: nextRefRadius });
              nextRadius = Math.round(gainToRadius(patch.volume, bounds) * 10) / 10;
              if (loop.parentId === null && !isNonLoopKind(nextKind)) {
                nextRefRadius = nextRadius;
              }
            }

            const nextFx = patch.fx !== undefined ? patch.fx : loop.fx;
            return {
              ...loop,
              ...patch,
              radius: nextRadius,
              refRadius: nextRefRadius,
              midi: nextMidi,
              audio: nextAudio,
              curve: nextCurve,
              fx: nextFx,
              mode: nextMode,
              kind: nextKind,
              color: getNodeVisualColor(nextMode, nextKind, nextFx?.signalType),
            };
          });
          const loops = patch.mode ? resolveNodeCollisions(updated, new Set([loopId]), 20) : updated;
          transportEngine.setLoops(loops);
          return { ...c, loops };
        },
        { coalesceKey: isSliderCoalesce ? `patch-${loopId}` : undefined },
      );
    },
    [updateActiveCanvas],
  );

  const handleToggleLoopMode = useCallback(
    (loopId: string) => {
      const current = activeCanvasRef.current;
      if (!current || !current.loops.some((l) => l.id === loopId)) return;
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
      const current = activeCanvasRef.current;
      if (!current || !current.loops.some((l) => l.id === loopId)) return;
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

  const performDeleteBranch = useCallback(
    (loopId: string) => {
      const current = activeCanvasRef.current;
      if (!current || current.loops.length <= 1) return;
      const target = current.loops.find((l) => l.id === loopId);
      if (!target) return;
      const removeIds = collectSubtreeIds(current.loops, loopId);
      const remaining = current.loops.filter((l) => !removeIds.has(l.id));
      if (remaining.length === 0) {
        pushToast('Cannot delete the last remaining node', 'warn');
        return;
      }

      const reconciled = reconcileSelectionAfterLoopsChange(
        current.loops,
        remaining,
        selectedLoopIds,
        'delete',
      );

      const nextConns = (current.dataConnections ?? []).filter(
        (conn) => !removeIds.has(conn.fromLoopId) && !removeIds.has(conn.toLoopId),
      );
      for (const removedId of removeIds) {
        const removedNode = current.loops.find((l) => l.id === removedId);
        if (removedNode?.kind === 'audioInput') {
          synthEngine.detachExternalSource(removedId);
          hardwareIoEngine.stopInputMeter(removedNode.hardwareInput?.busId || 'bus-in-stereo-1');
        }
      }

      updateActiveCanvas(
        (c) => ({ ...c, loops: remaining, dataConnections: nextConns }),
        { immediate: true },
      );
      setSelectedLoopIds(reconciled.selectedIds);
      if (reconciled.shouldCloseInspector) {
        setInspectorOpen(false);
      }
      transportEngine.setLoops(remaining);
      transportEngine.setDataConnections(nextConns);
      syncTransportSnapshots();
      pushToast(`Deleted ${target.name} (Ctrl+Z to undo)`, 'warn');
    },
    [selectedLoopIds, updateActiveCanvas, syncTransportSnapshots, pushToast],
  );

  const handleRequestDeleteBranch = useCallback(
    (loopId: string) => {
      const current = activeCanvasRef.current;
      if (!current) return;
      if (current.loops.length <= 1) {
        pushToast('Cannot delete the last remaining node', 'warn');
        return;
      }
      const target = current.loops.find((l) => l.id === loopId);
      if (!target) return;
      // Guard root loop or Master Out deletion with custom confirm dialog
      if (target.kind === 'masterOut' || (target.parentId === null && !isNonLoopKind(target.kind))) {
        setConfirmDeleteNodeId(loopId);
        return;
      }
      performDeleteBranch(loopId);
    },
    [performDeleteBranch, pushToast],
  );

  const handleFocusLoop = useCallback((loopId: string) => {
    const current = activeCanvasRef.current;
    if (!current || !current.loops.some((l) => l.id === loopId)) return;
    setSelectedLoopIds([loopId]);
    setFocusRequest((prev) => ({ loopId, nonce: (prev?.nonce ?? 0) + 1 }));
  }, []);

  // Scene helpers
  const handleSaveScene = useCallback(
    (name: string) => {
      const current = activeCanvasRef.current;
      if (!current) return;
      const snap = captureSceneSnapshot(current, name);
      updateActiveCanvas(
        (c) => ({ ...c, scenes: [...(c.scenes ?? []), snap] }),
        { immediate: true },
      );
      setActiveSceneId(snap.id);
      pushToast(`Saved scene "${snap.name}"`, 'success');
    },
    [updateActiveCanvas, pushToast],
  );

  const handleLaunchScene = useCallback(
    (sceneId: string) => {
      const current = activeCanvasRef.current;
      if (!current) return;
      const scene = (current.scenes ?? []).find((s) => s.id === sceneId);
      if (!scene) return;
      if (transportEngine.status === 'playing' && (current.launchQuantization ?? 'bar') !== 'off') {
        transportEngine.queueSceneLaunch(sceneId);
        pushToast(`Queued scene "${scene.name}"`, 'info');
      } else {
        applySceneById(sceneId);
      }
    },
    [applySceneById, pushToast],
  );

  const handlePrevScene = useCallback(() => {
    const scenes = activeCanvasRef.current?.scenes ?? [];
    if (scenes.length === 0) return;
    const idx = scenes.findIndex((s) => s.id === activeSceneId);
    const nextIdx = idx <= 0 ? scenes.length - 1 : idx - 1;
    handleLaunchScene(scenes[nextIdx].id);
  }, [activeSceneId, handleLaunchScene]);

  const handleNextScene = useCallback(() => {
    const scenes = activeCanvasRef.current?.scenes ?? [];
    if (scenes.length === 0) return;
    const idx = scenes.findIndex((s) => s.id === activeSceneId);
    const nextIdx = (idx + 1) % scenes.length;
    handleLaunchScene(scenes[nextIdx].id);
  }, [activeSceneId, handleLaunchScene]);

  // Export WAV & YAML
  const handleExportWav = useCallback(
    async (bars: number) => {
      const current = activeCanvasRef.current;
      if (!current || isExportingWav) return;
      setIsExportingWav(true);
      try {
        const blob = await synthEngine.renderMasterBounceWav(
          current.loops,
          current.folderName,
          clampBpm(current.bpm),
          bars,
          current.timeSignature ?? '4/4',
          current.masterVolume,
          current.crossfader ?? 0.5,
        );
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${current.folderName}-${bars}bars.wav`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        pushToast(`Exported ${bars}-bar WAV bounce`, 'success');
      } catch (err) {
        console.warn('WAV export failed:', err);
        pushToast('WAV export failed', 'error');
      } finally {
        setIsExportingWav(false);
      }
    },
    [isExportingWav, pushToast],
  );

  const handleExportYaml = useCallback(() => {
    const current = activeCanvasRef.current;
    if (!current) return;
    const yamlText = serializeCanvasToYaml(current);
    const blob = new Blob([yamlText], { type: 'text/yaml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${current.folderName}.canvas.yaml`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    pushToast(`Exported ${current.folderName}.canvas.yaml`, 'success');
  }, [pushToast]);

  // Comprehensive keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (shortcutsOpen) {
          setShortcutsOpen(false);
          return;
        }
        if (confirmDeleteNodeId) {
          setConfirmDeleteNodeId(null);
          return;
        }
        if (learningTarget) {
          setLearningTarget(null);
          pushToast('Cancelled MIDI learn', 'info');
          return;
        }
      }

      if (!activeCanvas) return;
      if (isEditableEventTarget(e.target)) return;

      const mod = e.metaKey || e.ctrlKey;

      if (e.key === '?') {
        e.preventDefault();
        setShortcutsOpen((v) => !v);
        return;
      }

      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
        return;
      }
      if (mod && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        handleDuplicateNodes(selectedLoopIds);
        return;
      }
      if (mod && e.key.toLowerCase() === 'c') {
        if (selectedLoopIds.length > 0) {
          e.preventDefault();
          handleCopyNodes();
        }
        return;
      }
      if (mod && e.key.toLowerCase() === 'v') {
        if (clipboardRef.current.length > 0) {
          e.preventDefault();
          handlePasteNodes();
        }
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        if (transportEngine.status === 'playing') {
          handlePause();
        } else {
          handlePlay();
        }
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedLoopIds.length > 0) {
        e.preventDefault();
        handleRequestDeleteBranch(selectedLoopIds[0]);
      } else if (
        (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'ArrowUp' || e.key === 'ArrowDown') &&
        selectedLoopIds.length > 0
      ) {
        e.preventDefault();
        const step = e.shiftKey ? 20 : 4;
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        handleMoveSelectedLoops(selectedLoopIds, dx, dy);
      } else if (e.key === '[') {
        e.preventDefault();
        handlePrevScene();
      } else if (e.key === ']') {
        e.preventDefault();
        handleNextScene();
      } else if (e.key === '0' && !mod) {
        e.preventDefault();
        setZoomCommand((prev) => ({ type: 'reset', nonce: (prev?.nonce ?? 0) + 1 }));
      } else if (e.shiftKey && e.key === '!') {
        e.preventDefault();
        setZoomCommand((prev) => ({ type: 'fit', nonce: (prev?.nonce ?? 0) + 1 }));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeCanvas,
    shortcutsOpen,
    confirmDeleteNodeId,
    learningTarget,
    selectedLoopIds,
    handleUndo,
    handleRedo,
    handleDuplicateNodes,
    handleCopyNodes,
    handlePasteNodes,
    handlePlay,
    handlePause,
    handleRequestDeleteBranch,
    handleMoveSelectedLoops,
    handlePrevScene,
    handleNextScene,
    pushToast,
  ]);

  const handleToggleAutoInspector = useCallback(() => {
    setAutoInspectorOnNodeClick((prev) => {
      const next = !prev;
      if (next) {
        setInspectorOpen(true);
      }
      return next;
    });
  }, []);

  const handleNodeClick = useCallback(
    (loopId: string) => {
      setSelectedLoopIds([loopId]);
      if (autoInspectorOnNodeClick) {
        setInspectorOpen(true);
      }
    },
    [autoInspectorOnNodeClick],
  );

  const handleEmptyCanvasClick = useCallback(() => {
    setSelectedLoopIds([]);
  }, []);

  const handleOpenLibrary = useCallback((kind: LibraryClipKind = 'audio') => {
    setLibrariesTab(kind);
    setHardwareIoOpen(false);
    setLibrariesOpen(true);
  }, []);

  const handleOpenHardwareIo = useCallback(() => {
    setLibrariesOpen(false);
    setHardwareIoOpen(true);
  }, []);

  const handleLoadClipIntoLoop = useCallback(
    (
      loopId: string,
      payload:
        | { kind: 'audio'; audio: AudioLoopData }
        | { kind: 'midi'; midi: MidiLoopData }
        | { kind: 'curve'; points: CurvePoint[] },
    ) => {
      if (!activeCanvas || !activeCanvas.loops.some((l) => l.id === loopId)) return;
      if (payload.kind === 'audio' && payload.audio.assetPath) {
        void synthEngine.fetchFreshAudioBuffer(activeCanvas.folderName, payload.audio.assetPath);
      }
      updateActiveCanvas(
        (c) => ({
          ...c,
          loops: c.loops.map((loop) => {
            if (loop.id !== loopId) return loop;
            if (payload.kind === 'audio') {
              return { ...loop, muteSound: false, audio: { ...payload.audio } };
            }
            if (payload.kind === 'midi') {
              return { ...loop, muteSound: false, midi: { ...payload.midi } };
            }
            return { ...loop, curve: { points: payload.points } };
          }),
        }),
        { immediate: true },
      );
      setSelectedLoopIds([loopId]);
    },
    [activeCanvas, updateActiveCanvas],
  );

  const handleSelectAssetFromBrowser = useCallback(
    async (entry: LibraryClipEntry) => {
      if (!activeCanvas || !assetBrowserLoopId) return;
      const target = activeCanvas.loops.find((l) => l.id === assetBrowserLoopId);
      if (!target) return;

      if (entry.kind === 'audio') {
        const buffer = await synthEngine.fetchFreshAudioBuffer(activeCanvas.folderName, entry.assetPath);
        if (!buffer) throw new Error(`Could not decode audio file ${entry.fileName}`);
        const channel = buffer.getChannelData(0);
        const peaks = extractWaveformPeaks(channel, 96);
        handleLoadClipIntoLoop(target.id, {
          kind: 'audio',
          audio: {
            assetPath: entry.assetPath,
            fileName: entry.fileName,
            originalDurationSec: buffer.duration,
            trimStart: 0,
            trimEnd: 1,
            reverse: false,
            stretchRatio: 1,
            pitchSemitones: 0,
            fadeInSec: 0,
            fadeOutSec: 0,
            waveformPeaks: peaks,
          },
        });
        pushToast(`Loaded ${entry.fileName}`, 'success');
        return;
      }

      if (entry.kind === 'midi') {
        const res = await fetch(getCanvasAssetUrl(activeCanvas.folderName, entry.assetPath), { cache: 'no-store' });
        if (!res.ok) throw new Error(`Failed to fetch MIDI file ${entry.fileName}`);
        const bytes = new Uint8Array(await res.arrayBuffer());
        const parsed = parseMidiFile(bytes);
        handleLoadClipIntoLoop(target.id, {
          kind: 'midi',
          midi: {
            assetPath: entry.assetPath,
            fileName: entry.fileName,
            notes: parsed.notes,
            wave: target.midi?.wave ?? 'triangle',
            transpose: target.midi?.transpose ?? 0,
            stretchRatio: 1,
            lengthBeats: parsed.lengthBeats || target.durationBeats || 4,
          },
        });
        pushToast(`Loaded ${entry.fileName}`, 'success');
        return;
      }

      if (entry.kind === 'curve') {
        const clip = await fetchCurveClip(activeCanvas.folderName, entry.assetPath);
        handleLoadClipIntoLoop(target.id, {
          kind: 'curve',
          points: Array.isArray(clip.points) ? clip.points : [],
        });
        pushToast(`Loaded ${entry.fileName}`, 'success');
      }
    },
    [activeCanvas, assetBrowserLoopId, handleLoadClipIntoLoop, pushToast],
  );

  const confirmDeleteNode =
    confirmDeleteNodeId && activeCanvas
      ? activeCanvas.loops.find((l) => l.id === confirmDeleteNodeId) ?? null
      : null;

  if (!loaded) {
    return (
      <div className="app-shell bg-[#101310] text-[#8d9a87] flex items-center justify-center font-mono text-xs">
        Qwnsr
      </div>
    );
  }

  const primarySelectedNode = activeCanvas
    ? activeCanvas.loops.find((l) => l.id === selectedLoopIds[0]) ?? null
    : null;

  return (
    <>
      {!activeCanvas ? (
        <CanvasLobby
          workspaceName={workspaceName}
          canvases={canvases}
          lastSavedAt={lastSavedAt}
          onOpenCanvas={handleOpenCanvas}
          onCreateCanvas={() => void handleCreateCanvas()}
          onRenameCanvas={handleRenameCanvasById}
          onDuplicateCanvas={(folderName) => void handleDuplicateCanvas(folderName)}
          onDeleteCanvas={(folderName) => void handleDeleteCanvas(folderName)}
          onOpenWorkspace={() => setWorkspaceModalOpen(true)}
        />
      ) : (
        <div
          className="app-shell flex flex-col overflow-hidden bg-[#101310] text-[#eaf0e5]"
          data-layout-mode={layout.layoutMode}
          data-orientation={layout.orientation}
          data-transport={transportStatus}
          data-loop-count={activeCanvas.loops.length}
          data-non-loop-count={activeCanvas.loops.filter((l) => isNonLoopKind(l.kind)).length}
          data-beam-count={computeProximityBeams(activeCanvas.loops).length}
          data-waiting-count={waitingLoopIds.length}
        >
          <TopBar
            canvasName={activeCanvas.name}
            folderName={activeCanvas.folderName}
            onRenameCanvas={(name) => updateActiveCanvas((c) => ({ ...c, name }), { immediate: true })}
            onBackToLobby={handleBackToLobby}
            onOpenWorkspace={() => setWorkspaceModalOpen(true)}
            onOpenLibraries={() => {
              setLibrariesTab('audio');
              setHardwareIoOpen(false);
              setLibrariesOpen((v) => !v);
            }}
            onOpenHardwareIo={() => {
              setLibrariesOpen(false);
              setHardwareIoOpen((v) => !v);
            }}
            onTogglePerformance={() => setPerformanceOpen((v) => !v)}
            onOpenShortcuts={() => setShortcutsOpen(true)}
            onUndo={handleUndo}
            onRedo={handleRedo}
            canUndo={canUndo}
            canRedo={canRedo}
            lastSavedAt={lastSavedAt}
            librariesOpen={librariesOpen}
            hardwareIoOpen={hardwareIoOpen}
            performanceOpen={performanceOpen}
            loopCount={activeCanvas.loops.length}
            rootCount={getRootLoops(activeCanvas.loops.filter((l) => !isNonLoopKind(l.kind))).length}
            maxDepth={activeCanvas.loops.reduce(
              (max, loop) => Math.max(max, getLoopDepth(activeCanvas.loops, loop.id)),
              0,
            )}
            autoInspectorOnNodeClick={autoInspectorOnNodeClick}
            onToggleAutoInspector={handleToggleAutoInspector}
            layoutMode={layout.layoutMode}
            inspectorOpen={inspectorOpen && Boolean(primarySelectedNode)}
            hasSelectedNode={Boolean(primarySelectedNode)}
            onToggleInspector={() => setInspectorOpen((v) => !v)}
          />

          <main className="relative flex-1 min-h-0 flex overflow-hidden">
            <LoopCanvas
              canvasId={activeCanvas.id}
              bpm={activeCanvas.bpm}
              loops={activeCanvas.loops}
              triggerConnections={activeCanvas.triggerConnections ?? []}
              selectedLoopIds={selectedLoopIds}
              playingRootIds={playingRootIds}
              auditioningIds={auditioningIds}
              waitingLoopIds={waitingLoopIds}
              receivingInputIds={receivingInputIds}
              focusRequest={focusRequest}
              resetViewNonce={resetViewNonce}
              zoomCommand={zoomCommand}
              recentlyAddedId={recentlyAddedId}
              onSelectLoops={setSelectedLoopIds}
              onNodeClick={handleNodeClick}
              onEmptyCanvasClick={handleEmptyCanvasClick}
              onToggleRootPlay={handleToggleRootPlay}
              onToggleAudition={handleToggleAudition}
              onTogglePoint={handleTogglePoint}
              onSpawnChildLoop={handleSpawnChildLoop}
              onAddTriggerConnection={handleAddTriggerConnection}
              onToggleNonLoopEnabled={handleToggleNonLoopEnabled}
              onFireButtonTrigger={handleFireButtonTrigger}
              onSpawnRootLoopAtCoords={handleSpawnRootLoopAtCoords}
              onSpawnNonLoopAtCoords={handleSpawnNonLoopAtCoords}
              onResizeNode={handleResizeNode}
              onToggleHardwareLive={handleToggleHardwareLive}
              onToggleLoopMode={handleToggleLoopMode}
              onMoveSelectedLoops={handleMoveSelectedLoops}
              onDeleteLoop={handleRequestDeleteBranch}
              onTransportReadout={(beats, secs) => {
                setBeatPosition(beats);
                setElapsedSeconds(secs);
              }}
            />

            {inspectorOpen && primarySelectedNode && (() => {
              const selectedRuntime = transportEngine.getRuntime(primarySelectedNode.id);
              const presentation = layout.inspectorPresentation;
              const wrapperClass =
                presentation === 'sheet'
                  ? 'absolute inset-x-0 bottom-0 z-30 flex flex-col max-h-[68dvh]'
                  : presentation === 'drawer'
                    ? 'absolute right-0 top-0 bottom-0 z-30 flex h-full w-[min(324px,86vw)]'
                    : 'flex h-full shrink-0 z-20';
              return (
                <>
                  {presentation !== 'docked' && (
                    <div
                      data-testid="inspector-backdrop"
                      aria-hidden="true"
                      onClick={() => setInspectorOpen(false)}
                      className="absolute inset-0 z-20 bg-black/45"
                    />
                  )}
                  <div className={wrapperClass}>
                    <InspectorPanel
                      presentation={presentation}
                      folderName={activeCanvas.folderName}
                      bpm={activeCanvas.bpm}
                      timeSignature={activeCanvas.timeSignature ?? '4/4'}
                      loops={activeCanvas.loops}
                      selectedLoop={primarySelectedNode}
                      isRootPlaying={playingRootIds.includes(primarySelectedNode.id)}
                      isAuditioning={auditioningIds.includes(primarySelectedNode.id)}
                      isWaiting={waitingLoopIds.includes(primarySelectedNode.id)}
                      isReceivingInput={receivingInputIds.includes(primarySelectedNode.id)}
                      waitingPointIndex={selectedRuntime.waitingPointIndex}
                      canDeleteLoop={activeCanvas.loops.length > 1}
                      onClose={() => setInspectorOpen(false)}
                      onUpdateLoop={handleUpdateLoop}
                      onResizePoints={handleResizePoints}
                      onTogglePoint={handleTogglePoint}
                      onAddChild={handleAddChildByButton}
                      onDuplicateNode={(id) => handleDuplicateNodes([id])}
                      onFocusLoop={handleFocusLoop}
                      triggerConnections={activeCanvas.triggerConnections ?? []}
                      onRemoveTriggerConnection={handleRemoveTriggerConnection}
                      midiLearnButtonNodeId={midiLearnButtonNodeId}
                      onToggleButtonMidiLearn={handleToggleButtonMidiLearn}
                      onFireButtonTrigger={handleFireButtonTrigger}
                      onOpenAssetBrowser={(id) => setAssetBrowserLoopId(id)}
                      onDeleteBranch={handleRequestDeleteBranch}
                      onToggleRootPlay={handleToggleRootPlay}
                      onToggleAudition={handleToggleAudition}
                      onOpenLibrary={handleOpenLibrary}
                      onOpenHardwareIo={handleOpenHardwareIo}
                    />
                  </div>
                </>
              );
            })()}
          </main>

          <BottomBar
            mode="canvas"
            layoutMode={layout.layoutMode}
            transportStatus={transportStatus}
            bpm={activeCanvas.bpm}
            timeSignature={activeCanvas.timeSignature ?? '4/4'}
            metronomeEnabled={Boolean(activeCanvas.metronome?.enabled)}
            metronomeFlash={metronomeFlash}
            countInBeatsRemaining={countInBeatsRemaining}
            masterVolume={activeCanvas.masterVolume}
            beatPosition={beatPosition}
            elapsedSeconds={elapsedSeconds}
            onPlay={handlePlay}
            onPause={handlePause}
            onStop={handleStop}
            onChangeBpm={(bpm, commitImmediate) => {
              const clamped = clampBpm(bpm);
              updateActiveCanvas(
                (c) => ({ ...c, bpm: clamped }),
                { immediate: Boolean(commitImmediate), coalesceKey: commitImmediate ? undefined : 'bpm' },
              );
            }}
            onToggleMetronome={() =>
              updateActiveCanvas(
                (c) => ({
                  ...c,
                  metronome: {
                    ...(c.metronome ?? DEFAULT_METRONOME),
                    enabled: !(c.metronome?.enabled ?? false),
                  },
                }),
                { immediate: true },
              )
            }
            onChangeVolume={(masterVolume) =>
              updateActiveCanvas((c) => ({ ...c, masterVolume }), { coalesceKey: 'master-vol' })
            }
          />
        </div>
      )}

      {activeCanvas && (
        <PerformanceDrawer
          open={performanceOpen}
          onClose={() => setPerformanceOpen(false)}
          timeSignature={activeCanvas.timeSignature ?? '4/4'}
          onChangeTimeSignature={(sig: TimeSignature) =>
            updateActiveCanvas((c) => ({ ...c, timeSignature: sig }), { immediate: true })
          }
          swing={activeCanvas.swing ?? 0}
          onChangeSwing={(swing) =>
            updateActiveCanvas((c) => ({ ...c, swing }), { coalesceKey: 'swing' })
          }
          launchQuantization={activeCanvas.launchQuantization ?? 'bar'}
          onChangeLaunchQuantization={(q: LaunchQuantization) =>
            updateActiveCanvas((c) => ({ ...c, launchQuantization: q }), { immediate: true })
          }
          metronome={activeCanvas.metronome ?? DEFAULT_METRONOME}
          onChangeMetronome={(patch: Partial<MetronomeConfig>) =>
            updateActiveCanvas(
              (c) => ({
                ...c,
                metronome: { ...(c.metronome ?? DEFAULT_METRONOME), ...patch },
              }),
              { immediate: true },
            )
          }
          metronomeFlash={Boolean(metronomeFlash)}
          crossfader={activeCanvas.crossfader ?? 0.5}
          onChangeCrossfader={(val) =>
            updateActiveCanvas((c) => ({ ...c, crossfader: val }), { coalesceKey: 'crossfader' })
          }
          scenes={activeCanvas.scenes ?? []}
          activeSceneId={activeSceneId}
          onSaveScene={handleSaveScene}
          onLaunchScene={handleLaunchScene}
          onDeleteScene={(sceneId) =>
            updateActiveCanvas(
              (c) => ({ ...c, scenes: (c.scenes ?? []).filter((s) => s.id !== sceneId) }),
              { immediate: true },
            )
          }
          onPrevScene={handlePrevScene}
          onNextScene={handleNextScene}
          midiMappings={activeCanvas.midiMappings ?? []}
          learningTarget={learningTarget}
          onStartMidiLearn={setLearningTarget}
          onDeleteMidiMapping={(id) =>
            updateActiveCanvas(
              (c) => ({ ...c, midiMappings: (c.midiMappings ?? []).filter((m) => m.id !== id) }),
              { immediate: true },
            )
          }
          onClearMidiMappings={() =>
            updateActiveCanvas((c) => ({ ...c, midiMappings: [] }), { immediate: true })
          }
          selectedNode={primarySelectedNode}
          loops={activeCanvas.loops}
          onExportWav={(bars) => void handleExportWav(bars)}
          onExportYaml={handleExportYaml}
          isExportingWav={isExportingWav}
        />
      )}

      <ToastHost toasts={toasts} onDismiss={dismissToast} />
      <ShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />

      {/* Custom confirm dialog for deleting Root loop or Master Out */}
      {confirmDeleteNode && (
        <div
          data-testid="confirm-delete-modal"
          className="fixed inset-0 z-[140] flex items-center justify-center bg-black/65 p-4"
          onClick={() => setConfirmDeleteNodeId(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Confirm node deletion"
            className="w-full max-w-sm rounded-xl border border-[#5d3733] bg-[#171c16] p-4 space-y-3 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="text-sm font-medium text-[#f2f6ee]">
              Delete "{confirmDeleteNode.name}"?
            </h2>
            <p className="text-xs text-[#aebaa7]">
              {confirmDeleteNode.kind === 'masterOut'
                ? 'Removing Master Out disconnects the main output bus until you add another one. You can undo with Ctrl+Z.'
                : 'Deleting a root loop also removes any child loops attached to it. You can undo with Ctrl+Z.'}
            </p>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setConfirmDeleteNodeId(null)}
                className="px-3 py-1.5 rounded-md border border-[#323d2f] bg-[#1d241b] text-xs text-[#dce5d5] hover:bg-[#263024] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                data-testid="confirm-delete-node-btn"
                onClick={() => {
                  const id = confirmDeleteNode.id;
                  setConfirmDeleteNodeId(null);
                  performDeleteBranch(id);
                }}
                className="px-3 py-1.5 rounded-md border border-[#924339] bg-[#3b1c17] text-xs font-medium text-[#ffb4a7] hover:bg-[#4c241d] cursor-pointer"
              >
                Delete
              </button>
            </div>
          </div>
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

      <HardwareIoPanel open={hardwareIoOpen} onClose={() => setHardwareIoOpen(false)} />

      {activeCanvas && assetBrowserLoopId && (() => {
        const target = activeCanvas.loops.find((l) => l.id === assetBrowserLoopId);
        if (!target || (target.kind !== 'audio' && target.kind !== 'midi' && target.kind !== 'curve')) return null;
        return (
          <AssetLibraryModal
            isOpen={true}
            folderName={activeCanvas.folderName}
            targetLoopName={target.name}
            targetKind={target.kind}
            onClose={() => setAssetBrowserLoopId(null)}
            onSelectAsset={handleSelectAssetFromBrowser}
          />
        );
      })()}

      {activeCanvas && (
        <LibrariesPanel
          open={librariesOpen}
          initialTab={librariesTab}
          folderName={activeCanvas.folderName}
          bpm={activeCanvas.bpm}
          loops={activeCanvas.loops}
          selectedLoopId={selectedLoopIds[0] ?? null}
          onClose={() => setLibrariesOpen(false)}
          onLoadClipIntoLoop={handleLoadClipIntoLoop}
        />
      )}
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
