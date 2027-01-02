import type { TriggerConnection } from '../types/loop';
import { mergeTriggerConnections } from '../utils/loopMath';
import { createAudioEdgeDetectorState, evaluateAudioThresholdCrossing, matchesMidiTriggerFilter, normalizeSignalToTriggerData, type AudioEdgeDetectorState } from './signalToTrigger';
import { matchesButtonMidiNote, normalizeButtonData, type IncomingMidiNoteLike } from './buttonNode';
import type {
  CurveLoopData,
  DataConnection,
  DataSignalType,
  LaunchQuantization,
  LoopNode,
  LoopRuntimeState,
  MetronomeConfig,
  MidiLoopData,
  MidiNoteEvent,
  ProximityBeam,
  SignalPulse,
  TimeSignature,
  TransportStatus,
} from '../types/loop';
import {
  DEFAULT_METRONOME,
  applySwingToBeat,
  clampCrossfader,
  clampSwing,
  getBeatsPerBar,
  getEffectiveNodeGain,
  getMetronomeClickStepBeats,
  getMetronomeClicksPerBar,
  getNextQuantizedBeat,
  isNodeEffectivelyMuted,
} from '../utils/dawMath';
import {
  clamp01,
  didCrossPhase,
  getEffectiveDurationBeats,
  getEffectiveDurationSeconds,
  getPointPhase,
  isDataLoopKind,
  sampleCurveValue,
} from '../utils/loopMath';
import { computeProximityBeams, getNodeOutputSignal, isNonLoopKind, isTriggerEmitterNonLoop } from '../utils/proximityMath';
import { synthEngine } from '../audio/synthEngine';
import {
  RetrospectiveAudioBuffer,
  RetrospectiveCurveBuffer,
  RetrospectiveMidiBuffer,
} from './retrospectiveBuffer';

export interface TransportStepResult {
  beatPosition: number;
  elapsedSeconds: number;
  status: TransportStatus;
  playingRootIds: string[];
  waitingLoopIds: string[];
  auditioningIds: string[];
  receivingInputIds: string[];
}

export type BufferCommitEvent =
  | { kind: 'midi'; loopId: string; notes: MidiNoteEvent[]; lengthBeats: number }
  | { kind: 'curve'; loopId: string; points: CurveLoopData['points'] }
  | { kind: 'audio'; loopId: string; samples: Float32Array; sampleRate: number; durationSec: number }
  | { kind: 'clear'; loopId: string; dataType: 'audio' | 'midi' | 'curve' };

function makeInitialRuntime(numPoints: number): LoopRuntimeState {
  return {
    phase: 0,
    isRootPlaying: false,
    isTriggeredRunning: false,
    isWaiting: false,
    waitingPointIndex: null,
    waitingForChildIds: [],
    isAuditioning: false,
    auditionPhase: 0,
    ringPulse: 0,
    pointPulses: new Array(Math.max(1, numPoints)).fill(0),
    activeMidiNotes: [],
    isReceivingInput: false,
    isOutputActive: false,
    isPassingThrough: false,
    currentCurveValue: null,
    incomingPulse: 0,
    outgoingPulse: 0,
  };
}

/**
 * Real-time multi-root loop transport supporting:
 * - True three-state transport: stopped | playing | paused
 * - Musical (beats/bars) AND wall-clock (hours/minutes/seconds) durations for ALL loops
 * - Recursive waiting loops
 * - Trigger retriggering (rejigger) controlled per loop via `retriggerOnTrigger` (default true)
 * - Formalized loop kinds: empty | trigger | audio | midi | curve
 * - Central I/O data connections with passthrough & retrospective ring-buffer recording
 * - Triggers are ignored while a loop has live incoming signal on its central Input handle
 */
export class TransportEngine {
  public status: TransportStatus = 'stopped';
  public bpm = 112;
  public timeSignature: TimeSignature = '4/4';
  public swing = 0;
  public launchQuantization: LaunchQuantization = 'bar';
  public crossfader = 0.5;
  public metronome: MetronomeConfig = { ...DEFAULT_METRONOME };
  public countInBeatsRemaining = 0;
  public lastMetronomeBeatIndex = -1;
  public metronomeFlash = 0;
  public totalBeats = 0;
  public totalSeconds = 0;
  public folderName = 'canvas-1';
  public runtime: Map<string, LoopRuntimeState> = new Map();
  public pulses: SignalPulse[] = [];

  /** Callback invoked when retrospective recording clears or commits a loop's buffer. */
  public onBufferEvent: ((event: BufferCommitEvent) => void) | null = null;
  /** Callback invoked when a MIDI loop fires a note so hardware MIDI outputs can receive it. */
  public onMidiNoteOut: ((loop: LoopNode, pitch: number, durationSec: number, velocity: number) => void) | null = null;
  /** Callback invoked when a metronome click fires (accented on beat 1). */
  public onMetronomeBeat: ((beatInBar: number, isAccent: boolean, isCountIn: boolean) => void) | null = null;
  /** Callback invoked when a loop's follow action triggers after N bars. */
  public onFollowAction: ((loop: LoopNode, action: 'stop' | 'playNext' | 'randomScene') => void) | null = null;
  /** Callback invoked when an incoming trigger toggles a non-loop node's enabled/disabled state. */
  public onNodeEnabledChange: ((nodeId: string, enabled: boolean) => void) | null = null;

  private pulseSeq = 1;
  private loops: LoopNode[] = [];
  private dataConnections: DataConnection[] = [];
  private triggerConnections: TriggerConnection[] = [];
  private s2tDetectors = new Map<string, AudioEdgeDetectorState>();
  public proximityBeams: ProximityBeam[] = [];
  private pendingActions: Array<
    | { targetBeat: number; type: 'toggleRoot'; rootId: string }
    | { targetBeat: number; type: 'launchScene'; sceneId: string }
    | { targetBeat: number; type: 'punchIn'; loopId: string }
  > = [];
  private sceneLaunchCallback: ((sceneId: string) => void) | null = null;
  private loopBarsPlayed = new Map<string, number>();

  // Monotonic clock used for retrospective capture windows (advances whenever receiving input)
  private captureBeatClock = 0;
  private externalInputIds = new Set<string>();
  private audioCaptureBuffers = new Map<string, RetrospectiveAudioBuffer>();
  private midiCaptureBuffers = new Map<string, RetrospectiveMidiBuffer>();
  private curveCaptureBuffers = new Map<string, RetrospectiveCurveBuffer>();
  private curveInputValues = new Map<string, number>();

  public setSceneLaunchHandler(handler: ((sceneId: string) => void) | null) {
    this.sceneLaunchCallback = handler;
  }

  public setDawSettings(settings: {
    timeSignature?: TimeSignature;
    swing?: number;
    launchQuantization?: LaunchQuantization;
    crossfader?: number;
    metronome?: MetronomeConfig;
  }) {
    if (settings.timeSignature) this.timeSignature = settings.timeSignature;
    if (typeof settings.swing === 'number') this.swing = clampSwing(settings.swing);
    if (settings.launchQuantization) this.launchQuantization = settings.launchQuantization;
    if (typeof settings.crossfader === 'number') {
      this.crossfader = clampCrossfader(settings.crossfader);
    }
    if (settings.metronome) {
      this.metronome = { ...settings.metronome };
    }
    synthEngine.syncProximityGraph(this.loops, this.proximityBeams, this.crossfader);
  }

  public queueToggleRoot(rootId: string): boolean {
    if (this.status !== 'playing' || this.launchQuantization === 'off') {
      return this.toggleRoot(rootId);
    }
    const targetBeat = getNextQuantizedBeat(this.totalBeats, this.launchQuantization, this.timeSignature);
    if (targetBeat <= this.totalBeats + 1e-4) {
      return this.toggleRoot(rootId);
    }
    this.pendingActions = this.pendingActions.filter((a) => !(a.type === 'toggleRoot' && a.rootId === rootId));
    this.pendingActions.push({ targetBeat, type: 'toggleRoot', rootId });
    return true;
  }

