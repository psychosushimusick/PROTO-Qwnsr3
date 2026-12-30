import type { LoopNode, LoopRuntimeState, SignalPulse, TransportStatus } from '../types/loop';
import {
  didCrossPhase,
  getEffectiveDurationSeconds,
  getPointPhase,
} from '../utils/loopMath';
import { synthEngine } from '../audio/synthEngine';

export interface TransportStepResult {
  beatPosition: number;
  elapsedSeconds: number;
  status: TransportStatus;
  playingRootIds: string[];
  waitingLoopIds: string[];
  auditioningIds: string[];
}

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
  };
}

/**
 * Real-time multi-root loop transport supporting:
 * - True three-state transport: stopped | playing | paused
 * - Musical (beats/bars) AND wall-clock (hours/minutes/seconds) durations for ALL loops
 * - Recursive waiting loops
 * - Audio loop playback with trim/reverse/stretch/pitch/fade
 * - MIDI loop event scheduling with live active-note tracking
 */
export class TransportEngine {
  public status: TransportStatus = 'stopped';
  public bpm = 112;
  public totalBeats = 0;
  public totalSeconds = 0;
  public folderName = 'canvas-1';
  public runtime: Map<string, LoopRuntimeState> = new Map();
  public pulses: SignalPulse[] = [];

  private pulseSeq = 1;
  private loops: LoopNode[] = [];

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

