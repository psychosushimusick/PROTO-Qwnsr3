import { createDefaultSignalToTriggerData, normalizeSignalToTriggerData } from '../engine/signalToTrigger';
import { createDefaultButtonData } from '../engine/buttonNode';
import type {
  AudioLoopData,
  CameraState,
  CurveLoopData,
  CurvePoint,
  DataSignalType,
  DurationMode,
  FxType,
  LoopKind,
  LoopMode,
  LoopNode,
  MidiLoopData,
  MidiNoteEvent,
  NonLoopKind,
  StudioCanvas,
  TriggerConnection,
} from '../types/loop';
import {
  AUDIO_IN_COLOR,
  FX_AUDIO_COLOR,
  FX_MIDI_COLOR,
  BUTTON_NODE_COLOR,
  SIGNAL_TO_TRIGGER_COLOR,
  isTriggerEmitterNonLoop,
  MASTER_OUT_COLOR,
  MASTER_OUT_DEFAULT_RADIUS,
  MIDI_IN_COLOR,
  NON_LOOP_DEFAULT_RADIUS,
  createDefaultFxData,
  createDefaultHardwareInputData,
  createDefaultMasterOutData,
  getFxLabel,
  getNodeRadiusBounds,
  radiusToGain,
  gainToRadius,
} from './proximityMath';

export const ROOT_LOOP_ID = 'root-loop';
export const ROOT_RADIUS = 132;
export const CHILD_SCALE_RATIO = 0.44;
export const MIN_ZOOM = 0.05;
export const MAX_ZOOM = 1e9;
export const MIN_DIVISIONS = 1;
export const MAX_DIVISIONS = 128;
export const MIN_DURATION_BEATS = 0.0625;
export const MAX_DURATION_BEATS = 4096;
export const MIN_DURATION_SECONDS = 0.05;
export const MAX_DURATION_SECONDS = 86400; // 24 hours
export const TWO_PI = Math.PI * 2;

export const RESOLUTION_PRESETS: readonly number[] = [4, 8, 16, 32, 64, 128];

export const CONTINUOUS_COLOR = '#b7ef70'; // sage lime (non-waiting trigger loop)
export const WAITING_COLOR = '#f0c96d';    // warm amber (waiting loop)
export const EMPTY_COLOR = '#8f9e88';      // muted sage-slate (empty loop)
export const AUDIO_COLOR = '#7bd3e8';      // soft cyan-slate (audio loop)
export const MIDI_COLOR = '#c9a6f7';       // soft iris (midi loop)
export const CURVE_COLOR = '#f2a66d';      // soft apricot (curve loop)
export const WAITING_OUTER_RAIL_FACTOR = 1.13;
export const DATA_HANDLE_OFFSET_FACTOR = 0.54;

function round2(n: number): number {
  return Math.round(n * 100) * 0.01;
}

// WeakMap topology caches keyed by LoopNode[] reference (auto-invalidated on immutable updates)
const loopByIdCache = new WeakMap<LoopNode[], Map<string, LoopNode>>();
const childrenByParentCache = new WeakMap<LoopNode[], Map<string, LoopNode[]>>();

function getLoopByIdMap(loops: LoopNode[]): Map<string, LoopNode> {
  let map = loopByIdCache.get(loops);
  if (!map) {
    map = new Map<string, LoopNode>();
    for (let i = 0; i < loops.length; i++) {
      map.set(loops[i].id, loops[i]);
    }
    loopByIdCache.set(loops, map);
  }
  return map;
}

function getChildrenByParentMap(loops: LoopNode[]): Map<string, LoopNode[]> {
  let map = childrenByParentCache.get(loops);
  if (!map) {
    map = new Map<string, LoopNode[]>();
    for (let i = 0; i < loops.length; i++) {
      const loop = loops[i];
      if (loop.parentId !== null) {
        let list = map.get(loop.parentId);
        if (!list) {
          list = [];
          map.set(loop.parentId, list);
        }
        list.push(loop);
      }
    }
    childrenByParentCache.set(loops, map);
  }
  return map;
}

export function isDataLoopKind(kind: LoopKind): kind is DataSignalType {
  return kind === 'audio' || kind === 'midi' || kind === 'curve';
}

export function normalizeLoopKind(raw: unknown): LoopKind {
  if (
    raw === 'audio' ||
    raw === 'midi' ||
    raw === 'curve' ||
    raw === 'empty' ||
    raw === 'trigger' ||
    raw === 'masterOut' ||
    raw === 'audioInput' ||
    raw === 'midiInput' ||
    raw === 'fx' ||
    raw === 'signalToTrigger' ||
    raw === 'button'
  ) {
    return raw;
  }
  // Legacy canvases serialized trigger loops as 'loop'
  if (raw === 'loop') {
    return 'trigger';
  }
  return 'empty';
}

export function getNodeVisualColor(mode: LoopMode, kind: LoopKind = 'empty', fxSignalType?: 'audio' | 'midi'): string {
  if (kind === 'masterOut') return MASTER_OUT_COLOR;
  if (kind === 'audioInput') return AUDIO_IN_COLOR;
  if (kind === 'midiInput') return MIDI_IN_COLOR;
  if (kind === 'fx') return fxSignalType === 'midi' ? FX_MIDI_COLOR : FX_AUDIO_COLOR;
  if (kind === 'signalToTrigger') return SIGNAL_TO_TRIGGER_COLOR;
  if (kind === 'button') return BUTTON_NODE_COLOR;
  if (kind === 'audio') return AUDIO_COLOR;
  if (kind === 'midi') return MIDI_COLOR;
  if (kind === 'curve') return CURVE_COLOR;
  if (kind === 'empty') return mode === 'waiting' ? WAITING_COLOR : EMPTY_COLOR;
  return mode === 'waiting' ? WAITING_COLOR : CONTINUOUS_COLOR;
}