  public queueSceneLaunch(sceneId: string) {
    if (this.status !== 'playing' || this.launchQuantization === 'off') {
      this.sceneLaunchCallback?.(sceneId);
      return;
    }
    const targetBeat = getNextQuantizedBeat(this.totalBeats, this.launchQuantization, this.timeSignature);
    if (targetBeat <= this.totalBeats + 1e-4) {
      this.sceneLaunchCallback?.(sceneId);
      return;
    }
    this.pendingActions = this.pendingActions.filter((a) => a.type !== 'launchScene');
    this.pendingActions.push({ targetBeat, type: 'launchScene', sceneId });
  }

  public queuePunchInRecord(loopId: string) {
    if (this.status !== 'playing' || this.launchQuantization === 'off') {
      this.beginExternalInput(loopId);
      return;
    }
    const targetBeat = getNextQuantizedBeat(this.totalBeats, this.launchQuantization, this.timeSignature);
    if (targetBeat <= this.totalBeats + 1e-4) {
      this.beginExternalInput(loopId);
      return;
    }
    this.pendingActions.push({ targetBeat, type: 'punchIn', loopId });
  }

  public hasPendingActions(): boolean {
    return this.pendingActions.length > 0;
  }

  public get isPlaying(): boolean {
    return this.status === 'playing';
  }

  public setLoops(loops: LoopNode[]) {
    this.loops = loops;
    const validIds = new Set(loops.map((l) => l.id));

    for (const id of this.runtime.keys()) {
      if (!validIds.has(id)) {
        synthEngine.stopAudioLoop(id);
        this.runtime.delete(id);
        this.externalInputIds.delete(id);
        this.audioCaptureBuffers.delete(id);
        this.midiCaptureBuffers.delete(id);
        this.curveCaptureBuffers.delete(id);
        this.curveInputValues.delete(id);
      }
    }

    for (const loop of loops) {
      const existing = this.runtime.get(loop.id);
      if (!existing) {
        this.runtime.set(loop.id, makeInitialRuntime(loop.numPoints));
      } else {
        if (existing.pointPulses.length !== loop.numPoints) {
          const nextPulses = new Array(Math.max(1, loop.numPoints)).fill(0);
          for (let i = 0; i < Math.min(nextPulses.length, existing.pointPulses.length); i++) {
            nextPulses[i] = existing.pointPulses[i];
          }
          existing.pointPulses = nextPulses;
        }
        if (existing.isWaiting) {
          existing.waitingForChildIds = existing.waitingForChildIds.filter((id) => validIds.has(id));
          if (existing.waitingForChildIds.length === 0) {
            existing.isWaiting = false;
            existing.waitingPointIndex = null;
          }
        }
      }
    }

    this.proximityBeams = computeProximityBeams(this.loops);
    synthEngine.syncProximityGraph(this.loops, this.proximityBeams, this.crossfader);
    this.recomputeSignalRouting(0);
    this.syncGlobalStatus();
  }

  public getProximityBeams(): ProximityBeam[] {
    return this.proximityBeams;
  }

  public setDataConnections(connections: DataConnection[]) {
    this.dataConnections = connections;
  }

  public getDataConnections(): DataConnection[] {
    return this.dataConnections;
  }

  public setTriggerConnections(connections: TriggerConnection[]) {
    this.triggerConnections = connections;
  }

  public getTriggerConnections(): TriggerConnection[] {
    return this.triggerConnections;
  }

  public getRuntime(loopId: string): LoopRuntimeState {
    let state = this.runtime.get(loopId);
    if (!state) {
      state = makeInitialRuntime(0);
      this.runtime.set(loopId, state);
    }
    return state;
  }

  private getLoopById(loopId: string): LoopNode | undefined {
    return this.loops.find((l) => l.id === loopId);
  }

  private getOutgoingSignalEdges(
    loopId: string,
  ): Array<{ toLoopId: string; dataType: DataSignalType; proximity: number; effectiveGain: number }> {
    const src = this.getLoopById(loopId);
    if (!src) return [];
    const outSig = getNodeOutputSignal(src);
    if (!outSig) return [];

    const byTarget = new Map<string, { toLoopId: string; dataType: DataSignalType; proximity: number; effectiveGain: number }>();

    // Primary: spatial proximity beams
    for (const beam of this.proximityBeams) {
      if (beam.fromId === loopId && beam.dataType === outSig) {
        byTarget.set(beam.toId, {
          toLoopId: beam.toId,
          dataType: beam.dataType,
          proximity: beam.proximity,
          effectiveGain: beam.effectiveGain,
        });
      }
    }

    // Backwards-compatible explicit connections (for legacy canvases/tests)
    for (const c of this.dataConnections) {
      if (c.fromLoopId === loopId && c.dataType === outSig && !byTarget.has(c.toLoopId)) {
        const dst = this.getLoopById(c.toLoopId);
        if (dst && dst.kind === src.kind) {
          byTarget.set(c.toLoopId, {
            toLoopId: c.toLoopId,
            dataType: c.dataType,
            proximity: 1,
            effectiveGain: src.volume,
          });
        }
      }
    }

    return [...byTarget.values()];
  }

  private syncGlobalStatus() {
    let anyRootActive = false;
    for (const loop of this.loops) {
      if (loop.parentId === null && this.getRuntime(loop.id).isRootPlaying) {
        anyRootActive = true;
        break;
      }
    }
    if (!anyRootActive && this.status !== 'paused') {
      this.status = 'stopped';
      this.totalBeats = 0;
      this.totalSeconds = 0;
    }
  }

  // --- External retrospective input API (e.g., mic audio stream, live MIDI/curve input) ---

  public beginExternalInput(loopId: string, sampleRate = 44100) {
    const loop = this.getLoopById(loopId);
    if (!loop || !isDataLoopKind(loop.kind)) return;
    this.externalInputIds.add(loopId);
    this.ensureReceivingInput(loop, sampleRate);
    // Immediately propagate passthrough state downstream
    this.recomputeSignalRouting(0);
  }

  public pushExternalAudioChunk(loopId: string, chunk: Float32Array, sampleRate = 44100) {
    const loop = this.getLoopById(loopId);
    if (!loop || loop.kind !== 'audio') return;
    if (!this.externalInputIds.has(loopId)) {
      this.beginExternalInput(loopId, sampleRate);
    }
    let buf = this.audioCaptureBuffers.get(loopId);
    if (!buf) {
      buf = new RetrospectiveAudioBuffer(sampleRate, getEffectiveDurationSeconds(loop, this.bpm));
      this.audioCaptureBuffers.set(loopId, buf);
    }
    buf.write(chunk);
    const rt = this.getRuntime(loopId);
    rt.incomingPulse = 1;
    rt.outgoingPulse = 1;

    // Passthrough chunk to downstream connected audio loops
    this.forwardAudioChunkDownstream(loopId, chunk, sampleRate, new Set([loopId]));
  }

  public pushExternalMidiNote(loopId: string, note: Omit<MidiNoteEvent, 'id'>) {
    const loop = this.getLoopById(loopId);
    if (!loop) return;
    if (loop.kind === 'midiInput') {
      const rt = this.getRuntime(loopId);
      rt.outgoingPulse = 1;
      rt.ringPulse = 0.9;
      if (!rt.activeMidiNotes.includes(note.pitch)) {
        rt.activeMidiNotes = [...rt.activeMidiNotes.slice(-7), note.pitch];
      }
      this.forwardMidiNoteDownstream(loopId, note, new Set([loopId]));
      return;
    }
    if (loop.kind !== 'midi') return;
    if (!this.externalInputIds.has(loopId)) {
      this.beginExternalInput(loopId);
    }
    this.recordAndForwardMidiNote(loop, note, new Set());
  }

  public pushExternalCurveValue(loopId: string, value: number) {
    const loop = this.getLoopById(loopId);
    if (!loop || loop.kind !== 'curve') return;
    if (!this.externalInputIds.has(loopId)) {
      this.beginExternalInput(loopId);
    }
    const clamped = clamp01(value);
    this.curveInputValues.set(loopId, clamped);
    this.recordAndForwardCurveValue(loop, clamped, new Set());
  }