    this.syncGlobalStatus();
  }

  public getRuntime(loopId: string): LoopRuntimeState {
    let state = this.runtime.get(loopId);
    if (!state) {
      state = makeInitialRuntime(0);
      this.runtime.set(loopId, state);
    }
    return state;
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

  public startRoot(rootId: string, resumeFromCurrent = false) {
    const root = this.loops.find((l) => l.id === rootId && l.parentId === null);
    if (!root) return;
    synthEngine.ensureContext();
    const rt = this.getRuntime(root.id);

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
          synthEngine.stopAudioLoop(child.id);
          stack.push(child.id);
        }
      }
    }
    this.pulses = this.pulses.filter((p) => !visited.has(p.fromLoopId) && !visited.has(p.toLoopId));
    this.syncGlobalStatus();
  }

  public toggleRoot(rootId: string): boolean {
    const rt = this.getRuntime(rootId);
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
    this.status = 'playing';
    for (const root of roots) {
      this.startRoot(root.id, false);
    }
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
    }
  }

  public pauseGlobal() {
    if (this.status !== 'playing') return;
    this.status = 'paused';
    synthEngine.stopAllAudioLoops();
  }

  public stopGlobal() {
    this.status = 'stopped';
    this.totalBeats = 0;
    this.totalSeconds = 0;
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
    }
  }

  public toggleAudition(loopId: string): boolean {
    const loop = this.loops.find((l) => l.id === loopId);
    if (!loop) return false;
    synthEngine.ensureContext();
    const rt = this.getRuntime(loopId);
    if (rt.isAuditioning) {
      rt.isAuditioning = false;
      rt.auditionPhase = 0;
      rt.activeMidiNotes = [];
      synthEngine.stopAudioLoop(loopId);
      return false;
    }
    rt.isAuditioning = true;
    rt.auditionPhase = 0;
    rt.ringPulse = 0.9;
    if (rt.pointPulses.length > 0) rt.pointPulses[0] = 1;
    this.startLoopMedia(loop, 0);
    if (loop.kind === 'loop' && !loop.muteSound) {
      synthEngine.triggerLoopPulse(loop, 1);
    } else if (loop.kind === 'midi') {
      const durSec = getEffectiveDurationSeconds(loop, this.bpm);
      this.fireMidiNotesInWindow(loop, 0, 0.0005, false, durSec);
    }
    return true;
  }

  public stopAllAuditions() {
    for (const [id, rt] of this.runtime.entries()) {
      if (rt.isAuditioning) {
        rt.isAuditioning = false;
        rt.auditionPhase = 0;
        rt.activeMidiNotes = [];
        synthEngine.stopAudioLoop(id);
      }
    }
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

  public pulsePointPreview(loop: LoopNode, pointIndex: number) {
    const rt = this.getRuntime(loop.id);
    if (pointIndex >= 0 && pointIndex < rt.pointPulses.length) {
      rt.pointPulses[pointIndex] = 0.95;
    }
    rt.ringPulse = Math.max(rt.ringPulse, 0.45);
    if (loop.kind === 'loop' && !loop.muteSound) {
      synthEngine.triggerLoopPulse(loop, 0.85);
    }
  }

  private startLoopMedia(loop: LoopNode, offsetPhase: number) {
    if (loop.muteSound) return;
    if (loop.kind === 'audio' && loop.audio?.assetPath) {
      synthEngine.startAudioLoop(loop.id, this.folderName, loop.audio, loop.volume, offsetPhase);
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
    if (loop.kind !== 'midi' || !loop.midi || loop.muteSound) return;
    const len = Math.max(0.25, loop.midi.lengthBeats);
    const stretch = Math.max(0.25, loop.midi.stretchRatio || 1);
    const secPerBeat = (loopDurationSec / len) * stretch;

    for (const note of loop.midi.notes) {
      const normStart = ((note.startBeat / len) % 1 + 1) % 1;
      if (didCrossPhase(prevPhase, nextPhase, normStart, wrapped)) {
        const pitch = Math.max(0, Math.min(127, note.pitch + loop.midi.transpose));
        const durSec = Math.max(0.05, note.durationBeats * secPerBeat);
        synthEngine.triggerMidiNote(pitch, durSec, note.velocity, loop.midi.wave, loop.volume);
        this.getRuntime(loop.id).ringPulse = Math.max(this.getRuntime(loop.id).ringPulse, 0.52);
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

  private fireLoopPoint(loop: LoopNode, pointIndex: number, isGlobalSource: boolean) {
    const rt = this.getRuntime(loop.id);
    if (pointIndex >= 0 && pointIndex < rt.pointPulses.length) {
      rt.pointPulses[pointIndex] = 1;
    }

    if (loop.kind === 'loop' && !loop.muteSound && loop.activePoints[pointIndex]) {
      synthEngine.triggerLoopPulse(loop, 1);
      rt.ringPulse = Math.max(rt.ringPulse, 0.65);
    }

    if (!isGlobalSource) return;

    const childBranches = this.getChildBranches(loop.id, pointIndex);
    if (childBranches.length === 0) return;

    for (const child of childBranches) {
      const childRt = this.getRuntime(child.id);
      childRt.isTriggeredRunning = true;
      childRt.isWaiting = false;
      childRt.waitingPointIndex = null;
      childRt.waitingForChildIds = [];
      childRt.phase = 0;
      childRt.ringPulse = 1;

      this.pulses.push({
        id: this.pulseSeq++,
        fromLoopId: loop.id,
        fromPointIndex: pointIndex,
        toLoopId: child.id,
        progress: 0,
        durationSec: 0.22,
        color: child.color,
      });

      this.startLoopMedia(child, 0);
      if (child.kind === 'midi') {
        const durSec = getEffectiveDurationSeconds(child, this.bpm);
        this.fireMidiNotesInWindow(child, 0, 0.0005, false, durSec);
      }
      this.fireLoopPoint(child, 0, true);
    }

    if (loop.mode === 'waiting') {
      rt.isWaiting = true;
      rt.waitingPointIndex = pointIndex;
      rt.waitingForChildIds = childBranches.map((c) => c.id);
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
    for (const rt of this.runtime.values()) {
      rt.ringPulse = Math.max(0, rt.ringPulse - dt * 2.4);
      for (let i = 0; i < rt.pointPulses.length; i++) {
        if (rt.pointPulses[i] > 0) {
          rt.pointPulses[i] = Math.max(0, rt.pointPulses[i] - dt * 3.1);
        }
      }
    }

    if (this.pulses.length > 0 && this.status === 'playing') {
      for (const pulse of this.pulses) {
        pulse.progress += dt / Math.max(0.08, pulse.durationSec);
      }
      this.pulses = this.pulses.filter((p) => p.progress < 1);
    }

    if (this.status === 'playing') {
      this.resolveWaitingStates();
      this.totalBeats += beatsDelta;
      this.totalSeconds += dt;

      const advancing = this.loops.filter((l) => {
        const rt = this.getRuntime(l.id);
        if (rt.isWaiting) return false;
        if (l.parentId === null) return rt.isRootPlaying;
        return rt.isTriggeredRunning;
      });

      for (const loop of advancing) {
        const rt = this.getRuntime(loop.id);
        if (rt.isWaiting) continue;

        const loopDurationSec = Math.max(0.05, getEffectiveDurationSeconds(loop, this.bpm));
        const prevPhase = rt.phase;
        const rawNext = prevPhase + dt / loopDurationSec;
        const wrapped = rawNext >= 1;
        const nextPhase = wrapped ? rawNext % 1 : rawNext;

        if (loop.kind === 'midi') {
          this.fireMidiNotesInWindow(loop, prevPhase, nextPhase, wrapped, loopDurationSec);
          this.updateActiveMidiNotes(loop, nextPhase);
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
            this.startLoopMedia(loop, nextPhase);
            this.fireLoopPoint(loop, 0, true);
          } else {
            rt.phase = 0;
            rt.isTriggeredRunning = false;
            rt.activeMidiNotes = [];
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
      if (!rt.isAuditioning) continue;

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
      }

      for (let i = 0; i < loop.numPoints; i++) {
        const target = getPointPhase(i, loop.numPoints);
        if (didCrossPhase(prevPhase, nextPhase, target, wrapped)) {
          if (rt.pointPulses[i] !== undefined) rt.pointPulses[i] = 1;
          rt.ringPulse = Math.max(rt.ringPulse, 0.5);
          if (loop.kind === 'loop' && !loop.muteSound && (loop.activePoints[i] || i === 0)) {
            synthEngine.triggerLoopPulse(loop, 1);
          }
        }
      }
    }

    return {
      beatPosition: this.totalBeats,
      elapsedSeconds: this.totalSeconds,
      status: this.status,
      playingRootIds: this.getPlayingRootIds(),
      waitingLoopIds: this.getWaitingLoopIds(),
      auditioningIds: this.getAuditioningIds(),
    };
  }
}

export const transportEngine = new TransportEngine();
