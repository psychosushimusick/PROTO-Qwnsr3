import type { LoopNode, LoopRuntimeState, SignalPulse } from '../types/loop';
import { didCrossPhase, getPointPhase, ROOT_LOOP_ID } from '../utils/loopMath';
import { synthEngine } from '../audio/synthEngine';

export interface TransportStepResult {
  beatPosition: number;
  isPlaying: boolean;
  auditioningIds: string[];
}

/**
 * Pure-ish real-time loop transport & recursive trigger clock.
 * Lives outside React state so 60fps sweeps and audio triggers never cause React re-render storms.
 */
export class TransportEngine {
  public isPlaying = false;
  public bpm = 112;
  public totalBeats = 0;
  public runtime: Map<string, LoopRuntimeState> = new Map();
  public pulses: SignalPulse[] = [];

  private pulseSeq = 1;
  private loops: LoopNode[] = [];

  public setLoops(loops: LoopNode[]) {
    this.loops = loops;
    const validIds = new Set(loops.map((l) => l.id));

    for (const id of this.runtime.keys()) {
      if (!validIds.has(id)) {
        this.runtime.delete(id);
      }
    }

    for (const loop of loops) {
      const existing = this.runtime.get(loop.id);
      if (!existing) {
        this.runtime.set(loop.id, {
          phase: 0,
          isTriggeredRunning: false,
          isAuditioning: false,
          auditionPhase: 0,
          ringPulse: 0,
          pointPulses: new Array(loop.numPoints).fill(0),
        });
      } else if (existing.pointPulses.length !== loop.numPoints) {
        const nextPulses = new Array(loop.numPoints).fill(0);
        for (let i = 0; i < Math.min(nextPulses.length, existing.pointPulses.length); i++) {
          nextPulses[i] = existing.pointPulses[i];
        }
        existing.pointPulses = nextPulses;
      }
    }
  }

  public getRuntime(loopId: string): LoopRuntimeState {
    let state = this.runtime.get(loopId);
    if (!state) {
      state = {
        phase: 0,
        isTriggeredRunning: false,
        isAuditioning: false,
        auditionPhase: 0,
        ringPulse: 0,
        pointPulses: [],
      };
      this.runtime.set(loopId, state);
    }
    return state;
  }

  public startGlobal() {
    synthEngine.ensureContext();
    this.isPlaying = true;
    const root = this.loops.find((l) => l.id === ROOT_LOOP_ID || l.parentId === null);
    if (root) {
      const rt = this.getRuntime(root.id);
      rt.phase = 0;
      rt.ringPulse = 1;
      // Trigger step 0 immediately on start so play feels instant
      this.fireLoopPoint(root, 0, true);
    }
  }

  public stopGlobal() {
    this.isPlaying = false;
    this.totalBeats = 0;
    this.pulses = [];
    for (const loop of this.loops) {
      const rt = this.getRuntime(loop.id);
      rt.phase = 0;
      rt.isTriggeredRunning = false;
    }
  }

  public toggleGlobal(): boolean {
    if (this.isPlaying) {
      this.stopGlobal();
    } else {
      this.startGlobal();
    }
    return this.isPlaying;
  }

  /**
   * Toggle local audition playback for a child loop ONLY.
   * Does not start or stop the global transport and does not trigger other loops.
   */
  public toggleAudition(loopId: string): boolean {
    const loop = this.loops.find((l) => l.id === loopId);
    if (!loop) return false;
    synthEngine.ensureContext();
    const rt = this.getRuntime(loopId);
    if (rt.isAuditioning) {
      rt.isAuditioning = false;
      rt.auditionPhase = 0;
      return false;
    }
    rt.isAuditioning = true;
    rt.auditionPhase = 0;
    rt.ringPulse = 0.9;
    if (rt.pointPulses.length > 0) rt.pointPulses[0] = 1;
    // Audition immediately plays its own sound hit once, then repeats cleanly while auditioning
    synthEngine.triggerLoop(loop, 0, 1);
    return true;
  }

  public stopAllAuditions() {
    for (const rt of this.runtime.values()) {
      rt.isAuditioning = false;
      rt.auditionPhase = 0;
    }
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
    synthEngine.triggerLoop(loop, pointIndex, 0.85);
  }

  private fireLoopPoint(loop: LoopNode, pointIndex: number, isGlobalSource: boolean) {
    const rt = this.getRuntime(loop.id);
    if (pointIndex >= 0 && pointIndex < rt.pointPulses.length) {
      rt.pointPulses[pointIndex] = 1;
    }

    const childBranches = isGlobalSource
      ? this.loops.filter((l) => l.parentId === loop.id && l.parentPointIndex === pointIndex)
      : [];

    if (loop.activePoints[pointIndex]) {
      synthEngine.triggerLoop(loop, pointIndex, 1);
      rt.ringPulse = Math.max(rt.ringPulse, 0.65);
    }

    if (isGlobalSource && childBranches.length > 0) {
      for (const child of childBranches) {
        const childRt = this.getRuntime(child.id);
        childRt.isTriggeredRunning = true;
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
        // Trigger child's step 0 immediately when parent reaches its anchor point
        this.fireLoopPoint(child, 0, true);
      }
    }
  }