  public endExternalInput(loopId: string) {
    if (!this.externalInputIds.has(loopId)) return;
    this.externalInputIds.delete(loopId);
    // Recompute routing immediately so receiving loops stop & commit trailing buffer
    this.recomputeSignalRouting(0);
  }

  // --- Transport controls ---

  public startRoot(rootId: string, resumeFromCurrent = false) {
    const root = this.loops.find((l) => l.id === rootId && l.parentId === null);
    if (!root) return;
    const rt = this.getRuntime(root.id);

    // Ignore triggers/start while receiving incoming signal on a data loop
    if (rt.isReceivingInput) return;

    synthEngine.ensureContext();

    if (!resumeFromCurrent) {
      rt.phase = 0;
      rt.isWaiting = false;
      rt.waitingPointIndex = null;
      rt.waitingForChildIds = [];
    }

    rt.isRootPlaying = true;
    rt.isTriggeredRunning = false;
    rt.ringPulse = 1;
    this.status = 'playing';

    if (!resumeFromCurrent) {
      this.startLoopMedia(root, 0);
      this.fireLoopPoint(root, 0, true);
    } else if (root.kind === 'audio' && root.audio && !root.muteSound) {
      synthEngine.startAudioLoop(root.id, this.folderName, root.audio, root.volume, rt.phase);
    }
    this.recomputeSignalRouting(0);
  }

  public stopRoot(rootId: string) {
    const root = this.loops.find((l) => l.id === rootId);
    if (!root) return;
    const rt = this.getRuntime(root.id);
    rt.isRootPlaying = false;
    rt.phase = 0;
    rt.isWaiting = false;
    rt.waitingPointIndex = null;
    rt.waitingForChildIds = [];
    rt.activeMidiNotes = [];
    rt.currentCurveValue = null;
    synthEngine.stopAudioLoop(root.id);

    const stack = [root.id];
    const visited = new Set<string>();
    while (stack.length > 0) {
      const currentId = stack.pop()!;
      if (visited.has(currentId)) continue;
      visited.add(currentId);
      for (const child of this.loops) {
        if (child.parentId === currentId) {
          const crt = this.getRuntime(child.id);
          crt.isTriggeredRunning = false;
          crt.isWaiting = false;
          crt.waitingPointIndex = null;
          crt.waitingForChildIds = [];
          crt.phase = 0;
          crt.activeMidiNotes = [];
          crt.currentCurveValue = null;
          synthEngine.stopAudioLoop(child.id);
          stack.push(child.id);
        }
      }
    }
    this.pulses = this.pulses.filter((p) => !visited.has(p.fromLoopId) && !visited.has(p.toLoopId));
    this.recomputeSignalRouting(0);
    this.syncGlobalStatus();
  }

  public toggleRoot(rootId: string): boolean {
    const rt = this.getRuntime(rootId);
    if (rt.isReceivingInput) return false;
    if (rt.isRootPlaying && this.status === 'playing') {
      this.stopRoot(rootId);
      return false;
    }
    this.startRoot(rootId, false);
    return true;
  }

  public startGlobal() {
    synthEngine.ensureContext();
    const roots = this.loops.filter((l) => l.parentId === null);
    if (roots.length === 0) return;

    if (this.status === 'paused') {
      this.resumeGlobal();
      return;
    }

    this.totalBeats = 0;
    this.totalSeconds = 0;
    this.lastMetronomeBeatIndex = -1;
    this.loopBarsPlayed.clear();
    this.pendingActions = [];
    this.status = 'playing';

    if (this.metronome.countInBars > 0 && this.status === 'playing') {
      const barBeats = getBeatsPerBar(this.timeSignature);
      this.countInBeatsRemaining = this.metronome.countInBars * barBeats;
      this.lastMetronomeBeatIndex = -1;
    } else {
      this.countInBeatsRemaining = 0;
      for (const root of roots) {
        this.startRoot(root.id, false);
      }
    }
    this.recomputeSignalRouting(0);
  }

  public resumeGlobal() {
    if (this.status !== 'paused') {
      this.startGlobal();
      return;
    }
    synthEngine.ensureContext();
    this.status = 'playing';

    let anyResumed = false;
    for (const loop of this.loops) {
      const rt = this.getRuntime(loop.id);
      if (rt.isReceivingInput) continue;
      if (loop.parentId === null && rt.isRootPlaying) {
        anyResumed = true;
        if (loop.kind === 'audio' && loop.audio && !loop.muteSound && !rt.isWaiting) {
          synthEngine.startAudioLoop(loop.id, this.folderName, loop.audio, loop.volume, rt.phase);
        }
      } else if (loop.parentId !== null && rt.isTriggeredRunning && !rt.isWaiting) {
        anyResumed = true;
        if (loop.kind === 'audio' && loop.audio && !loop.muteSound) {
          synthEngine.startAudioLoop(loop.id, this.folderName, loop.audio, loop.volume, rt.phase);
        }
      }
    }

    if (!anyResumed) {
      this.status = 'stopped';
      this.startGlobal();
    } else {
      this.recomputeSignalRouting(0);
    }
  }

  public pauseGlobal() {
    if (this.status !== 'playing') return;
    this.status = 'paused';
    synthEngine.stopAllAudioLoops();
    this.recomputeSignalRouting(0);
  }

  public stopGlobal() {
    this.status = 'stopped';
    this.totalBeats = 0;
    this.totalSeconds = 0;
    this.countInBeatsRemaining = 0;
    this.lastMetronomeBeatIndex = -1;
    this.pendingActions = [];
    this.loopBarsPlayed.clear();
    this.pulses = [];
    synthEngine.stopAllAudioLoops();
    for (const loop of this.loops) {
      const rt = this.getRuntime(loop.id);
      rt.isRootPlaying = false;
      rt.isTriggeredRunning = false;
      rt.isWaiting = false;
      rt.waitingPointIndex = null;
      rt.waitingForChildIds = [];
      rt.phase = 0;
      rt.activeMidiNotes = [];
      rt.currentCurveValue = null;
    }
    this.recomputeSignalRouting(0);
  }

  public toggleAudition(loopId: string): boolean {
    const loop = this.loops.find((l) => l.id === loopId);
    if (!loop) return false;
    const rt = this.getRuntime(loopId);
    if (rt.isAuditioning) {
      rt.isAuditioning = false;
      rt.auditionPhase = 0;
      rt.activeMidiNotes = [];
      rt.currentCurveValue = null;
      synthEngine.stopAudioLoop(loopId);
      this.recomputeSignalRouting(0);
      return false;
    }
    // While receiving incoming data, ignore playback audition triggers
    if (rt.isReceivingInput) return false;

    synthEngine.ensureContext();
    rt.isAuditioning = true;
    rt.auditionPhase = 0;
    rt.ringPulse = 0.9;
    if (rt.pointPulses.length > 0) rt.pointPulses[0] = 1;
    this.startLoopMedia(loop, 0);
    if (loop.kind === 'trigger' && !loop.muteSound) {
      synthEngine.triggerLoopPulse(loop, 1);
    } else if (loop.kind === 'midi') {
      const durSec = getEffectiveDurationSeconds(loop, this.bpm);
      this.fireMidiNotesInWindow(loop, 0, 0.0005, false, durSec);
    } else if (loop.kind === 'curve') {
      const val = sampleCurveValue(loop.curve, 0);
      rt.currentCurveValue = val;
      this.forwardCurveSampleDownstream(loop.id, val, new Set([loop.id]));
    }
    this.recomputeSignalRouting(0);
    return true;
  }

  public stopAllAuditions() {
    for (const [id, rt] of this.runtime.entries()) {
      if (rt.isAuditioning) {
        rt.isAuditioning = false;
        rt.auditionPhase = 0;
        rt.activeMidiNotes = [];
        rt.currentCurveValue = null;
        synthEngine.stopAudioLoop(id);
      }
    }
    this.recomputeSignalRouting(0);
  }

