import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import type { FxType, LoopKind, LoopMode, LoopNode, NonLoopKind, StudioCanvas, TransportStatus } from './types/loop';
import {
  clampDivisions,
  collectSubtreeIds,
  createBlankCanvas,
  createChildLoop,
  createNonLoopNode,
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
  applyNodeResize,
  computeProximityBeams,
  isNonLoopKind,
} from './utils/proximityMath';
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
import type { LibraryClipKind } from './types/hardware';
import type { AudioLoopData, CurvePoint, MidiLoopData } from './types/loop';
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

function QwnsrApp() {
  const [workspaceName, setWorkspaceName] = useState('default');
  const [canvases, setCanvases] = useState<StudioCanvas[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [activeCanvasId, setActiveCanvasId] = useState<string | null>(null);
  const [workspaceModalOpen, setWorkspaceModalOpen] = useState(false);
  const [hardwareIoOpen, setHardwareIoOpen] = useState(false);
  const [librariesOpen, setLibrariesOpen] = useState(false);
  const [librariesTab, setLibrariesTab] = useState<LibraryClipKind>('audio');

  const [selectedLoopIds, setSelectedLoopIds] = useState<string[]>([]);
  const [transportStatus, setTransportStatus] = useState<TransportStatus>('stopped');
  const [playingRootIds, setPlayingRootIds] = useState<string[]>([]);
  const [auditioningIds, setAuditioningIds] = useState<string[]>([]);
  const [waitingLoopIds, setWaitingLoopIds] = useState<string[]>([]);
  const [receivingInputIds, setReceivingInputIds] = useState<string[]>([]);
  const [beatPosition, setBeatPosition] = useState(0);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  const [autoInspectorOnNodeClick, setAutoInspectorOnNodeClick] = useState(true);
  const [inspectorOpen, setInspectorOpen] = useState(true);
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
    void hardwareIoEngine.initialize();
  }, []);

  const activeCanvas = useMemo(
    () => (activeCanvasId ? canvases.find((c) => c.id === activeCanvasId) ?? null : null),
    [canvases, activeCanvasId],
  );

  // Wire hardware MIDI output & incoming MIDI note routing
  useEffect(() => {
    const outHandler = (loop: LoopNode, pitch: number, durationSec: number, velocity: number) => {
      if (loop.midiOutputDeviceId) {
        hardwareIoEngine.sendMidiNote(loop.midiOutputDeviceId, pitch, durationSec, velocity);
      }
    };
    transportEngine.onMidiNoteOut = outHandler;

    const unsubIn = hardwareIoEngine.onMidiNoteIn((ev) => {
      if (ev.type !== 'noteon' || !activeCanvas) return;
      // Forward live hardware MIDI notes into armed midiInput non-loop nodes (which beam downstream via proximity)
      const midiInNodes = activeCanvas.loops.filter(
        (l) =>
          l.kind === 'midiInput' &&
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

      const targets = activeCanvas.loops.filter(
        (l) =>
          l.kind === 'midi' &&
          (l.midiInputDeviceId === ev.deviceId ||
            (!l.midiInputDeviceId && selectedLoopIds.includes(l.id))),
      );
      for (const loop of targets) {
        if (!loop.muteSound) {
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

    return () => {
      if (transportEngine.onMidiNoteOut === outHandler) {
        transportEngine.onMidiNoteOut = null;
      }
      unsubIn();
    };
  }, [activeCanvas, selectedLoopIds]);

  // Sync transport & audio engine with active canvas and preload audio samples
  useEffect(() => {
    if (!activeCanvas) return;
    transportEngine.folderName = activeCanvas.folderName;
    transportEngine.setLoops(activeCanvas.loops);
    transportEngine.setDataConnections(activeCanvas.dataConnections ?? []);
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
  }, []);

  // Poll transport state lightly while active so button states never drift out of sync with incoming signals
  useEffect(() => {
    if (!activeCanvas) {
      setWaitingLoopIds([]);
      setReceivingInputIds([]);
      setPlayingRootIds([]);
      setAuditioningIds([]);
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
      kind: LoopKind = 'empty',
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
    (worldX: number, worldY: number, mode: LoopMode = 'continuous', kind: LoopKind = 'empty') => {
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
      const newNode = createNonLoopNode(kind, worldX, worldY, activeCanvas.loops.length, options);
      const nextLoops = resolveNodeCollisions([...activeCanvas.loops, newNode], new Set([newNode.id]));
      updateActiveCanvas((c) => ({ ...c, loops: nextLoops }));
      setSelectedLoopIds([newNode.id]);
      setInspectorOpen(true);
      transportEngine.setLoops(nextLoops);
    },
    [activeCanvas, updateActiveCanvas],
  );

  const handleResizeNode = useCallback(
    (loopId: string, nextRadius: number) => {
      updateActiveCanvas((c) => {
        const nextLoops = c.loops.map((loop) => {
          if (loop.id !== loopId) return loop;
          const resized = applyNodeResize(loop, nextRadius);
          return { ...loop, ...resized };
        });
        transportEngine.setLoops(nextLoops);
        return { ...c, loops: nextLoops };
      });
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
        const resolved = resolveNodeCollisions(translated, idSet, 24);
        transportEngine.setLoops(resolved);
        return { ...c, loops: resolved };
      });
      syncTransportSnapshots();
    },
    [updateActiveCanvas, syncTransportSnapshots],
  );

  const handleUpdateLoop = useCallback(
    (loopId: string, patch: Partial<LoopNode>) => {
      updateActiveCanvas((c) => {
        const updated = c.loops.map((loop) => {
          if (loop.id !== loopId) return loop;
          const nextMode = patch.mode ?? loop.mode;
          const nextKind = patch.kind ?? loop.kind;

          let nextMidi = patch.midi !== undefined ? patch.midi : loop.midi;
          let nextAudio = patch.audio !== undefined ? patch.audio : loop.audio;
          let nextCurve = patch.curve !== undefined ? patch.curve : loop.curve;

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

          const nextFx = patch.fx !== undefined ? patch.fx : loop.fx;
          return {
            ...loop,
            ...patch,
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

      const nextConns = (activeCanvas.dataConnections ?? []).filter(
        (conn) => !removeIds.has(conn.fromLoopId) && !removeIds.has(conn.toLoopId),
      );
      for (const removedId of removeIds) {
        const removedNode = activeCanvas.loops.find((l) => l.id === removedId);
        if (removedNode?.kind === 'audioInput') {
          synthEngine.detachExternalSource(removedId);
          hardwareIoEngine.stopInputMeter(removedNode.hardwareInput?.busId || 'bus-in-stereo-1');
        }
      }

      updateActiveCanvas((c) => ({ ...c, loops: remaining, dataConnections: nextConns }));
      setSelectedLoopIds([fallbackSelection]);
      transportEngine.setLoops(remaining);
      transportEngine.setDataConnections(nextConns);
      syncTransportSnapshots();
    },
    [activeCanvas, updateActiveCanvas, syncTransportSnapshots],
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
      if (!activeCanvas) return;
      if (payload.kind === 'audio' && payload.audio.assetPath) {
        void synthEngine.fetchFreshAudioBuffer(activeCanvas.folderName, payload.audio.assetPath);
      }
      updateActiveCanvas((c) => ({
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
      }));
      setSelectedLoopIds([loopId]);
    },
    [activeCanvas, updateActiveCanvas],
  );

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
          data-non-loop-count={activeCanvas.loops.filter((l) => isNonLoopKind(l.kind)).length}
          data-beam-count={computeProximityBeams(activeCanvas.loops).length}
          data-waiting-count={waitingLoopIds.length}
        >
          <TopBar
            canvasName={activeCanvas.name}
            folderName={activeCanvas.folderName}
            onRenameCanvas={(name) => updateActiveCanvas((c) => ({ ...c, name }))}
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
            librariesOpen={librariesOpen}
            hardwareIoOpen={hardwareIoOpen}
            loopCount={activeCanvas.loops.length}
            rootCount={getRootLoops(activeCanvas.loops.filter((l) => !isNonLoopKind(l.kind))).length}
            maxDepth={activeCanvas.loops.reduce(
              (max, loop) => Math.max(max, getLoopDepth(activeCanvas.loops, loop.id)),
              0,
            )}
            autoInspectorOnNodeClick={autoInspectorOnNodeClick}
            onToggleAutoInspector={handleToggleAutoInspector}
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
              receivingInputIds={receivingInputIds}
              focusRequest={focusRequest}
              resetViewNonce={resetViewNonce}
              zoomCommand={null}
              onSelectLoops={setSelectedLoopIds}
              onNodeClick={handleNodeClick}
              onEmptyCanvasClick={handleEmptyCanvasClick}
              onToggleRootPlay={handleToggleRootPlay}
              onToggleAudition={handleToggleAudition}
              onTogglePoint={handleTogglePoint}
              onSpawnChildLoop={handleSpawnChildLoop}
              onSpawnRootLoopAtCoords={handleSpawnRootLoopAtCoords}
              onSpawnNonLoopAtCoords={handleSpawnNonLoopAtCoords}
              onResizeNode={handleResizeNode}
              onToggleHardwareLive={handleToggleHardwareLive}
              onToggleLoopMode={handleToggleLoopMode}
              onMoveSelectedLoops={handleMoveSelectedLoops}
              onDeleteLoop={handleDeleteBranch}
              onTransportReadout={(beats, secs) => {
                setBeatPosition(beats);
                setElapsedSeconds(secs);
              }}
            />

            {inspectorOpen && (() => {
              const primary = activeCanvas.loops.find((l) => l.id === selectedLoopIds[0]) ?? activeCanvas.loops[0];
              if (!primary) return null;
              const selectedRuntime = transportEngine.getRuntime(primary.id);
              return (
                <div className="flex h-full shrink-0 z-20 max-sm:absolute max-sm:right-0 max-sm:top-0 max-sm:bottom-0 max-sm:w-[min(310px,88vw)] max-sm:shadow-2xl">
                  <InspectorPanel
                    folderName={activeCanvas.folderName}
                    bpm={activeCanvas.bpm}
                    loops={activeCanvas.loops}
                    selectedLoop={primary}
                    isRootPlaying={playingRootIds.includes(primary.id)}
                    isAuditioning={auditioningIds.includes(primary.id)}
                    isWaiting={waitingLoopIds.includes(primary.id)}
                    isReceivingInput={receivingInputIds.includes(primary.id)}
                    waitingPointIndex={selectedRuntime.waitingPointIndex}
                    canDeleteLoop={activeCanvas.loops.length > 1}
                    onClose={() => setInspectorOpen(false)}
                    onUpdateLoop={handleUpdateLoop}
                    onResizePoints={handleResizePoints}
                    onTogglePoint={handleTogglePoint}
                    onAddChild={handleAddChildByButton}
                    onFocusLoop={handleFocusLoop}
                    onDeleteBranch={handleDeleteBranch}
                    onToggleRootPlay={handleToggleRootPlay}
                    onToggleAudition={handleToggleAudition}
                    onOpenLibrary={handleOpenLibrary}
                    onOpenHardwareIo={handleOpenHardwareIo}
                  />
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

      <HardwareIoPanel open={hardwareIoOpen} onClose={() => setHardwareIoOpen(false)} />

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