  public step(deltaSec: number): TransportStepResult {
    const dt = Math.min(0.1, Math.max(0, deltaSec));
    const beatsDelta = dt * (this.bpm / 60);

    // Decay visual pulses smoothly
    for (const rt of this.runtime.values()) {
      rt.ringPulse = Math.max(0, rt.ringPulse - dt * 2.4);
      for (let i = 0; i < rt.pointPulses.length; i++) {
        if (rt.pointPulses[i] > 0) {
          rt.pointPulses[i] = Math.max(0, rt.pointPulses[i] - dt * 3.1);
        }
      }
    }

    // Advance traveling signal pulses along connector lines
    if (this.pulses.length > 0) {
      for (const pulse of this.pulses) {
        pulse.progress += dt / Math.max(0.08, pulse.durationSec);
      }
      this.pulses = this.pulses.filter((p) => p.progress < 1);
    }

    // Advance global transport (root continuously + triggered children one cycle)
    if (this.isPlaying) {
      this.totalBeats += beatsDelta;

      // Snapshot running loops so newly triggered children wait until next frame
      const activeGlobal = this.loops.filter((l) => {
        if (l.parentId === null) return true;
        return this.getRuntime(l.id).isTriggeredRunning;
      });

      for (const loop of activeGlobal) {
        const rt = this.getRuntime(loop.id);
        const loopBeats = Math.max(0.25, loop.durationBeats);
        const prevPhase = rt.phase;
        let nextPhase = prevPhase + beatsDelta / loopBeats;
        const wrapped = nextPhase >= 1;

        if (loop.parentId === null) {
          nextPhase = nextPhase % 1;
          rt.phase = nextPhase;
          // Fire points crossed between prevPhase -> nextPhase (excluding exact 0 on start handled by startGlobal)
          for (let i = 0; i < loop.numPoints; i++) {
            const target = getPointPhase(i, loop.numPoints);
            if (didCrossPhase(prevPhase, nextPhase, target, wrapped)) {
              // Avoid double-firing step 0 on the very first frame after startGlobal
              if (!(this.totalBeats <= beatsDelta * 1.1 && i === 0)) {
                this.fireLoopPoint(loop, i, true);
              }
            }
          }
        } else {
          // Child loop plays ONE cycle when triggered by parent point
          if (wrapped) {
            // Check remaining tail points before stopping
            for (let i = 1; i < loop.numPoints; i++) {
              const target = getPointPhase(i, loop.numPoints);
              if (target >= prevPhase && target < 1) {
                this.fireLoopPoint(loop, i, true);
              }
            }
            rt.phase = 0;
            rt.isTriggeredRunning = false;
          } else {
            rt.phase = nextPhase;
            for (let i = 1; i < loop.numPoints; i++) {
              const target = getPointPhase(i, loop.numPoints);
              if (didCrossPhase(prevPhase, nextPhase, target, false)) {
                this.fireLoopPoint(loop, i, true);
              }
            }
          }
        }
      }
    }

    // Advance local auditions independently of global transport!
    for (const loop of this.loops) {
      const rt = this.getRuntime(loop.id);
      if (!rt.isAuditioning) continue;

      const loopBeats = Math.max(0.25, loop.durationBeats);
      const prevPhase = rt.auditionPhase;
      let nextPhase = prevPhase + beatsDelta / loopBeats;
      const wrapped = nextPhase >= 1;
      if (wrapped) nextPhase = nextPhase % 1;
      rt.auditionPhase = nextPhase;

      for (let i = 0; i < loop.numPoints; i++) {
        const target = getPointPhase(i, loop.numPoints);
        if (didCrossPhase(prevPhase, nextPhase, target, wrapped)) {
          if (rt.pointPulses[i] !== undefined) rt.pointPulses[i] = 1;
          rt.ringPulse = Math.max(rt.ringPulse, 0.55);
          // Only trigger this loop's own sound — never cascade to other loops
          if (loop.activePoints[i] || i === 0) {
            synthEngine.triggerLoop(loop, i, 1);
          }
        }
      }
    }

    return {
      beatPosition: this.totalBeats,
      isPlaying: this.isPlaying,
      auditioningIds: this.getAuditioningIds(),
    };
  }
}

export const transportEngine = new TransportEngine();
