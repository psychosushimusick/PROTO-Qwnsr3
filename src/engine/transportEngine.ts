import type { LoopNode, LoopRuntimeState, SignalPulse } from '../types/loop';
import { didCrossPhase, getPointPhase } from '../utils/loopMath';
import { synthEngine } from '../audio/synthEngine';

export interface TransportStepResult {
  beatPosition: number;
  isPlaying: boolean;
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
  };
}

/**
 * Real-time multi-root loop transport & recursive waiting-loop clock.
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
        this.runtime.set(loop.id, makeInitialRuntime(loop.numPoints));
      } else {
        if (existing.pointPulses.length !== loop.numPoints) {
          const nextPulses = new Array(Math.max(1, loop.numPoints)).fill(0);
          for (let i = 0; i < Math.min(nextPulses.length, existing.pointPulses.length); i++) {
            nextPulses[i] = existing.pointPulses[i];
          }
          existing.pointPulses = nextPulses;
        }
        // Unblock waiting loops if any awaited child was deleted
        if (existing.isWaiting) {
          existing.waitingForChildIds = existing.waitingForChildIds.filter((id) => validIds.has(id));
          if (existing.waitingForChildIds.length === 0) {
            existing.isWaiting = false;
            existing.waitingPointIndex = null;
          }
        }
      }
    }

    this.syncGlobalPlayingFlag();
  }

  public getRuntime(loopId: string): LoopRuntimeState {
    let state = this.runtime.get(loopId);
    if (!state) {
      state = makeInitialRuntime(0);
      this.runtime.set(loopId, state);
    }
    return state;
  }

  private syncGlobalPlayingFlag() {
    let anyRoot = false;
    for (const loop of this.loops) {
      if (loop.parentId === null && this.getRuntime(loop.id).isRootPlaying) {
        anyRoot = true;
        break;
      }
    }
    this.isPlaying = anyRoot;
    if (!anyRoot) {
      this.totalBeats = 0;
    }
  }

  public startRoot(rootId: string) {
    const root = this.loops.find((l) => l.id === rootId && l.parentId === null);
    if (!root) return;
    synthEngine.ensureContext();
    const rt = this.getRuntime(root.id);
    rt.isRootPlaying = true;
    rt.isTriggeredRunning = false;
    rt.isWaiting = false;
    rt.waitingPointIndex = null;
    rt.waitingForChildIds = [];
    rt.phase = 0;
    rt.ringPulse = 1;
    this.isPlaying = true;
    this.fireLoopPoint(root, 0, true);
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

    // Also stop triggered descendants belonging to this root's subtree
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
          stack.push(child.id);
        }
      }
    }
    this.pulses = this.pulses.filter((p) => !visited.has(p.fromLoopId) && !visited.has(p.toLoopId));
    this.syncGlobalPlayingFlag();
  }

  public toggleRoot(rootId: string): boolean {
    const rt = this.getRuntime(rootId);
    if (rt.isRootPlaying) {
      this.stopRoot(rootId);
      return false;
    }
    this.startRoot(rootId);
    return true;
  }

  public startGlobal() {
    synthEngine.ensureContext();
    const roots = this.loops.filter((l) => l.parentId === null);
    if (roots.length === 0) return;
    this.totalBeats = 0;
    for (const root of roots) {
      this.startRoot(root.id);
    }
    this.isPlaying = true;
  }

  public stopGlobal() {
    this.isPlaying = false;
    this.totalBeats = 0;
    this.pulses = [];
    for (const loop of this.loops) {
      const rt = this.getRuntime(loop.id);
      rt.isRootPlaying = false;
      rt.isTriggeredRunning = false;
      rt.isWaiting = false;
      rt.waitingPointIndex = null;
      rt.waitingForChildIds = [];
      rt.phase = 0;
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
   * Does not start or stop any root/global transport and does not cascade to other loops.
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
    if (!loop.muteSound) {
      synthEngine.triggerLoop(loop, 0, 1);
    }
    return true;
  }

  public stopAllAuditions() {
    for (const rt of this.runtime.values()) {
      rt.isAuditioning = false;
      rt.auditionPhase = 0;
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
    if (!loop.muteSound) {
      synthEngine.triggerLoop(loop, pointIndex, 0.85);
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
   * Fires a circumference point on `loop`.
   * If `loop.mode === 'waiting'` and child branch(es) exist on `pointIndex`,
   * the loop pauses at `pointIndex` until all those child branches (and their nested waits) finish!
   */
  private fireLoopPoint(loop: LoopNode, pointIndex: number, isGlobalSource: boolean) {
    const rt = this.getRuntime(loop.id);
    if (pointIndex >= 0 && pointIndex < rt.pointPulses.length) {
      rt.pointPulses[pointIndex] = 1;
    }

    if (!loop.muteSound && loop.activePoints[pointIndex]) {
      synthEngine.triggerLoop(loop, pointIndex, 1);
      rt.ringPulse = Math.max(rt.ringPulse, 0.65);
    }

    if (!isGlobalSource) return;

    const childBranches = this.getChildBranches(loop.id, pointIndex);
    if (childBranches.length === 0) return;

    // Trigger all child branches connected to this exact subdivision point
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

      // Recursively fire child's step 0 right away!
      this.fireLoopPoint(child, 0, true);
    }

    // Waiting loops pin their playhead at this point until ALL spawned children finish!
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

    // Ensure waiting states whose children already completed unblock immediately
    this.resolveWaitingStates();

    if (this.isPlaying) {
      this.totalBeats += beatsDelta;

      // Snapshot active loops (skip those currently waiting on children)
      const advancing = this.loops.filter((l) => {
        const rt = this.getRuntime(l.id);
        if (rt.isWaiting) return false;
        if (l.parentId === null) return rt.isRootPlaying;
        return rt.isTriggeredRunning;
      });

      for (const loop of advancing) {
        const rt = this.getRuntime(loop.id);
        // Re-check in case an earlier trigger in this frame caused it to wait
        if (rt.isWaiting) continue;

        const loopBeats = Math.max(0.0625, loop.durationBeats);
        const prevPhase = rt.phase;
        const rawNext = prevPhase + beatsDelta / loopBeats;
        const wrapped = rawNext >= 1;
        const nextPhase = wrapped ? rawNext % 1 : rawNext;

        // Collect all circumference points crossed this frame in clockwise order
        const crossed: number[] = [];
        for (let i = 0; i < loop.numPoints; i++) {
          const target = getPointPhase(i, loop.numPoints);
          // Skip exact 0 on start-of-root first frame (already fired in startRoot)
          if (loop.parentId === null && this.totalBeats <= beatsDelta * 1.1 && i === 0 && prevPhase === 0) {
            continue;
          }
          // Skip step 0 for triggered children while progressing forward (already fired when triggered)
          if (loop.parentId !== null && i === 0) {
            continue;
          }
          if (wrapped) {
            if (target > prevPhase && target < 1) crossed.push(i);
          } else if (didCrossPhase(prevPhase, nextPhase, target, false) && target > prevPhase) {
            crossed.push(i);
          }
        }

        // Fire crossed points sequentially so a waiting loop stops at the VERY FIRST point with children!
        let pausedAtWait = false;
        for (const ptIdx of crossed) {
          this.fireLoopPoint(loop, ptIdx, true);
          if (rt.isWaiting) {
            pausedAtWait = true;
            break;
          }
        }

        if (pausedAtWait) {
          continue;
        }

        if (wrapped) {
          if (loop.parentId === null) {
            // Root loop wraps smoothly back to 0 and fires point 0 for the new cycle
            rt.phase = nextPhase;
            this.fireLoopPoint(loop, 0, true);
          } else {
            // Triggered child finished its single cycle!
            rt.phase = 0;
            rt.isTriggeredRunning = false;
          }
        } else {
          rt.phase = nextPhase;
        }
      }

      // Immediately resolve any parents waiting on children that finished during this frame
      this.resolveWaitingStates();
    }

    // Advance local auditions independently of global/root transports
    for (const loop of this.loops) {
      const rt = this.getRuntime(loop.id);
      if (!rt.isAuditioning) continue;

      const loopBeats = Math.max(0.0625, loop.durationBeats);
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
          if (!loop.muteSound && (loop.activePoints[i] || i === 0)) {
            synthEngine.triggerLoop(loop, i, 1);
          }
        }
      }
    }

    return {
      beatPosition: this.totalBeats,
      isPlaying: this.isPlaying,
      playingRootIds: this.getPlayingRootIds(),
      waitingLoopIds: this.getWaitingLoopIds(),
      auditioningIds: this.getAuditioningIds(),
    };
  }
}

export const transportEngine = new TransportEngine();