export function getNodeKindLabel(kind: LoopKind, mode: LoopMode, node?: Pick<LoopNode, 'masterOut' | 'fx'>): string {
  if (kind === 'masterOut') {
    const ch = node?.masterOut?.channelCount ?? 2;
    const cfg = node?.masterOut?.config ?? 'stereo';
    return cfg === 'custom' ? `master · ${ch}ch` : `master · ${cfg}`;
  }
  if (kind === 'audioInput') return 'audio in';
  if (kind === 'midiInput') return 'midi in';
  if (kind === 'fx') return node?.fx ? getFxLabel(node.fx.fxType).toLowerCase() : 'fx';
  if (kind === 'signalToTrigger') return 'signal to trigger';
  if (kind === 'button') return 'trigger button';
  if (kind === 'audio') return mode === 'waiting' ? 'audio · waiting' : 'audio';
  if (kind === 'midi') return mode === 'waiting' ? 'midi · waiting' : 'midi';
  if (kind === 'curve') return mode === 'waiting' ? 'curve · waiting' : 'curve';
  if (kind === 'empty') return mode === 'waiting' ? 'empty · waiting' : 'empty';
  return mode === 'waiting' ? 'trigger · waiting' : 'trigger';
}

/** Bottom trigger handle world position for Signal-to-Trigger nodes. */
export function getSignalToTriggerHandleWorldPosition(
  node: Pick<LoopNode, 'x' | 'y' | 'radius'>,
): { x: number; y: number } {
  return {
    x: node.x,
    y: node.y + node.radius,
  };
}

/**
 * Returns the complete, deduplicated list of trigger wires combining:
 * 1. Explicit universal triggerConnections (independent of parentId/parentPointIndex)
 * 2. Legacy structural parentId + parentPointIndex relationships on existing loops
 */