  /**
   * Manually or programmatically sends a trigger signal into a loop.
   * Respects both:
   * - `isReceivingInput`: ALWAYS ignores triggers while receiving incoming data.
   * - `retriggerOnTrigger`: if true (default), restarts/rejiggers from phase 0; if false, ignores trigger while running.
   */
  public triggerLoop(loopId: string): boolean {
    const loop = this.getLoopById(loopId);
    if (!loop) return false;
    return this.acceptTrigger(loop, null, null);
  }

  public getPlayingRootIds(): string[] {
    const ids: string[] = [];
    for (const loop of this.loops) {
      if (loop.parentId === null && this.getRuntime(loop.id).isRootPlaying) {
        ids.push(loop.id);
      }
    }
    return ids;
  }

  public getWaitingLoopIds(): string[] {
    const ids: string[] = [];
    for (const [id, rt] of this.runtime.entries()) {
      if (rt.isWaiting) ids.push(id);
    }
    return ids;
  }

  public getAuditioningIds(): string[] {
    const ids: string[] = [];
    for (const [id, rt] of this.runtime.entries()) {
      if (rt.isAuditioning) ids.push(id);
    }
    return ids;
  }

  public getReceivingInputIds(): string[] {
    const ids: string[] = [];
    for (const [id, rt] of this.runtime.entries()) {
      if (rt.isReceivingInput) ids.push(id);
    }
    return ids;
  }

  public pulsePointPreview(loop: LoopNode, pointIndex: number) {
    const rt = this.getRuntime(loop.id);
    if (pointIndex >= 0 && pointIndex < rt.pointPulses.length) {
      rt.pointPulses[pointIndex] = 0.95;
    }
    rt.ringPulse = Math.max(rt.ringPulse, 0.45);
    if (loop.kind === 'trigger' && !loop.muteSound) {
      synthEngine.triggerLoopPulse(loop, 0.85);
    }
  }

  // --- Signal routing & retrospective capture internals ---

  private isLoopActivelyEmittingBufferedData(loop: LoopNode): boolean {
    if (!isDataLoopKind(loop.kind)) return false;
    const rt = this.getRuntime(loop.id);
    if (rt.isReceivingInput) return false;
    const isPlayingGlobal =
      this.status === 'playing' &&
      !rt.isWaiting &&
      (loop.parentId === null ? rt.isRootPlaying : rt.isTriggeredRunning);
    return isPlayingGlobal || rt.isAuditioning;
  }

  private ensureReceivingInput(loop: LoopNode, sampleRate = 44100) {
    const rt = this.getRuntime(loop.id);
    if (rt.isReceivingInput) return;

    // Entering receiving state:
    // 1. Clear buffered playback and stop running
    rt.isReceivingInput = true;
    rt.isPassingThrough = true;
    rt.isOutputActive = true;
    rt.isTriggeredRunning = false;
    rt.isRootPlaying = false;
    rt.isAuditioning = false;
    rt.isWaiting = false;
    rt.waitingPointIndex = null;
    rt.waitingForChildIds = [];
    rt.phase = 0;
    rt.auditionPhase = 0;
    rt.activeMidiNotes = [];
    rt.incomingPulse = 1;
    rt.outgoingPulse = 1;
    synthEngine.stopAudioLoop(loop.id);

    // 2. Initialize retrospective ring buffer equal to the loop's duration
    if (loop.kind === 'audio') {
      const durSec = getEffectiveDurationSeconds(loop, this.bpm);
      this.audioCaptureBuffers.set(loop.id, new RetrospectiveAudioBuffer(sampleRate, durSec));
      this.onBufferEvent?.({ kind: 'clear', loopId: loop.id, dataType: 'audio' });
    } else if (loop.kind === 'midi') {
      this.midiCaptureBuffers.set(loop.id, new RetrospectiveMidiBuffer());
      this.onBufferEvent?.({ kind: 'clear', loopId: loop.id, dataType: 'midi' });
    } else if (loop.kind === 'curve') {
      this.curveCaptureBuffers.set(loop.id, new RetrospectiveCurveBuffer());
      this.onBufferEvent?.({ kind: 'clear', loopId: loop.id, dataType: 'curve' });
    }
  }

  private finalizeReceivingInput(loop: LoopNode) {
    const rt = this.getRuntime(loop.id);
    if (!rt.isReceivingInput) return;

    rt.isReceivingInput = false;
    rt.isPassingThrough = false;
    rt.isOutputActive = false;
    rt.isRootPlaying = false;
    rt.isTriggeredRunning = false;
    rt.isAuditioning = false;
    rt.activeMidiNotes = [];
    rt.currentCurveValue = null;

    if (loop.kind === 'audio') {
      const buf = this.audioCaptureBuffers.get(loop.id);
      this.audioCaptureBuffers.delete(loop.id);
      if (buf && buf.storedSamples > 0) {
        const samples = buf.extractLatest();
        const durSec = Number((samples.length / buf.sampleRate).toFixed(4));
        this.onBufferEvent?.({
          kind: 'audio',
          loopId: loop.id,
          samples,
          sampleRate: buf.sampleRate,
          durationSec: durSec,
        });
      }
    } else if (loop.kind === 'midi') {
      const buf = this.midiCaptureBuffers.get(loop.id);
      this.midiCaptureBuffers.delete(loop.id);
      const windowBeats = getEffectiveDurationBeats(loop, this.bpm);
      const notes = buf ? buf.extractWindow(this.captureBeatClock, windowBeats) : [];
      const nextMidi: MidiLoopData = {
        ...(loop.midi ?? {
          assetPath: null,
          fileName: null,
          wave: 'triangle',
          transpose: 0,
          stretchRatio: 1,
          lengthBeats: windowBeats,
          notes: [],
        }),
        lengthBeats: windowBeats,
        notes,
      };
      loop.midi = nextMidi;
      this.onBufferEvent?.({
        kind: 'midi',
        loopId: loop.id,
        notes,
        lengthBeats: windowBeats,
      });
    } else if (loop.kind === 'curve') {
      const buf = this.curveCaptureBuffers.get(loop.id);
      this.curveCaptureBuffers.delete(loop.id);
      this.curveInputValues.delete(loop.id);
      const windowBeats = getEffectiveDurationBeats(loop, this.bpm);
      const points = buf ? buf.extractWindow(this.captureBeatClock, windowBeats) : [];
      loop.curve = { points };
      this.onBufferEvent?.({
        kind: 'curve',
        loopId: loop.id,
        points,
      });
    }
  }

  private recomputeSignalRouting(beatsDelta: number) {
    // 1. Find all nodes that should currently be receiving incoming data via BFS
    const shouldReceive = new Set<string>();
    const activeSources = new Set<string>();

    for (const id of this.externalInputIds) {
      const loop = this.getLoopById(id);
      if (loop && (isDataLoopKind(loop.kind) || loop.kind === 'audioInput' || loop.kind === 'midiInput')) {
        shouldReceive.add(id);
        activeSources.add(id);
      }
    }

    for (const loop of this.loops) {
      // Armed & enabled hardware input nodes continuously emit live signal along proximity beams
      if ((loop.kind === 'audioInput' || loop.kind === 'midiInput') && loop.enabled !== false && loop.hardwareInput?.liveEnabled) {
        activeSources.add(loop.id);
      }
      if (this.isLoopActivelyEmittingBufferedData(loop)) {
        activeSources.add(loop.id);
      }
    }

    const queue = [...activeSources];
    while (queue.length > 0) {
      const srcId = queue.shift()!;
      const outgoing = this.getOutgoingSignalEdges(srcId);
      for (const edge of outgoing) {
        if (!shouldReceive.has(edge.toLoopId)) {
          shouldReceive.add(edge.toLoopId);
          // Passthrough propagates downstream immediately!
          queue.push(edge.toLoopId);
        }
      }
    }

    // 2. Apply state transitions (edge false->true clears buffer; true->false commits trailing window)
    if (shouldReceive.size > 0 && beatsDelta > 0) {
      this.captureBeatClock += beatsDelta;
    }

    for (const loop of this.loops) {
      const rt = this.getRuntime(loop.id);

      // Non-loop hardware inputs
      if (loop.kind === 'audioInput' || loop.kind === 'midiInput') {
        const live = loop.enabled !== false && (Boolean(loop.hardwareInput?.liveEnabled) || this.externalInputIds.has(loop.id));
        rt.isReceivingInput = false;
        rt.isPassingThrough = false;
        rt.isOutputActive = live;
        continue;
      }

      // Non-loop FX and Master Out nodes never clear buffers or block triggers — they mix live beams when enabled!
      if (loop.kind === 'fx' || loop.kind === 'masterOut') {
        const wantReceive = loop.enabled !== false && shouldReceive.has(loop.id);
        rt.isReceivingInput = wantReceive;
        rt.isPassingThrough = loop.kind === 'fx' && wantReceive;
        rt.isOutputActive = loop.kind === 'fx' && wantReceive;
        if (wantReceive) {
          rt.incomingPulse = Math.max(rt.incomingPulse, 0.35);
        }
        continue;
      }

      if (!isDataLoopKind(loop.kind)) {
        rt.isReceivingInput = false;
        rt.isPassingThrough = false;
        rt.isOutputActive = false;
        continue;
      }

      const wantReceive = shouldReceive.has(loop.id);
      if (wantReceive && !rt.isReceivingInput) {
        this.ensureReceivingInput(loop);
      } else if (!wantReceive && rt.isReceivingInput) {
        this.finalizeReceivingInput(loop);
      }

      const emittingOwn = this.isLoopActivelyEmittingBufferedData(loop);
      rt.isOutputActive = emittingOwn || rt.isPassingThrough;
    }
  }