export function mergeTriggerConnections(
  loops: ReadonlyArray<LoopNode>,
  explicitConnections?: ReadonlyArray<TriggerConnection>,
): TriggerConnection[] {
  const byId = new Map<string, LoopNode>();
  for (const l of loops) byId.set(l.id, l);

  const seen = new Set<string>();
  const merged: TriggerConnection[] = [];

  if (Array.isArray(explicitConnections)) {
    for (let i = 0; i < explicitConnections.length; i++) {
      const conn = explicitConnections[i];
      if (!conn || conn.fromLoopId === conn.toLoopId) continue;
      const src = byId.get(conn.fromLoopId);
      const dst = byId.get(conn.toLoopId);
      if (!src || !dst) continue;
      // Both loop nodes and non-loop nodes (via their central round trigger-receiving handle) can receive triggers.
      const isTriggerEmitter = isTriggerEmitterNonLoop(src.kind);
      const pt = isTriggerEmitter ? null : conn.fromPointIndex;
      if (!isTriggerEmitter) {
        if (typeof pt !== 'number' || !Number.isInteger(pt) || pt < 0 || pt >= src.numPoints) continue;
      }
      const key = `${conn.fromLoopId}:${pt ?? 'sig'}->${conn.toLoopId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push({
        id: conn.id || `trig-${conn.fromLoopId}-${pt ?? 'sig'}-${conn.toLoopId}`,
        fromLoopId: conn.fromLoopId,
        fromPointIndex: pt,
        toLoopId: conn.toLoopId,
      });
    }
  }

  for (const child of loops) {
    if (!child.parentId || child.parentPointIndex === null) continue;
    const parent = byId.get(child.parentId);
    if (!parent) continue;
    if (
      child.kind === 'masterOut' ||
      child.kind === 'audioInput' ||
      child.kind === 'midiInput' ||
      child.kind === 'fx' ||
      child.kind === 'signalToTrigger'
    ) {
      continue;
    }
    const pt = child.parentPointIndex;
    if (pt < 0 || pt >= parent.numPoints) continue;
    const key = `${parent.id}:${pt}->${child.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push({
      id: `legacy-trig-${parent.id}-${pt}-${child.id}`,
      fromLoopId: parent.id,
      fromPointIndex: pt,
      toLoopId: child.id,
    });
  }

  return merged;
}

export function getDataHandleWorldPosition(
  loop: Pick<LoopNode, 'x' | 'y' | 'radius'>,
  port: 'in' | 'out',
): { x: number; y: number } {
  const offset = loop.radius * DATA_HANDLE_OFFSET_FACTOR;
  return {
    x: port === 'in' ? loop.x - offset : loop.x + offset,
    y: loop.y,
  };
}

/** Visual collision radius including a waiting loop's outer dashed rail. */
export function getNodeCollisionRadius(loop: Pick<LoopNode, 'radius' | 'mode'>): number {
  return loop.radius * (loop.mode === 'waiting' ? WAITING_OUTER_RAIL_FACTOR : 1);
}

/** Minimum breathing gap between two nodes, scaled gently for infinite zoom depth. */
export function getMinNodeGap(a: Pick<LoopNode, 'radius'>, b: Pick<LoopNode, 'radius'>): number {
  const minR = a.radius < b.radius ? a.radius : b.radius;
  const g = minR * 0.24;
  return g < 0.5 ? 0.5 : g > 18 ? 18 : g;
}

/**
 * Iterative fluid-like collision solver ensuring zero overlap between any pair of nodes.
 * Uses flat Float64Array buffers, squared-distance early rejection (no Math.hypot),
 * precomputed driver flags, and uniform spatial grid hashing for large canvases (N >= 24).
 */
export function resolveNodeCollisions(
  loops: LoopNode[],
  pushedByIds?: ReadonlySet<string>,
  iterations = 24,
): LoopNode[] {
  const n = loops.length;
  if (n <= 1) return loops;

  const xs = new Float64Array(n);
  const ys = new Float64Array(n);
  const rawRs = new Float64Array(n);
  const colRs = new Float64Array(n);
  const drivers = new Uint8Array(n);
  let maxColR = 0;

  for (let i = 0; i < n; i++) {
    const l = loops[i];
    xs[i] = l.x;
    ys[i] = l.y;
    rawRs[i] = l.radius;
    const cr = l.radius * (l.mode === 'waiting' ? WAITING_OUTER_RAIL_FACTOR : 1);
    colRs[i] = cr;
    if (cr > maxColR) maxColR = cr;
    drivers[i] = pushedByIds && pushedByIds.has(l.id) ? 1 : 0;
  }

  let everMoved = false;

  const resolvePair = (i: number, j: number): boolean => {
    const rA = colRs[i];
    const rB = colRs[j];
    const minRaw = rawRs[i] < rawRs[j] ? rawRs[i] : rawRs[j];
    let gap = minRaw * 0.24;
    if (gap < 0.5) gap = 0.5;
    else if (gap > 18) gap = 18;

    const minDist = rA + rB + gap;
    let dx = xs[j] - xs[i];
    let dy = ys[j] - ys[i];
    const distSq = dx * dx + dy * dy;
    if (distSq >= minDist * minDist) return false;

    let dist = Math.sqrt(distSq);
    if (dist < 1e-6) {
      const fallbackAngle = ((i + 1) * 2.399963 + (j + 1) * 1.13) % TWO_PI;
      dx = Math.cos(fallbackAngle);
      dy = Math.sin(fallbackAngle);
      dist = 1;
    }

    const invDist = 1 / dist;
    const nx = dx * invDist;
    const ny = dy * invDist;
    const overlap = minDist - dist;

    let weightA: number;
    let weightB: number;
    const aDrv = drivers[i];
    const bDrv = drivers[j];
    if (aDrv && !bDrv) {
      weightA = 0;
      weightB = 1;
    } else if (bDrv && !aDrv) {
      weightA = 1;
      weightB = 0;
    } else {
      const totalR = rA + rB || 1;
      weightA = rB / totalR;
      weightB = rA / totalR;
    }

    const moveA = overlap * weightA;
    const moveB = overlap * weightB;
    xs[i] -= nx * moveA;
    ys[i] -= ny * moveA;
    xs[j] += nx * moveB;
    ys[j] += ny * moveB;
    return true;
  };

  if (n < 24) {
    for (let iter = 0; iter < iterations; iter++) {
      let anyMoved = false;
      for (let i = 0; i < n; i++) {
        for (let j = i + 1; j < n; j++) {
          if (resolvePair(i, j)) {
            anyMoved = true;
            everMoved = true;
          }
        }
      }
      if (!anyMoved) break;
    }
  } else {
    const cellSize = Math.max(32, maxColR * 2 + 18);
    const invCell = 1 / cellSize;
    const grid = new Map<number, number[]>();
    const hashCell = (cx: number, cy: number): number => ((cx + 32768) << 16) ^ (cy + 32768);

    for (let iter = 0; iter < iterations; iter++) {
      let anyMoved = false;
      grid.clear();
      for (let i = 0; i < n; i++) {
        const key = hashCell(Math.floor(xs[i] * invCell), Math.floor(ys[i] * invCell));
        let bucket = grid.get(key);
        if (!bucket) {
          bucket = [];
          grid.set(key, bucket);
        }
        bucket.push(i);
      }

      for (let i = 0; i < n; i++) {
        const cx = Math.floor(xs[i] * invCell);
        const cy = Math.floor(ys[i] * invCell);
        for (let ox = -1; ox <= 1; ox++) {
          for (let oy = -1; oy <= 1; oy++) {
            const bucket = grid.get(hashCell(cx + ox, cy + oy));
            if (!bucket) continue;
            for (let b = 0; b < bucket.length; b++) {
              const j = bucket[b];
              if (j > i && resolvePair(i, j)) {
                anyMoved = true;
                everMoved = true;
              }
            }
          }
        }
      }
      if (!anyMoved) break;
    }
  }

  if (!everMoved) {
    return loops.map((l) => ({ ...l }));
  }

  const out = new Array<LoopNode>(n);
  for (let i = 0; i < n; i++) {
    out[i] = { ...loops[i], x: xs[i], y: ys[i] };
  }
  return out;
}

export function hasNodeOverlap(loops: LoopNode[], tolerance = 0.25): boolean {
  const n = loops.length;
  for (let i = 0; i < n; i++) {
    const a = loops[i];
    const rA = getNodeCollisionRadius(a);
    for (let j = i + 1; j < n; j++) {
      const b = loops[j];
      const rB = getNodeCollisionRadius(b);
      const minDist = rA + rB + getMinNodeGap(a, b) - tolerance;
      if (minDist <= 0) continue;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      if (dx * dx + dy * dy < minDist * minDist) {
        return true;
      }
    }
  }
  return false;
}

// --- Duration math: both musical (beats & bars) and wall-clock time (hours, minutes, seconds) ---

export function beatsToSeconds(beats: number, bpm: number): number {
  const safeBpm = Math.max(1, bpm);
  return (beats / safeBpm) * 60;
}

export function secondsToBeats(seconds: number, bpm: number): number {
  const safeBpm = Math.max(1, bpm);
  return (seconds * safeBpm) / 60;
}

export function clampDurationBeats(beats: number): number {
  if (!Number.isFinite(beats) || beats <= 0) return 4;
  return Math.min(MAX_DURATION_BEATS, Math.max(MIN_DURATION_BEATS, Number(beats.toFixed(4))));
}

export function clampDurationSeconds(seconds: number): number {
  if (!Number.isFinite(seconds) || seconds <= 0) return 2;
  return Math.min(MAX_DURATION_SECONDS, Math.max(MIN_DURATION_SECONDS, Number(seconds.toFixed(4))));
}

export function getEffectiveDurationSeconds(
  loop: Pick<LoopNode, 'durationMode' | 'durationBeats' | 'durationSeconds'>,
  bpm: number,
): number {
  if (loop.durationMode === 'time') {
    return clampDurationSeconds(loop.durationSeconds);
  }
  return Math.max(MIN_DURATION_SECONDS, beatsToSeconds(clampDurationBeats(loop.durationBeats), bpm));
}

export function getEffectiveDurationBeats(
  loop: Pick<LoopNode, 'durationMode' | 'durationBeats' | 'durationSeconds'>,
  bpm: number,
): number {
  if (loop.durationMode === 'time') {
    return Math.max(MIN_DURATION_BEATS, secondsToBeats(clampDurationSeconds(loop.durationSeconds), bpm));
  }
  return clampDurationBeats(loop.durationBeats);
}

export function secondsToHms(totalSeconds: number): { hours: number; minutes: number; seconds: number } {
  const clamped = Math.max(0, totalSeconds);
  const hours = Math.floor(clamped / 3600);
  const minutes = Math.floor((clamped % 3600) / 60);
  const seconds = Number((clamped % 60).toFixed(2));
  return { hours, minutes, seconds };
}

export function hmsToSeconds(hours: number, minutes: number, seconds: number): number {
  const h = Number.isFinite(hours) ? Math.max(0, hours) : 0;
  const m = Number.isFinite(minutes) ? Math.max(0, minutes) : 0;
  const s = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  return clampDurationSeconds(h * 3600 + m * 60 + s);
}

export function formatTimeClock(totalSeconds: number): string {
  const { hours, minutes, seconds } = secondsToHms(totalSeconds);
  const secInt = Math.floor(seconds);
  const secFrac = seconds - secInt;
  const secStr =
    secFrac > 0.005
      ? `${String(secInt).padStart(2, '0')}.${Math.round(secFrac * 100)
          .toString()
          .padStart(2, '0')}`
      : String(secInt).padStart(2, '0');
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${secStr}`;
  }
  return `${String(minutes).padStart(2, '0')}:${secStr}`;
}

export function formatDurationCompact(
  beats: number,
  durationMode: DurationMode = 'musical',
  seconds?: number,
): string {
  if (durationMode === 'time' && typeof seconds === 'number') {
    return formatTimeClock(seconds);
  }
  const bars = beats / 4;
  if (Number.isInteger(bars) && bars >= 1) {
    return `${bars} ${bars === 1 ? 'bar' : 'bars'}`;
  }
  const cleanBeats = Number(beats.toFixed(2));
  return `${cleanBeats} ${cleanBeats === 1 ? 'beat' : 'beats'}`;
}

/** Computes the edited playable duration of an audio loop after trim + stretch. */
export function getAudioPlayableDurationSec(audio: AudioLoopData): number {
  const span = Math.max(0.01, audio.trimEnd - audio.trimStart);
  const stretched = audio.originalDurationSec * span * Math.max(0.25, audio.stretchRatio);
  return Math.max(0.05, Number(stretched.toFixed(4)));
}

// --- Geometry & camera helpers ---

/** Step 0 is at 12 o'clock (-PI/2), advancing clockwise. */
export function getPointAngle(pointIndex: number, numPoints: number): number {
  const safeCount = Math.max(1, numPoints);
  return (pointIndex / safeCount) * TWO_PI - Math.PI / 2;
}

export function getPointPhase(pointIndex: number, numPoints: number): number {
  const safeCount = Math.max(1, numPoints);
  return (((pointIndex % safeCount) + safeCount) % safeCount) / safeCount;
}

export function getNearestPointIndex(angleRad: number, numPoints: number): number {
  const safeCount = Math.max(1, numPoints);
  const normalized = ((angleRad + Math.PI / 2) % TWO_PI + TWO_PI) % TWO_PI;
  return Math.round((normalized / TWO_PI) * safeCount) % safeCount;
}

export function getPointWorldPosition(
  loop: Pick<LoopNode, 'x' | 'y' | 'radius' | 'numPoints'>,
  pointIndex: number,
): { x: number; y: number } {
  const angle = getPointAngle(pointIndex, loop.numPoints);
  return {
    x: loop.x + Math.cos(angle) * loop.radius,
    y: loop.y + Math.sin(angle) * loop.radius,
  };
}

export function worldToScreen(
  wx: number,
  wy: number,
  camera: CameraState,
  viewportWidth: number,
  viewportHeight: number,
): { x: number; y: number } {
  return {
    x: (wx - camera.x) * camera.zoom + viewportWidth / 2,
    y: (wy - camera.y) * camera.zoom + viewportHeight / 2,
  };
}

export function screenToWorld(
  sx: number,
  sy: number,
  camera: CameraState,
  viewportWidth: number,
  viewportHeight: number,
): { x: number; y: number } {
  return {
    x: (sx - viewportWidth / 2) / camera.zoom + camera.x,
    y: (sy - viewportHeight / 2) / camera.zoom + camera.y,
  };
}

export function clampZoom(zoom: number): number {
  if (!Number.isFinite(zoom) || zoom <= 0) return 1;
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}

export function clampDivisions(count: number): number {
  if (!Number.isFinite(count)) return 8;
  return Math.min(MAX_DIVISIONS, Math.max(MIN_DIVISIONS, Math.round(count)));
}

export function zoomAtScreenPoint(
  camera: CameraState,
  screenX: number,
  screenY: number,
  zoomFactor: number,
  viewportWidth: number,
  viewportHeight: number,
): CameraState {
  const nextZoom = clampZoom(camera.zoom * zoomFactor);
  const worldBefore = screenToWorld(screenX, screenY, camera, viewportWidth, viewportHeight);
  const nextX = worldBefore.x - (screenX - viewportWidth / 2) / nextZoom;
  const nextY = worldBefore.y - (screenY - viewportHeight / 2) / nextZoom;
  return { x: nextX, y: nextY, zoom: nextZoom };
}

export function formatZoomPercent(zoom: number): string {
  const pct = zoom * 100;
  if (pct >= 1e9) return `${(pct / 1e9).toFixed(1)}B%`;
  if (pct >= 1e6) return `${(pct / 1e6).toFixed(1)}M%`;
  if (pct >= 1e4) return `${(pct / 1e3).toFixed(1)}K%`;
  if (pct >= 1000) return `${Math.round(pct).toLocaleString()}%`;
  return `${Math.round(pct)}%`;
}

export function didCrossPhase(
  prevPhase: number,
  nextPhase: number,
  targetPhase: number,
  wrapped: boolean,
): boolean {
  const t = ((targetPhase % 1) + 1) % 1;
  if (!wrapped) {
    return t >= prevPhase && t < nextPhase;
  }
  return t >= prevPhase || t < nextPhase;
}

export function getLoopDepth(loops: LoopNode[], loopId: string): number {
  const byId = getLoopByIdMap(loops);
  let depth = 0;
  let current = byId.get(loopId);
  const seen = new Set<string>();
  while (current && current.parentId && !seen.has(current.id)) {
    seen.add(current.id);
    depth += 1;
    current = byId.get(current.parentId);
  }
  return depth;
}

export function getAncestorChain(loops: LoopNode[], loopId: string): LoopNode[] {
  const byId = getLoopByIdMap(loops);
  const chain: LoopNode[] = [];
  let current = byId.get(loopId);
  const seen = new Set<string>();
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    chain.push(current);
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  chain.reverse();
  return chain;
}

export function getRootLoops(loops: LoopNode[]): LoopNode[] {
  const roots: LoopNode[] = [];
  for (let i = 0; i < loops.length; i++) {
    if (loops[i].parentId === null) roots.push(loops[i]);
  }
  return roots;
}

export function collectSubtreeIds(loops: LoopNode[], rootId: string): Set<string> {
  const childrenMap = getChildrenByParentMap(loops);
  const result = new Set<string>();
  const stack = [rootId];
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (result.has(id)) continue;
    result.add(id);
    const children = childrenMap.get(id);
    if (children) {
      for (let i = 0; i < children.length; i++) {
        stack.push(children[i].id);
      }
    }
  }
  return result;
}

export function resizeLoopPoints(loop: LoopNode, nextCount: number): LoopNode {
  const clamped = clampDivisions(nextCount);
  const prevLen = loop.activePoints.length;
  const activePoints = new Array<boolean>(clamped).fill(false);

  if (clamped >= prevLen) {
    const ratio = prevLen > 0 ? clamped / prevLen : 1;
    const isCleanMultiple = Number.isInteger(ratio) && ratio > 1;
    for (let i = 0; i < prevLen; i++) {
      if (!loop.activePoints[i]) continue;
      const targetIdx = isCleanMultiple ? i * ratio : i;
      if (targetIdx < clamped) activePoints[targetIdx] = true;
    }
  } else {
    for (let i = 0; i < prevLen; i++) {
      if (!loop.activePoints[i]) continue;
      const mapped = Math.min(clamped - 1, Math.round((i / prevLen) * clamped));
      activePoints[mapped] = true;
    }
  }

  return {
    ...loop,
    numPoints: clamped,
    activePoints,
  };
}

export function createDefaultAudioData(): AudioLoopData {
  return {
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
    waveformPeaks: [],
  };
}

export function createDefaultMidiData(): MidiLoopData {
  return {
    assetPath: null,
    fileName: null,
    wave: 'triangle',
    transpose: 0,
    stretchRatio: 1,
    lengthBeats: 4,
    notes: [],
  };
}

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

export function normalizeCurvePoints(points: CurvePoint[]): CurvePoint[] {
  return points
    .map((p, idx) => ({
      id: typeof p.id === 'string' && p.id.trim() ? p.id : `cp-${idx}`,
      x: Number(clamp01(p.x).toFixed(4)),
      y: Number(clamp01(p.y).toFixed(4)),
    }))
    .sort((a, b) => a.x - b.x);
}

export function createDefaultCurveData(): CurveLoopData {
  return {
    points: [
      { id: 'cp-0', x: 0, y: 0 },
      { id: 'cp-1', x: 0.5, y: 1 },
      { id: 'cp-2', x: 1, y: 0 },
    ],
  };
}

/** Evaluates a normalized curve at x in [0, 1] via piecewise linear interpolation, returning y in [0, 1]. Uses binary search for dense curves (> 8 points). */
export function sampleCurveValue(curve: CurveLoopData | undefined, x: number): number {
  if (!curve) return 0;
  const pts = curve.points;
  const len = pts.length;
  if (len === 0) return 0;
  const t = clamp01(x);
  if (len === 1) return clamp01(pts[0].y);
  if (t <= pts[0].x) return clamp01(pts[0].y);
  const last = pts[len - 1];
  if (t >= last.x) return clamp01(last.y);

  let idx = 0;
  if (len > 8) {
    let lo = 0;
    let hi = len - 2;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (t < pts[mid].x) hi = mid - 1;
      else if (t > pts[mid + 1].x) lo = mid + 1;
      else {
        idx = mid;
        break;
      }
    }
  } else {
    for (let i = 0; i < len - 1; i++) {
      if (t >= pts[i].x && t <= pts[i + 1].x) {
        idx = i;
        break;
      }
    }
  }

  const a = pts[idx];
  const b = pts[idx + 1];
  const span = b.x - a.x;
  if (span <= 1e-6) return clamp01(b.y);
  const frac = (t - a.x) / span;
  return clamp01(a.y + (b.y - a.y) * frac);
}

export function slugifyFolderName(name: string): string {
  const cleaned = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return cleaned || 'canvas';
}

export function normalizeLoopNode(loop: Partial<LoopNode>, index = 0): LoopNode {
  const numPoints = clampDivisions(loop.numPoints ?? 8);
  const activePoints = Array.from({ length: numPoints }, (_, i) => Boolean(loop.activePoints?.[i]));
  const mode: LoopMode = loop.mode === 'waiting' ? 'waiting' : 'continuous';
  const kind: LoopKind = normalizeLoopKind(loop.kind);
  const durationMode: DurationMode = loop.durationMode === 'time' ? 'time' : 'musical';
  const durationBeats = clampDurationBeats(loop.durationBeats ?? 4);
  const durationSeconds = clampDurationSeconds(loop.durationSeconds ?? beatsToSeconds(durationBeats, 112));
  const defaultR =
    kind === 'masterOut'
      ? MASTER_OUT_DEFAULT_RADIUS
      : kind === 'audioInput' || kind === 'midiInput' || kind === 'fx' || kind === 'signalToTrigger' || kind === 'button'
        ? NON_LOOP_DEFAULT_RADIUS
        : ROOT_RADIUS;
  const radius =
    typeof loop.radius === 'number' && loop.radius > 0
      ? loop.radius
      : defaultR;
  const refRadius =
    typeof loop.refRadius === 'number' && loop.refRadius > 0
      ? loop.refRadius
      : radius;
  const bounds = getNodeRadiusBounds({ kind, radius, refRadius });
  const hasExplicitRadius = typeof loop.radius === 'number' && loop.radius > 0;
  const hasExplicitVolume = typeof loop.volume === 'number' && Number.isFinite(loop.volume);
  const clampedRadius = hasExplicitRadius
    ? Number(Math.max(bounds.min, Math.min(bounds.max, radius)).toFixed(2))
    : hasExplicitVolume
      ? gainToRadius(loop.volume!, bounds)
      : radius;
  const canonicalVolume = radiusToGain(clampedRadius, bounds);
  const fxData = kind === 'fx' ? { ...createDefaultFxData('reverb'), ...(loop.fx ?? {}) } : undefined;
  const color = getNodeVisualColor(mode, kind, fxData?.signalType);

  return {
    id: loop.id ?? `loop-${index}`,
    name: typeof loop.name === 'string' && loop.name.trim() ? loop.name : `Loop ${index + 1}`,
    x: typeof loop.x === 'number' ? loop.x : 0,
    y: typeof loop.y === 'number' ? loop.y : 0,
    radius: clampedRadius,
    refRadius,
    parentId: loop.parentId ?? null,
    parentPointIndex:
      loop.parentId !== null && typeof loop.parentPointIndex === 'number'
        ? Math.max(0, Math.min(MAX_DIVISIONS - 1, loop.parentPointIndex))
        : null,
    kind,
    mode,
    retriggerOnTrigger: typeof loop.retriggerOnTrigger === 'boolean' ? loop.retriggerOnTrigger : true,
    numPoints,
    activePoints,
    durationMode,
    durationBeats,
    durationSeconds,
    muteSound: loop.muteSound ?? (mode === 'waiting' && (kind === 'trigger' || kind === 'empty')),
    solo: Boolean(loop.solo),
    recordArm: Boolean(loop.recordArm),
    inputMonitor: Boolean(loop.inputMonitor),
    crossfadeGroup: loop.crossfadeGroup === 'A' || loop.crossfadeGroup === 'B' ? loop.crossfadeGroup : 'none',
    ...(loop.followAction && loop.followAction.action !== 'none'
      ? {
          followAction: {
            action: loop.followAction.action,
            bars: Math.max(1, Math.min(64, Math.round(loop.followAction.bars || 4))),
          },
        }
      : {}),
    volume: canonicalVolume,
    color,
    ...(kind === 'audio' ? { audio: { ...createDefaultAudioData(), ...(loop.audio ?? {}) } } : {}),
    ...(kind === 'midi' ? { midi: { ...createDefaultMidiData(), ...(loop.midi ?? {}) } } : {}),
    ...(kind === 'curve'
      ? {
          curve: {
            points: loop.curve?.points
              ? normalizeCurvePoints(loop.curve.points)
              : createDefaultCurveData().points,
          },
        }
      : {}),
    ...(kind === 'masterOut'
      ? { masterOut: { ...createDefaultMasterOutData(2), ...(loop.masterOut ?? {}) } }
      : {}),
    ...(kind === 'audioInput' || kind === 'midiInput'
      ? { hardwareInput: { ...createDefaultHardwareInputData(kind), ...(loop.hardwareInput ?? {}) } }
      : {}),
    ...(kind === 'fx' && fxData ? { fx: fxData } : {}),
  };
}

let generatedSeq = 1;

function getKindLabelPrefix(kind: LoopKind, fxType?: FxType): string {
  switch (kind) {
    case 'audio':
      return 'Audio';
    case 'midi':
      return 'MIDI';
    case 'curve':
      return 'Curve';
    case 'trigger':
      return 'Trigger';
    case 'masterOut':
      return 'Master Out';
    case 'audioInput':
      return 'Audio In';
    case 'midiInput':
      return 'MIDI In';
    case 'fx':
      return fxType ? getFxLabel(fxType) : 'FX';
    case 'signalToTrigger':
      return 'Signal to Trigger';
    case 'button':
      return 'Button';
    case 'empty':
    default:
      return 'Loop';
  }
}

export function getUniqueNodeName(
  existingLoops: ReadonlyArray<Pick<LoopNode, 'name'>>,
  kind: LoopKind,
  fxType?: FxType,
  preferredName?: string,
): string {
  const taken = new Set(existingLoops.map((l) => l.name.trim().toLowerCase()));
  if (preferredName && preferredName.trim() && !taken.has(preferredName.trim().toLowerCase())) {
    return preferredName.trim();
  }
  const prefix = getKindLabelPrefix(kind, fxType);
  let num = 1;
  while (taken.has(`${prefix} ${num}`.toLowerCase())) {
    num += 1;
  }
  return `${prefix} ${num}`;
}

export function createNonLoopNode(
  kind: NonLoopKind,
  worldX: number,
  worldY: number,
  existingCount: number,
  options?: {
    fxType?: FxType;
    channelCount?: number;
    name?: string;
    busId?: string | null;
    deviceId?: string | null;
    label?: string;
    existingLoops?: ReadonlyArray<Pick<LoopNode, 'name'>>;
  },
): LoopNode {
  const id = `${kind}-${Date.now()}-${generatedSeq++}`;
  const radius = kind === 'masterOut' ? MASTER_OUT_DEFAULT_RADIUS : NON_LOOP_DEFAULT_RADIUS;
  const fx = kind === 'fx' ? createDefaultFxData(options?.fxType ?? 'reverb') : undefined;
  const signalToTrigger = kind === 'signalToTrigger' ? createDefaultSignalToTriggerData() : undefined;
  const button = kind === 'button' ? createDefaultButtonData() : undefined;
  const masterOut = kind === 'masterOut' ? createDefaultMasterOutData(options?.channelCount ?? 2) : undefined;
  const hardwareInput =
    kind === 'audioInput' || kind === 'midiInput'
      ? {
          ...createDefaultHardwareInputData(kind),
          ...(options?.busId !== undefined ? { busId: options.busId } : {}),
          ...(options?.deviceId !== undefined ? { deviceId: options.deviceId } : {}),
          ...(options?.label ? { label: options.label } : {}),
        }
      : undefined;
  const bounds = getNodeRadiusBounds({ kind, radius, refRadius: radius });
  const volume = radiusToGain(radius, bounds);
  const name = options?.existingLoops
    ? getUniqueNodeName(options.existingLoops, kind, fx?.fxType, options.name)
    : options?.name ?? `${getKindLabelPrefix(kind, fx?.fxType)} ${existingCount + 1}`;

  return {
    id,
    name,
    x: worldX,
    y: worldY,
    radius,
    refRadius: radius,
    parentId: null,
    parentPointIndex: null,
    kind,
    mode: 'continuous',
    retriggerOnTrigger: false,
    numPoints: 1,
    activePoints: [false],
    durationMode: 'musical',
    durationBeats: 4,
    durationSeconds: 2,
    muteSound: false,
    solo: false,
    crossfadeGroup: 'none',
    volume,
    color: getNodeVisualColor('continuous', kind, fx?.signalType),
    ...(masterOut ? { masterOut } : {}),
    ...(hardwareInput ? { hardwareInput } : {}),
    ...(fx ? { fx } : {}),
    ...(signalToTrigger ? { signalToTrigger } : {}),
    ...(button ? { button } : {}),
    enabled: true,
  };
}

export function createChildLoop(
  parent: LoopNode,
  pointIndex: number,
  worldX: number,
  worldY: number,
  existingCount: number,
  mode: LoopMode = 'continuous',
  kind: LoopKind = 'empty',
  existingLoops?: ReadonlyArray<Pick<LoopNode, 'name'>>,
): LoopNode {
  const refRadius = Math.max(42, Number((parent.radius * CHILD_SCALE_RATIO).toFixed(2)));
  const radius = refRadius;
  const id = `loop-${Date.now()}-${generatedSeq++}`;
  const numPoints = kind === 'audio' ? 4 : 8;
  const durationBeats = clampDurationBeats(parent.durationBeats || 4);
  const durationSeconds = clampDurationSeconds(parent.durationSeconds || beatsToSeconds(durationBeats, 112));
  const bounds = getNodeRadiusBounds({ kind, radius, refRadius });
  const volume = radiusToGain(radius, bounds);
  const name = existingLoops
    ? getUniqueNodeName(existingLoops, kind)
    : `${getKindLabelPrefix(kind)} ${existingCount + 1}`;

  return {
    id,
    name,
    x: worldX,
    y: worldY,
    radius,
    refRadius,
    parentId: parent.id,
    parentPointIndex: pointIndex,
    kind,
    mode,
    retriggerOnTrigger: true,
    numPoints,
    activePoints: new Array(numPoints).fill(false),
    durationMode: parent.durationMode,
    durationBeats,
    durationSeconds,
    muteSound: mode === 'waiting' && (kind === 'trigger' || kind === 'empty'),
    solo: false,
    recordArm: false,
    inputMonitor: false,
    crossfadeGroup: 'none',
    volume,
    color: getNodeVisualColor(mode, kind),
    ...(kind === 'audio' ? { audio: createDefaultAudioData() } : {}),
    ...(kind === 'midi' ? { midi: createDefaultMidiData() } : {}),
    ...(kind === 'curve' ? { curve: createDefaultCurveData() } : {}),
  };
}

export function createRootLoop(
  worldX: number,
  worldY: number,
  existingCount: number,
  mode: LoopMode = 'continuous',
  kind: LoopKind = 'empty',
  customName?: string,
  useCanonicalId = false,
  existingLoops?: ReadonlyArray<Pick<LoopNode, 'name'>>,
): LoopNode {
  const id = useCanonicalId ? ROOT_LOOP_ID : `root-${Date.now()}-${generatedSeq++}`;
  const numPoints = mode === 'waiting' ? 4 : 8;
  const bounds = getNodeRadiusBounds({ kind, radius: ROOT_RADIUS, refRadius: ROOT_RADIUS });
  const volume = radiusToGain(ROOT_RADIUS, bounds);
  const name = existingLoops
    ? getUniqueNodeName(existingLoops, kind, undefined, customName)
    : customName ?? `${getKindLabelPrefix(kind)} ${existingCount + 1}`;

  return {
    id,
    name,
    x: worldX,
    y: worldY,
    radius: ROOT_RADIUS,
    refRadius: ROOT_RADIUS,
    parentId: null,
    parentPointIndex: null,
    kind,
    mode,
    retriggerOnTrigger: true,
    numPoints,
    activePoints: new Array(numPoints).fill(false),
    durationMode: 'musical',
    durationBeats: 4,
    durationSeconds: beatsToSeconds(4, 112),
    muteSound: mode === 'waiting' && (kind === 'trigger' || kind === 'empty'),
    solo: false,
    recordArm: false,
    inputMonitor: false,
    crossfadeGroup: 'none',
    volume,
    color: getNodeVisualColor(mode, kind),
    ...(kind === 'audio' ? { audio: createDefaultAudioData() } : {}),
    ...(kind === 'midi' ? { midi: createDefaultMidiData() } : {}),
    ...(kind === 'curve' ? { curve: createDefaultCurveData() } : {}),
  };
}

export function getSuggestedChildPosition(
  parent: LoopNode,
  pointIndex: number,
  siblingIndex: number,
): { x: number; y: number } {
  const baseAngle = getPointAngle(pointIndex, parent.numPoints);
  const fanOffset =
    siblingIndex === 0 ? 0 : (siblingIndex % 2 === 1 ? 1 : -1) * Math.ceil(siblingIndex / 2) * 0.42;
  const angle = baseAngle + fanOffset;
  const childR = Math.max(42, parent.radius * CHILD_SCALE_RATIO);
  const dist = Math.max(parent.radius + childR + 62, parent.radius * (2.25 + siblingIndex * 0.38));
  return {
    x: parent.x + Math.cos(angle) * dist,
    y: parent.y + Math.sin(angle) * dist,
  };
}

/** Searches spirally outward from `(preferredX, preferredY)` for the nearest non-overlapping spawn slot. */
export function findNonOverlappingPosition(
  existingLoops: LoopNode[],
  preferredX: number,
  preferredY: number,
  radius: number,
  mode: LoopMode = 'continuous',
  extraGap = 24,
): { x: number; y: number } {
  const probe = { radius, mode };
  const probeR = getNodeCollisionRadius(probe);
  const n = existingLoops.length;
  const isClear = (cx: number, cy: number): boolean => {
    for (let i = 0; i < n; i++) {
      const node = existingLoops[i];
      const otherR = getNodeCollisionRadius(node);
      const gap = getMinNodeGap(probe, node);
      const minDist = probeR + otherR + (extraGap > gap ? extraGap : gap);
      const dx = cx - node.x;
      const dy = cy - node.y;
      if (dx * dx + dy * dy < minDist * minDist) return false;
    }
    return true;
  };

  if (isClear(preferredX, preferredY)) {
    return { x: preferredX, y: preferredY };
  }

  for (let ring = 1; ring <= 14; ring++) {
    const dist = ring * (radius * 1.15 + 32);
    const steps = 8 + ring * 4;
    for (let s = 0; s < steps; s++) {
      const angle = (s / steps) * TWO_PI;
      const cx = preferredX + Math.cos(angle) * dist;
      const cy = preferredY + Math.sin(angle) * dist;
      if (isClear(cx, cy)) {
        return { x: round2(cx), y: round2(cy) };
      }
    }
  }
  return { x: preferredX + radius * 3.5, y: preferredY };
}

export function createBlankRoot(): LoopNode[] {
  return [
    createRootLoop(-140, 0, 0, 'continuous', 'empty', 'Loop 1', true),
    createNonLoopNode('masterOut', 220, 0, 0, { channelCount: 2, name: 'Master Out' }),
  ];
}

export function createStarterCanvases(): StudioCanvas[] {
  const now = Date.now();
  const root: LoopNode = {
    id: 'loop-1',
    name: 'Loop 1',
    x: -140,
    y: 0,
    radius: 120,
    refRadius: 120,
    parentId: null,
    parentPointIndex: null,
    kind: 'trigger',
    mode: 'waiting',
    retriggerOnTrigger: true,
    numPoints: 4,
    activePoints: [false, false, false, false],
    durationMode: 'musical',
    durationBeats: 4,
    durationSeconds: beatsToSeconds(4, 112),
    muteSound: true,
    volume: 0.8,
    color: WAITING_COLOR,
  };

  const audioPos = getSuggestedChildPosition(root, 0, 0);
  const audioNode: LoopNode = {
    id: 'loop-audio-1',
    name: 'Audio 1',
    x: audioPos.x + 120,
    y: audioPos.y + 70,
    radius: 60,
    refRadius: 56,
    parentId: root.id,
    parentPointIndex: 0,
    kind: 'audio',
    mode: 'continuous',
    retriggerOnTrigger: true,
    numPoints: 4,
    activePoints: [true, false, false, false],
    durationMode: 'time',
    durationBeats: 4,
    durationSeconds: 2.0,
    muteSound: false,
    volume: 0.82,
    color: AUDIO_COLOR,
    audio: {
      assetPath: 'assets/audio/sample-1.wav',
      fileName: 'sample-1.wav',
      originalDurationSec: 2.0,
      trimStart: 0,
      trimEnd: 1,
      reverse: false,
      stretchRatio: 1,
      pitchSemitones: 0,
      fadeInSec: 0.01,
      fadeOutSec: 0.04,
      waveformPeaks: [],
    },
  };

  const midiNotes: MidiNoteEvent[] = [
    { id: 'n1', pitch: 60, startBeat: 0, durationBeats: 0.5, velocity: 0.82 },
    { id: 'n2', pitch: 64, startBeat: 1, durationBeats: 0.5, velocity: 0.78 },
    { id: 'n3', pitch: 67, startBeat: 2, durationBeats: 0.75, velocity: 0.85 },
    { id: 'n4', pitch: 72, startBeat: 3, durationBeats: 0.75, velocity: 0.76 },
  ];

  const midiPos = getSuggestedChildPosition(root, 2, 0);
  const midiNode: LoopNode = {
    id: 'loop-midi-1',
    name: 'MIDI 1',
    x: midiPos.x + 20,
    y: midiPos.y - 30,
    radius: 58,
    refRadius: 56,
    parentId: root.id,
    parentPointIndex: 2,
    kind: 'midi',
    mode: 'continuous',
    retriggerOnTrigger: true,
    numPoints: 8,
    activePoints: [true, false, true, false, true, false, true, false],
    durationMode: 'musical',
    durationBeats: 4,
    durationSeconds: beatsToSeconds(4, 112),
    muteSound: false,
    volume: 0.75,
    color: MIDI_COLOR,
    midi: {
      assetPath: 'assets/midi/pattern-1.mid',
      fileName: 'pattern-1.mid',
      wave: 'triangle',
      transpose: 0,
      stretchRatio: 1,
      lengthBeats: 4,
      notes: midiNotes,
    },
  };

  // Non-loop Hardware Audio Input (positioned just outside beam range so Audio 1 plays immediately; drag closer to beam!)
  const audioInNode: LoopNode = {
    ...createNonLoopNode('audioInput', -410, -240, 0, {
      name: 'Audio In 1',
      busId: 'bus-in-stereo-1',
      label: 'Stereo In',
    }),
    id: 'hw-audio-in-1',
    volume: 0.65,
  };

  // Non-loop Reverb FX node in beam range of Audio 1 & Master Out
  const reverbNode: LoopNode = {
    ...createNonLoopNode('fx', 220, -140, 0, {
      fxType: 'reverb',
      name: 'Reverb',
    }),
    id: 'fx-reverb-1',
    radius: 76,
    refRadius: 72,
    volume: 0.62,
  };

  // Non-loop Master Out node receiving proximity beams from Audio 1 and Reverb
  const masterOutNode: LoopNode = {
    ...createNonLoopNode('masterOut', 440, 20, 0, {
      channelCount: 2,
      name: 'Master Out',
    }),
    id: 'master-out-1',
    radius: 90,
    refRadius: 84,
    volume: 0.78,
  };

  const syncGain = (node: LoopNode): LoopNode => {
    const bounds = getNodeRadiusBounds(node);
    return {
      ...node,
      volume: radiusToGain(node.radius, bounds),
    };
  };

  return [
    {
      id: 'canvas-1',
      folderName: 'canvas-1',
      name: 'Canvas 1',
      bpm: 112,
      masterVolume: 0.72,
      timeSignature: '4/4',
      swing: 0,
      launchQuantization: 'bar',
      crossfader: 0.5,
      metronome: { enabled: false, volume: 0.5, accent: true, countInBars: 0 },
      scenes: [],
      midiMappings: [],
      updatedAt: now,
      loops: resolveNodeCollisions([root, audioNode, midiNode, audioInNode, reverbNode, masterOutNode].map(syncGain)),
      dataConnections: [],
    },
  ];
}

export function createBlankCanvas(name: string, folderName?: string): StudioCanvas {
  const id = `canvas-${Date.now()}-${generatedSeq++}`;
  return {
    id,
    folderName: folderName ?? slugifyFolderName(name),
    name,
    bpm: 112,
    masterVolume: 0.72,
    timeSignature: '4/4',
    swing: 0,
    launchQuantization: 'bar',
    crossfader: 0.5,
    metronome: { enabled: false, volume: 0.5, accent: true, countInBars: 0 },
    scenes: [],
    midiMappings: [],
    updatedAt: Date.now(),
    loops: createBlankRoot(),
    dataConnections: [],
  };
}

export function cameraToFocusLoop(loop: LoopNode, viewportWidth: number, viewportHeight: number): CameraState {
  const targetScreenRadius = Math.max(85, Math.min(viewportWidth, viewportHeight) * 0.21);
  const zoom = clampZoom(targetScreenRadius / Math.max(1e-9, loop.radius));
  return { x: loop.x, y: loop.y, zoom };
}

export function cameraToFitLoops(loops: LoopNode[], viewportWidth: number, viewportHeight: number): CameraState {
  if (loops.length === 0) return { x: 0, y: 0, zoom: 1 };
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const l of loops) {
    minX = Math.min(minX, l.x - l.radius * 1.15);
    maxX = Math.max(maxX, l.x + l.radius * 1.15);
    minY = Math.min(minY, l.y - l.radius * 1.15);
    maxY = Math.max(maxY, l.y + l.radius * 1.15);
  }
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const worldW = Math.max(200, maxX - minX);
  const worldH = Math.max(200, maxY - minY);
  const pad = 0.76;
  const zoom = clampZoom(Math.min((viewportWidth * pad) / worldW, (viewportHeight * pad) / worldH, 1.15));
  return { x: cx, y: cy, zoom };
}