  private forwardAudioChunkDownstream(
    sourceId: string,
    chunk: Float32Array,
    sampleRate: number,
    visited: Set<string>,
  ) {
    for (const edge of this.getOutgoingSignalEdges(sourceId)) {
      if (visited.has(edge.toLoopId)) continue;
      const dst = this.getLoopById(edge.toLoopId);
      if (!dst || dst.kind !== 'audio') continue;
      visited.add(dst.id);

      this.ensureReceivingInput(dst, sampleRate);
      let buf = this.audioCaptureBuffers.get(dst.id);
      if (!buf) {
        buf = new RetrospectiveAudioBuffer(sampleRate, getEffectiveDurationSeconds(dst, this.bpm));
        this.audioCaptureBuffers.set(dst.id, buf);
      }
      // Scale incoming audio samples by proximity beam gain
      const scaled = new Float32Array(chunk.length);
      for (let i = 0; i < chunk.length; i++) {
        scaled[i] = chunk[i] * edge.effectiveGain;
      }
      buf.write(scaled);
      const dstRt = this.getRuntime(dst.id);
      dstRt.incomingPulse = 1;
      dstRt.outgoingPulse = 1;

      this.forwardAudioChunkDownstream(dst.id, scaled, sampleRate, visited);
    }
  }

  private recordAndForwardMidiNote(
    targetLoop: LoopNode,
    note: Omit<MidiNoteEvent, 'id'>,
    visited: Set<string>,
  ) {
    if (visited.has(targetLoop.id)) return;
    visited.add(targetLoop.id);

    const rt = this.getRuntime(targetLoop.id);
    rt.incomingPulse = 1;
    rt.outgoingPulse = 1;
    rt.ringPulse = Math.max(rt.ringPulse, 0.45);
    if (!rt.activeMidiNotes.includes(note.pitch)) {
      rt.activeMidiNotes = [...rt.activeMidiNotes.slice(-7), note.pitch];
    }

    // Signal-to-Trigger node: when disabled, do not pass through or trigger.
    // When enabled, preserve original MIDI stream unchanged through pass-through and evaluate filter.
    if (targetLoop.kind === 'signalToTrigger') {
      if (targetLoop.enabled === false) return;
      const cfg = normalizeSignalToTriggerData(targetLoop.signalToTrigger);
      const velMidi = Math.round(Math.max(0, Math.min(1, note.velocity)) * 127);
      if (matchesMidiTriggerFilter(note.pitch, velMidi, cfg)) {
        this.fireSignalToTrigger(targetLoop);
      }
      this.forwardMidiNoteDownstream(targetLoop.id, note, visited);
      return;
    }

    // MIDI FX node transforms notes (transpose / echo) and beams them onward when enabled!
    if (targetLoop.kind === 'fx' && targetLoop.fx?.signalType === 'midi') {
      if (targetLoop.enabled === false) return;
      const fx = targetLoop.fx;
      if (fx.fxType === 'midiTranspose') {
        const shift = Math.round((fx.param1 - 0.5) * 24);
        const shiftedPitch = Math.max(0, Math.min(127, note.pitch + shift));
        const transformed = { ...note, pitch: shiftedPitch };
        this.onMidiNoteOut?.(targetLoop, transformed.pitch, 0.28, transformed.velocity * targetLoop.volume);
        this.forwardMidiNoteDownstream(targetLoop.id, transformed, visited);
      } else if (fx.fxType === 'midiEcho') {
        this.forwardMidiNoteDownstream(targetLoop.id, note, visited);
        const echoDelayMs = Math.round((0.08 + fx.param1 * 0.42) * 1000);
        const echoVel = Math.max(0.05, note.velocity * (0.3 + fx.param2 * 0.55) * targetLoop.volume);
        if (typeof window !== 'undefined') {
          window.setTimeout(() => {
            synthEngine.triggerMidiNote(note.pitch, 0.24, echoVel, 'triangle', targetLoop.volume, targetLoop.id);
            this.forwardMidiNoteDownstream(targetLoop.id, { ...note, velocity: echoVel }, new Set([targetLoop.id]));
          }, echoDelayMs);
        }
      } else {
        this.forwardMidiNoteDownstream(targetLoop.id, note, visited);
      }
      return;
    }

    this.ensureReceivingInput(targetLoop);
    let buf = this.midiCaptureBuffers.get(targetLoop.id);
    if (!buf) {
      buf = new RetrospectiveMidiBuffer();
      this.midiCaptureBuffers.set(targetLoop.id, buf);
    }
    const windowBeats = getEffectiveDurationBeats(targetLoop, this.bpm);
    buf.recordNote(note, this.captureBeatClock, windowBeats);

    // Passthrough to downstream MIDI nodes via proximity beams (velocity scaled by proximity!)
    this.forwardMidiNoteDownstream(targetLoop.id, note, visited);
  }

  private forwardMidiNoteDownstream(
    sourceId: string,
    note: Omit<MidiNoteEvent, 'id'>,
    visited: Set<string>,
  ) {
    const src = this.getLoopById(sourceId);
    const srcGain = src ? clamp01(src.volume) : 1;
    for (const edge of this.getOutgoingSignalEdges(sourceId)) {
      const dst = this.getLoopById(edge.toLoopId);
      if (!dst) continue;
      if (dst.kind === 'midi' || (dst.kind === 'fx' && dst.fx?.signalType === 'midi')) {
        const scaledVelocity = Math.max(0.04, Math.min(1, note.velocity * edge.proximity * (srcGain > 0 ? Math.max(0.2, srcGain) : 0.2)));
        this.recordAndForwardMidiNote(dst, { ...note, velocity: scaledVelocity }, visited);
      }
    }
  }

  private recordAndForwardCurveValue(
    targetLoop: LoopNode,
    value: number,
    visited: Set<string>,
  ) {
    if (visited.has(targetLoop.id)) return;
    visited.add(targetLoop.id);

    const clamped = clamp01(value);
    this.ensureReceivingInput(targetLoop);
    let buf = this.curveCaptureBuffers.get(targetLoop.id);
    if (!buf) {
      buf = new RetrospectiveCurveBuffer();
      this.curveCaptureBuffers.set(targetLoop.id, buf);
    }
    const windowBeats = getEffectiveDurationBeats(targetLoop, this.bpm);
    buf.recordSample(this.captureBeatClock, clamped, windowBeats);

    const rt = this.getRuntime(targetLoop.id);
    rt.currentCurveValue = clamped;
    rt.incomingPulse = 1;
    rt.outgoingPulse = 1;

    // Passthrough to downstream Curve loops via proximity beams
    for (const edge of this.getOutgoingSignalEdges(targetLoop.id)) {
      const dst = this.getLoopById(edge.toLoopId);
      if (dst && dst.kind === 'curve') {
        this.recordAndForwardCurveValue(dst, clamped * edge.proximity, visited);
      }
    }
  }

  private forwardCurveSampleDownstream(
    sourceId: string,
    value: number,
    visited: Set<string>,
  ) {
    for (const edge of this.getOutgoingSignalEdges(sourceId)) {
      const dst = this.getLoopById(edge.toLoopId);
      if (dst && dst.kind === 'curve') {
        this.recordAndForwardCurveValue(dst, value * edge.proximity, visited);
      }
    }
  }

  private startLoopMedia(loop: LoopNode, offsetPhase: number) {
    const effGain = getEffectiveNodeGain(loop, this.loops, this.crossfader);
    if (effGain <= 0.001) return;
    if (loop.kind === 'audio' && loop.audio?.assetPath) {
      synthEngine.startAudioLoop(loop.id, this.folderName, loop.audio, effGain, offsetPhase);
    }
  }

  private updateActiveMidiNotes(loop: LoopNode, phase: number) {
    const rt = this.getRuntime(loop.id);
    if (loop.kind !== 'midi' || !loop.midi) {
      rt.activeMidiNotes = [];
      return;
    }
    const len = Math.max(0.25, loop.midi.lengthBeats);
    const beatPos = phase * len;
    const active: number[] = [];
    for (const n of loop.midi.notes) {
      const start = ((n.startBeat % len) + len) % len;
      const end = start + Math.max(0.0625, n.durationBeats);
      if (beatPos >= start && beatPos < end) {
        active.push(Math.max(0, Math.min(127, n.pitch + loop.midi.transpose)));
      }
    }
    rt.activeMidiNotes = active;
  }

  private fireMidiNotesInWindow(
    loop: LoopNode,
    prevPhase: number,
    nextPhase: number,
    wrapped: boolean,
    loopDurationSec: number,
  ) {
    if (loop.kind !== 'midi' || !loop.midi) return;
    const len = Math.max(0.25, loop.midi.lengthBeats);
    const stretch = Math.max(0.25, loop.midi.stretchRatio || 1);
    const secPerBeat = (loopDurationSec / len) * stretch;

    const effGain = getEffectiveNodeGain(loop, this.loops, this.crossfader);
    for (const note of loop.midi.notes) {
      const swungBeat = applySwingToBeat(note.startBeat, this.swing);
      const normStart = ((swungBeat / len) % 1 + 1) % 1;
      if (didCrossPhase(prevPhase, nextPhase, normStart, wrapped)) {
        const pitch = Math.max(0, Math.min(127, note.pitch + loop.midi.transpose));
        const durSec = Math.max(0.05, note.durationBeats * secPerBeat);
        const rt = this.getRuntime(loop.id);
        rt.outgoingPulse = 1;
        rt.ringPulse = Math.max(rt.ringPulse, 0.52);

        if (effGain > 0.001) {
          synthEngine.triggerMidiNote(pitch, durSec, note.velocity, loop.midi.wave, effGain, loop.id);
        }
        this.onMidiNoteOut?.(loop, pitch, durSec, note.velocity);

        // Send MIDI note event out through proximity beams to nearby compatible MIDI nodes
        this.forwardMidiNoteDownstream(
          loop.id,
          { pitch, startBeat: 0, durationBeats: note.durationBeats, velocity: note.velocity },
          new Set([loop.id]),
        );
      }
    }
  }

  private getChildBranches(loopId: string, pointIndex: number): LoopNode[] {
    return this.loops.filter((l) => l.parentId === loopId && l.parentPointIndex === pointIndex);
  }

  private isChildStillActive(childId: string): boolean {
    const rt = this.runtime.get(childId);
    if (!rt) return false;
    return rt.isTriggeredRunning || rt.isWaiting;
  }

  /**
   * Handles a trigger arriving at `child` (from a parent circumference point or external trigger).
   * - If `child` is currently receiving live incoming signal, the trigger is ALWAYS ignored.
   * - If `child` is already running and `retriggerOnTrigger === false`, the trigger is ignored.
   * - Otherwise (not running OR `retriggerOnTrigger !== false`), starts/restarts from phase 0.
   */
  private acceptTrigger(
    child: LoopNode,
    fromLoop: LoopNode | null,
    fromPointIndex: number | null,
    visited: Set<string> = new Set(),
  ): boolean {
    const childRt = this.getRuntime(child.id);

    // Non-loop nodes receive triggers on their central round handle to toggle enabled / disabled!
    if (isNonLoopKind(child.kind)) {
      if (fromLoop) {
        this.pulses.push({
          id: this.pulseSeq++,
          fromLoopId: fromLoop.id,
          fromPointIndex: fromPointIndex ?? -1,
          toLoopId: child.id,
          progress: 0,
          durationSec: 0.22,
          color: isTriggerEmitterNonLoop(fromLoop.kind) ? fromLoop.color : child.color,
        });
      }
      const nextEnabled = child.enabled === false ? true : false;
      child.enabled = nextEnabled;
      childRt.ringPulse = 1;
      childRt.incomingPulse = 1;
      // Recompute beams with a shallow array copy so beamArrayCache invalidates immediately
      this.proximityBeams = computeProximityBeams([...this.loops]);
      synthEngine.syncProximityGraph(this.loops, this.proximityBeams, this.crossfader);
      this.onNodeEnabledChange?.(child.id, nextEnabled);
      return true;
    }

    // Rule: while there is incoming signal on a loop, triggers it receives are ignored.
    if (childRt.isReceivingInput) {
      return false;
    }

    const isAlreadyActive =
      (child.parentId === null ? childRt.isRootPlaying : childRt.isTriggeredRunning) || childRt.isWaiting;

    // Rule: if retriggerOnTrigger is switched OFF, do nothing while loop is already running.
    if (isAlreadyActive && child.retriggerOnTrigger === false) {
      return false;
    }

    // Visual trigger pulse along wire (fromPointIndex === -1 represents Signal-to-Trigger handle)
    if (fromLoop) {
      this.pulses.push({
        id: this.pulseSeq++,
        fromLoopId: fromLoop.id,
        fromPointIndex: fromPointIndex ?? -1,
        toLoopId: child.id,
        progress: 0,
        durationSec: 0.22,
        color: isTriggerEmitterNonLoop(fromLoop.kind) ? fromLoop.color : child.color,
      });
    }

    // Rejigger / start from phase 0
    if (child.parentId === null) {
      childRt.isRootPlaying = true;
    } else {
      childRt.isTriggeredRunning = true;
    }
    childRt.isWaiting = false;
    childRt.waitingPointIndex = null;
    childRt.waitingForChildIds = [];
    childRt.phase = 0;
    childRt.ringPulse = 1;

    this.startLoopMedia(child, 0);
    if (child.kind === 'midi') {
      const durSec = getEffectiveDurationSeconds(child, this.bpm);
      this.fireMidiNotesInWindow(child, 0, 0.0005, false, durSec);
      this.updateActiveMidiNotes(child, 0);
    } else if (child.kind === 'curve') {
      const val = sampleCurveValue(child.curve, 0);
      childRt.currentCurveValue = val;
      childRt.outgoingPulse = 1;
      this.forwardCurveSampleDownstream(child.id, val, new Set([child.id]));
    }
    this.fireLoopPoint(child, 0, true, visited);
    return true;
  }

  /** Fires all outgoing trigger wires from a Signal-to-Trigger or Button node (fan-out, cycle-safe). */
  public fireSignalToTrigger(sourceNode: LoopNode): number {
    if (sourceNode.enabled === false) return 0;
    const rt = this.getRuntime(sourceNode.id);
    rt.ringPulse = 1;
    rt.outgoingPulse = 1;
    const allWires = mergeTriggerConnections(this.loops, this.triggerConnections);
    const targets: LoopNode[] = [];
    for (const w of allWires) {
      if (w.fromLoopId === sourceNode.id && w.fromPointIndex === null) {
        const dst = this.getLoopById(w.toLoopId);
        if (dst) targets.push(dst);
      }
    }
    const visited = new Set<string>([sourceNode.id]);
    let firedCount = 0;
    for (const target of targets) {
      if (visited.has(target.id)) continue;
      visited.add(target.id);
      if (this.acceptTrigger(target, sourceNode, null, visited)) {
        firedCount += 1;
      }
    }
    return firedCount;
  }

  /** Fires all outgoing trigger wires from a Trigger Button node (manual click or linked MIDI note). */
  public fireButtonTrigger(nodeIdOrNode: string | LoopNode): number {
    const node = typeof nodeIdOrNode === 'string' ? this.getLoopById(nodeIdOrNode) : nodeIdOrNode;
    if (!node || node.kind !== 'button' || node.enabled === false) return 0;
    return this.fireSignalToTrigger(node);
  }

  /**
   * Evaluates an incoming hardware MIDI note event against all enabled Button nodes on the canvas
   * and fires triggers immediately for every Button node linked to that MIDI device + note.
   */
  public handleMidiNoteForButtons(ev: IncomingMidiNoteLike): number {
    let totalFired = 0;
    for (let i = 0; i < this.loops.length; i++) {
      const node = this.loops[i];
      if (node.kind !== 'button' || node.enabled === false) continue;
      const cfg = normalizeButtonData(node.button);
      if (matchesButtonMidiNote(ev, cfg)) {
        totalFired += this.fireButtonTrigger(node);
      }
    }
    return totalFired;
  }

  /** Feeds a dBFS level sample into a Signal-to-Trigger node's edge detector (used by step() & tests). */
  public feedSignalToTriggerAudioDb(
    nodeId: string,
    levelDb: number,
    nowMs: number = typeof performance !== 'undefined' ? performance.now() : Date.now(),
  ): boolean {
    const node = this.getLoopById(nodeId);
    if (!node || node.kind !== 'signalToTrigger' || node.enabled === false) return false;
    const cfg = normalizeSignalToTriggerData(node.signalToTrigger);
    let detector = this.s2tDetectors.get(nodeId);
    if (!detector) {
      detector = createAudioEdgeDetectorState();
      this.s2tDetectors.set(nodeId, detector);
    }
    const rt = this.getRuntime(nodeId);
    rt.detectorDb = levelDb;
    const fired = evaluateAudioThresholdCrossing(detector, levelDb, cfg, nowMs);
    if (fired) {
      this.fireSignalToTrigger(node);
    }
    return fired;
  }

  private getTriggerTargetsForPoint(loopId: string, pointIndex: number): LoopNode[] {
    const allWires = mergeTriggerConnections(this.loops, this.triggerConnections);
    const targets: LoopNode[] = [];
    for (const w of allWires) {
      if (w.fromLoopId === loopId && w.fromPointIndex === pointIndex) {
        const dst = this.getLoopById(w.toLoopId);
        if (dst) targets.push(dst);
      }
    }
    return targets;
  }

  private fireLoopPoint(loop: LoopNode, pointIndex: number, isGlobalSource: boolean, visited: Set<string> = new Set([loop.id])) {
    const rt = this.getRuntime(loop.id);
    if (pointIndex >= 0 && pointIndex < rt.pointPulses.length) {
      rt.pointPulses[pointIndex] = 1;
    }

    const effGain = getEffectiveNodeGain(loop, this.loops, this.crossfader);
    if (loop.kind === 'trigger' && !isNodeEffectivelyMuted(loop, this.loops) && effGain > 0.001 && loop.activePoints[pointIndex]) {
      synthEngine.triggerLoopPulse(loop, effGain / Math.max(0.05, loop.volume || 1));
      rt.ringPulse = Math.max(rt.ringPulse, 0.65);
    }

    if (!isGlobalSource) return;

    const targetLoops = this.getTriggerTargetsForPoint(loop.id, pointIndex);
    if (targetLoops.length === 0) return;

    const startedChildren: string[] = [];
    for (const target of targetLoops) {
      if (visited.has(target.id)) continue;
      visited.add(target.id);
      const accepted = this.acceptTrigger(target, loop, pointIndex, visited);
      if (accepted || this.isChildStillActive(target.id)) {
        startedChildren.push(target.id);
      }
    }

    if (loop.mode === 'waiting' && startedChildren.length > 0) {
      rt.isWaiting = true;
      rt.waitingPointIndex = pointIndex;
      rt.waitingForChildIds = startedChildren;
      rt.phase = getPointPhase(pointIndex, loop.numPoints);
    }
  }

  private resolveWaitingStates() {
    let changed = true;
    while (changed) {
      changed = false;
      for (const loop of this.loops) {
        const rt = this.getRuntime(loop.id);
        if (!rt.isWaiting) continue;
        const stillPending = rt.waitingForChildIds.filter((cid) => this.isChildStillActive(cid));
        rt.waitingForChildIds = stillPending;
        if (stillPending.length === 0) {
          rt.isWaiting = false;
          rt.waitingPointIndex = null;
          rt.ringPulse = Math.max(rt.ringPulse, 0.6);
          changed = true;
        }
      }
    }
  }

  public step(deltaSec: number): TransportStepResult {
    const dt = Math.min(0.1, Math.max(0, deltaSec));
    const beatsDelta = dt * (this.bpm / 60);

    // Smooth visual decay
    for (const [id, rt] of this.runtime.entries()) {
      rt.ringPulse = Math.max(0, rt.ringPulse - dt * 2.4);
      rt.incomingPulse = Math.max(0, rt.incomingPulse - dt * 3.0);
      rt.outgoingPulse = Math.max(0, rt.outgoingPulse - dt * 3.0);
      for (let i = 0; i < rt.pointPulses.length; i++) {
        if (rt.pointPulses[i] > 0) {
          rt.pointPulses[i] = Math.max(0, rt.pointPulses[i] - dt * 3.1);
        }
      }
      // Clear transient MIDI activity dots on non-loop midiInput/midi FX nodes once pulse settles
      const node = this.getLoopById(id);
      if (node && (node.kind === 'midiInput' || (node.kind === 'fx' && node.fx?.signalType === 'midi')) && rt.outgoingPulse <= 0.02 && rt.incomingPulse <= 0.02 && rt.activeMidiNotes.length > 0) {
        rt.activeMidiNotes = [];
      }
    }

    if (this.pulses.length > 0) {
      for (const pulse of this.pulses) {
        pulse.progress += dt / Math.max(0.08, pulse.durationSec);
      }
      this.pulses = this.pulses.filter((p) => p.progress < 1);
    }

    this.metronomeFlash = Math.max(0, this.metronomeFlash - dt * 4.5);

    // Poll Signal-to-Trigger sidechain audio analysers
    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    for (let i = 0; i < this.loops.length; i++) {
      const l = this.loops[i];
      if (l.kind !== 'signalToTrigger') continue;
      const db = synthEngine.getSignalToTriggerDb(l.id);
      if (db !== null) {
        this.feedSignalToTriggerAudioDb(l.id, db, nowMs);
      }
    }

    if (this.status === 'playing') {
      const clickStepBeats = getMetronomeClickStepBeats(this.timeSignature);
      const clicksPerBar = getMetronomeClicksPerBar(this.timeSignature);

      // Handle metronome count-in bars before starting roots
      if (this.countInBeatsRemaining > 0) {
        const prevRemaining = this.countInBeatsRemaining;
        this.countInBeatsRemaining = Math.max(0, this.countInBeatsRemaining - beatsDelta);
        const totalCountIn = this.metronome.countInBars * getBeatsPerBar(this.timeSignature);
        const elapsedCountIn = Math.max(0, totalCountIn - prevRemaining);
        const clickIdx = Math.floor(elapsedCountIn / clickStepBeats);
        if (clickIdx !== this.lastMetronomeBeatIndex) {
          this.lastMetronomeBeatIndex = clickIdx;
          const beatInBar = clickIdx % clicksPerBar;
          const isAccent = this.metronome.accent && beatInBar === 0;
          this.metronomeFlash = 1;
          synthEngine.playMetronomeClick(isAccent, this.metronome.volume || 0.55);
          this.onMetronomeBeat?.(beatInBar, isAccent, true);
        }
        if (this.countInBeatsRemaining <= 0) {
          this.lastMetronomeBeatIndex = -1;
          this.totalBeats = 0;
          this.totalSeconds = 0;
          const roots = this.loops.filter((l) => l.parentId === null);
          for (const root of roots) {
            this.startRoot(root.id, false);
          }
        }
        return {
          beatPosition: 0,
          elapsedSeconds: 0,
          status: this.status,
          playingRootIds: this.getPlayingRootIds(),
          waitingLoopIds: this.getWaitingLoopIds(),
          auditioningIds: this.getAuditioningIds(),
          receivingInputIds: this.getReceivingInputIds(),
        };
      }

      this.resolveWaitingStates();
      this.totalBeats += beatsDelta;
      this.totalSeconds += dt;

      // Metronome click during playback
      const clickIdx = Math.floor(this.totalBeats / clickStepBeats);
      if (clickIdx !== this.lastMetronomeBeatIndex) {
        this.lastMetronomeBeatIndex = clickIdx;
        const beatInBar = clickIdx % clicksPerBar;
        const isAccent = this.metronome.accent && beatInBar === 0;
        this.metronomeFlash = isAccent ? 1 : 0.7;
        if (this.metronome.enabled) {
          synthEngine.playMetronomeClick(isAccent, this.metronome.volume);
        }
        this.onMetronomeBeat?.(beatInBar, isAccent, false);
      }

      // Execute any quantized pending launch/stop/scene/punch-in actions
      if (this.pendingActions.length > 0) {
        const ready = this.pendingActions.filter((a) => this.totalBeats >= a.targetBeat - 1e-3);
        if (ready.length > 0) {
          this.pendingActions = this.pendingActions.filter((a) => this.totalBeats < a.targetBeat - 1e-3);
          for (const act of ready) {
            if (act.type === 'toggleRoot') {
              this.toggleRoot(act.rootId);
            } else if (act.type === 'launchScene') {
              this.sceneLaunchCallback?.(act.sceneId);
            } else if (act.type === 'punchIn') {
              this.beginExternalInput(act.loopId);
            }
          }
        }
      }

      const advancing = this.loops.filter((l) => {
        const rt = this.getRuntime(l.id);
        if (rt.isWaiting || rt.isReceivingInput) return false;
        if (l.parentId === null) return rt.isRootPlaying;
        return rt.isTriggeredRunning;
      });

      const barBeats = getBeatsPerBar(this.timeSignature);
      for (const loop of advancing) {
        const rt = this.getRuntime(loop.id);
        if (rt.isWaiting || rt.isReceivingInput) continue;

        const loopDurationSec = Math.max(0.05, getEffectiveDurationSeconds(loop, this.bpm));
        const prevPhase = rt.phase;
        const rawNext = prevPhase + dt / loopDurationSec;
        const wrapped = rawNext >= 1;
        const nextPhase = wrapped ? rawNext % 1 : rawNext;

        if (loop.kind === 'midi') {
          this.fireMidiNotesInWindow(loop, prevPhase, nextPhase, wrapped, loopDurationSec);
          this.updateActiveMidiNotes(loop, nextPhase);
        } else if (loop.kind === 'curve') {
          const val = sampleCurveValue(loop.curve, nextPhase);
          rt.currentCurveValue = val;
          rt.outgoingPulse = Math.max(rt.outgoingPulse, 0.45);
          this.forwardCurveSampleDownstream(loop.id, val, new Set([loop.id]));
        }

        const crossed: number[] = [];
        for (let i = 0; i < loop.numPoints; i++) {
          const target = getPointPhase(i, loop.numPoints);
          if (loop.parentId === null && this.totalSeconds <= dt * 1.15 && i === 0 && prevPhase === 0) {
            continue;
          }
          if (loop.parentId !== null && i === 0) {
            continue;
          }
          if (wrapped) {
            if (target > prevPhase && target < 1) crossed.push(i);
          } else if (didCrossPhase(prevPhase, nextPhase, target, false) && target > prevPhase) {
            crossed.push(i);
          }
        }

        let pausedAtWait = false;
        for (const ptIdx of crossed) {
          this.fireLoopPoint(loop, ptIdx, true);
          if (rt.isWaiting) {
            pausedAtWait = true;
            break;
          }
        }

        if (pausedAtWait) continue;

        if (wrapped) {
          if (loop.parentId === null) {
            rt.phase = nextPhase;
            // Follow actions tracking
            if (loop.followAction && loop.followAction.action !== 'none') {
              const loopBars = getEffectiveDurationBeats(loop, this.bpm) / barBeats;
              const accumulated = (this.loopBarsPlayed.get(loop.id) ?? 0) + loopBars;
              if (accumulated >= loop.followAction.bars - 0.001) {
                this.loopBarsPlayed.set(loop.id, 0);
                this.onFollowAction?.(loop, loop.followAction.action);
              } else {
                this.loopBarsPlayed.set(loop.id, accumulated);
              }
            }
            this.startLoopMedia(loop, nextPhase);
            this.fireLoopPoint(loop, 0, true);
          } else {
            rt.phase = 0;
            rt.isTriggeredRunning = false;
            rt.activeMidiNotes = [];
            rt.currentCurveValue = null;
            synthEngine.stopAudioLoop(loop.id);
          }
        } else {
          rt.phase = nextPhase;
        }
      }

      this.resolveWaitingStates();
    }

    // Advance local auditions independently
    for (const loop of this.loops) {
      const rt = this.getRuntime(loop.id);
      if (!rt.isAuditioning || rt.isReceivingInput) continue;

      const loopDurationSec = Math.max(0.05, getEffectiveDurationSeconds(loop, this.bpm));
      const prevPhase = rt.auditionPhase;
      let nextPhase = prevPhase + dt / loopDurationSec;
      const wrapped = nextPhase >= 1;
      if (wrapped) nextPhase = nextPhase % 1;
      rt.auditionPhase = nextPhase;

      if (loop.kind === 'audio' && wrapped && !loop.muteSound) {
        this.startLoopMedia(loop, nextPhase);
      }

      if (loop.kind === 'midi') {
        this.fireMidiNotesInWindow(loop, prevPhase, nextPhase, wrapped, loopDurationSec);
        this.updateActiveMidiNotes(loop, nextPhase);
      } else if (loop.kind === 'curve') {
        const val = sampleCurveValue(loop.curve, nextPhase);
        rt.currentCurveValue = val;
        rt.outgoingPulse = Math.max(rt.outgoingPulse, 0.45);
        this.forwardCurveSampleDownstream(loop.id, val, new Set([loop.id]));
      }

      for (let i = 0; i < loop.numPoints; i++) {
        const target = getPointPhase(i, loop.numPoints);
        if (didCrossPhase(prevPhase, nextPhase, target, wrapped)) {
          if (rt.pointPulses[i] !== undefined) rt.pointPulses[i] = 1;
          rt.ringPulse = Math.max(rt.ringPulse, 0.5);
          if (loop.kind === 'trigger' && !loop.muteSound && (loop.activePoints[i] || i === 0)) {
            synthEngine.triggerLoopPulse(loop, 1);
          }
        }
      }
    }

    // Advance signal routing & retrospective buffer window edges
    this.recomputeSignalRouting(beatsDelta);

    // Refresh live level meters on FX & Master Out nodes
    for (const loop of this.loops) {
      if (loop.kind === 'fx' || loop.kind === 'masterOut') {
        const rt = this.getRuntime(loop.id);
        rt.meterLevel = synthEngine.getNodeMeterLevel(loop.id);
      }
    }

    return {
      beatPosition: this.totalBeats,
      elapsedSeconds: this.totalSeconds,
      status: this.status,
      playingRootIds: this.getPlayingRootIds(),
      waitingLoopIds: this.getWaitingLoopIds(),
      auditioningIds: this.getAuditioningIds(),
      receivingInputIds: this.getReceivingInputIds(),
    };
  }
}

export const transportEngine = new TransportEngine();
