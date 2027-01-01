import type {
  CrossfadeGroup,
  LaunchQuantization,
  LoopNode,
  MetronomeConfig,
  MidiMapping,
  MidiMappingTarget,
  SceneSnapshot,
  StudioCanvas,
  TimeSignature,
} from '../types/loop';
import { getNodeRadiusBounds, radiusToGain } from './proximityMath';

export const MIN_BPM = 20;
export const MAX_BPM = 240;

export const TIME_SIGNATURES: readonly TimeSignature[] = ['3/4', '4/4', '5/4', '6/8', '7/8'];

export const LAUNCH_QUANTIZATION_OPTIONS: ReadonlyArray<{ id: LaunchQuantization; label: string }> = [
  { id: 'off', label: 'Off' },
  { id: 'beat', label: 'Beat' },
  { id: 'bar', label: 'Bar' },
  { id: '2bars', label: '2 Bars' },
];

export const DEFAULT_METRONOME: MetronomeConfig = {
  enabled: false,
  volume: 0.5,
  accent: true,
  countInBars: 0,
};

const TIME_SIG_TABLE: Record<TimeSignature, Readonly<{ numerator: number; denominator: number; beatsPerBar: number; stepBeats: number }>> = {
  '3/4': Object.freeze({ numerator: 3, denominator: 4, beatsPerBar: 3, stepBeats: 1 }),
  '4/4': Object.freeze({ numerator: 4, denominator: 4, beatsPerBar: 4, stepBeats: 1 }),
  '5/4': Object.freeze({ numerator: 5, denominator: 4, beatsPerBar: 5, stepBeats: 1 }),
  '6/8': Object.freeze({ numerator: 6, denominator: 8, beatsPerBar: 3, stepBeats: 0.5 }),
  '7/8': Object.freeze({ numerator: 7, denominator: 8, beatsPerBar: 3.5, stepBeats: 0.5 }),
};

const HALF_PI = Math.PI * 0.5;

// WeakMap cache eliminates O(N^2) scans when isNodeEffectivelyMuted / getEffectiveNodeGain
// are invoked inside per-node loops over the same immutable loops array.
const soloStateCache = new WeakMap<LoopNode[], boolean>();

function round2(n: number): number {
  return Math.round(n * 100) * 0.01;
}

function round3(n: number): number {
  return Math.round(n * 1000) * 0.001;
}

function round4(n: number): number {
  return Math.round(n * 10000) * 0.0001;
}

export function clampBpm(bpm: number): number {
  if (!Number.isFinite(bpm)) return 112;
  return Math.min(MAX_BPM, Math.max(MIN_BPM, Math.round(bpm)));
}

export function normalizeTimeSignature(raw: unknown): TimeSignature {
  if (raw === '3/4' || raw === '4/4' || raw === '5/4' || raw === '6/8' || raw === '7/8') {
    return raw;
  }
  return '4/4';
}

export function normalizeLaunchQuantization(raw: unknown): LaunchQuantization {
  if (raw === 'off' || raw === 'beat' || raw === 'bar' || raw === '2bars') {
    return raw;
  }
  return 'bar';
}

export function normalizeCrossfadeGroup(raw: unknown): CrossfadeGroup {
  if (raw === 'A' || raw === 'B') return raw;
  return 'none';
}

export function clampSwing(value: unknown): number {
  const n = typeof value === 'number' && Number.isFinite(value) ? value : 0;
  if (n <= 0) return 0;
  if (n >= 0.75) return 0.75;
  return round3(n);
}

export function clampCrossfader(value: unknown): number {
  const n = typeof value === 'number' && Number.isFinite(value) ? value : 0.5;
  if (n <= 0) return 0;
  if (n >= 1) return 1;
  return round3(n);
}

/** Parses a time signature into numerator (beats/subdivisions) and denominator (note value). */
export function parseTimeSignature(sig: TimeSignature = '4/4'): { numerator: number; denominator: number } {
  const entry = TIME_SIG_TABLE[sig] ?? TIME_SIG_TABLE['4/4'];
  return { numerator: entry.numerator, denominator: entry.denominator };
}

/**
 * Returns the length of one bar in quarter-note beats.
 * - 3/4 = 3 beats
 * - 4/4 = 4 beats
 * - 5/4 = 5 beats
 * - 6/8 = 3 quarter-note beats (6 eighth-note subdivisions)
 * - 7/8 = 3.5 quarter-note beats (7 eighth-note subdivisions)
 */
export function getBeatsPerBar(sig: TimeSignature = '4/4'): number {
  return (TIME_SIG_TABLE[sig] ?? TIME_SIG_TABLE['4/4']).beatsPerBar;
}

/** Returns the number of metronome pulse clicks per bar (numerator). */
export function getMetronomeClicksPerBar(sig: TimeSignature = '4/4'): number {
  return (TIME_SIG_TABLE[sig] ?? TIME_SIG_TABLE['4/4']).numerator;
}

/** Duration of one metronome click in quarter-note beats. */
export function getMetronomeClickStepBeats(sig: TimeSignature = '4/4'): number {
  return (TIME_SIG_TABLE[sig] ?? TIME_SIG_TABLE['4/4']).stepBeats;
}

/** Formats a total beat position into bar.beat.sixteenth respecting the active time signature. */
export function formatBarBeatSub(totalBeats: number, sig: TimeSignature = '4/4'): string {
  const safeBeats = Number.isFinite(totalBeats) && totalBeats > 0 ? totalBeats : 0;
  const entry = TIME_SIG_TABLE[sig] ?? TIME_SIG_TABLE['4/4'];
  const stepBeats = entry.stepBeats;
  const barBeats = entry.beatsPerBar;
  const bar = Math.floor(safeBeats / barBeats) + 1;
  const beatInBarRaw = safeBeats % barBeats;
  const beatIndex = Math.floor(beatInBarRaw / stepBeats) + 1;
  const subFraction = (beatInBarRaw % stepBeats) / stepBeats;
  const sub = Math.floor(subFraction * 4) + 1;
  return `${bar}.${beatIndex}.${sub}`;
}

/** Formats a loop duration using the active time signature. */
export function formatDurationForTimeSig(
  beats: number,
  sig: TimeSignature = '4/4',
): string {
  const barBeats = (TIME_SIG_TABLE[sig] ?? TIME_SIG_TABLE['4/4']).beatsPerBar;
  const bars = beats / barBeats;
  const rounded = Math.round(bars);
  if (Math.abs(bars - rounded) < 0.001 && rounded >= 1) {
    return `${rounded} ${rounded === 1 ? 'bar' : 'bars'}`;
  }
  const cleanBeats = round2(beats);
  return `${cleanBeats} ${cleanBeats === 1 ? 'beat' : 'beats'}`;
}

/**
 * Computes the swung beat position for a given beat offset within a loop.
 * Swing applies to the off-beat half of each beat (e.g., 8th-note subdivisions):
 * `swing = 0` is straight; `swing = 0.5` moves the off-beat 2/3 toward the next beat.
 */
export function applySwingToBeat(beat: number, swing: number): number {
  const s = clampSwing(swing);
  if (s <= 0.001) return beat;
  const beatFloor = Math.floor(beat);
  const frac = beat - beatFloor;
  const maxDelay = 0.22 * (s / 0.75);
  const weight = frac <= 0.5 ? frac * 2 : (1 - frac) * 2;
  const shifted = frac + weight * maxDelay;
  return beatFloor + (shifted < 0.999 ? shifted : 0.999);
}

/**
 * Returns the next quantized transport beat strictly at or after `currentBeat`.
 * Used for quantized clip/node launch, stop, record punch-in, and scene launching.
 */
export function getNextQuantizedBeat(
  currentBeat: number,
  quantization: LaunchQuantization,
  sig: TimeSignature = '4/4',
): number {
  const safeBeat = Number.isFinite(currentBeat) && currentBeat > 0 ? currentBeat : 0;
  if (quantization === 'off') return safeBeat;
  const entry = TIME_SIG_TABLE[sig] ?? TIME_SIG_TABLE['4/4'];
  const grid =
    quantization === 'beat'
      ? entry.stepBeats
      : quantization === '2bars'
        ? entry.beatsPerBar * 2
        : entry.beatsPerBar;
  const remainder = safeBeat % grid;
  if (remainder < 1e-4) return safeBeat;
  return safeBeat + (grid - remainder);
}

/**
 * Equal-power crossfader gain curve for a node assigned to 'A', 'B', or 'none'.
 * `crossfader` in [0, 1] where 0 = full A, 0.5 = both full/center, 1 = full B.
 */
export function getCrossfaderGain(group: CrossfadeGroup | undefined, crossfader: number): number {
  if (!group || group === 'none') return 1;
  const x = clampCrossfader(crossfader);
  if (group === 'A') {
    if (x <= 0.5) return 1;
    const t = (x - 0.5) * 2;
    return round4(Math.cos(t * HALF_PI));
  }
  if (x >= 0.5) return 1;
  const t = x * 2;
  return round4(Math.sin(t * HALF_PI));
}

/** Solo-safe check: Master Out and FX nodes never get muted when another node is soloed. */
export function isSoloSafeNode(node: Pick<LoopNode, 'kind'>): boolean {
  return node.kind === 'masterOut' || node.kind === 'fx';
}

/** O(1) cached check for whether any non-solo-safe node in `allNodes` is currently soloed. */
export function hasAnySoloedNode(allNodes: LoopNode[]): boolean {
  const cached = soloStateCache.get(allNodes);
  if (cached !== undefined) return cached;
  let anySolo = false;
  for (let i = 0; i < allNodes.length; i++) {
    const n = allNodes[i];
    if (n.solo && n.kind !== 'masterOut' && n.kind !== 'fx') {
      anySolo = true;
      break;
    }
  }
  soloStateCache.set(allNodes, anySolo);
  return anySolo;
}

/** Computes whether a node is effectively audible considering mute + solo + solo-safe rules. */
export function isNodeEffectivelyMuted(
  node: LoopNode,
  allNodes: LoopNode[],
  anySoloedOverride?: boolean,
): boolean {
  if (node.muteSound) return true;
  if (node.kind === 'masterOut' || node.kind === 'fx') return false;
  const anySoloed = anySoloedOverride !== undefined ? anySoloedOverride : hasAnySoloedNode(allNodes);
  if (!anySoloed) return false;
  return !node.solo;
}

/** Computes effective linear output gain for a node (mute/solo + volume + crossfader). */
export function getEffectiveNodeGain(
  node: LoopNode,
  allNodes: LoopNode[],
  crossfader = 0.5,
  anySoloedOverride?: boolean,
): number {
  if (isNodeEffectivelyMuted(node, allNodes, anySoloedOverride)) return 0;
  const xf = isSoloSafeNode(node) ? 1 : getCrossfaderGain(node.crossfadeGroup, crossfader);
  const g = node.volume * xf;
  return g <= 0 ? 0 : g >= 1 ? 1 : g;
}

/** Captures a named SceneSnapshot of node mute/solo/gain/radius/position/FX/crossfade state. */
export function captureSceneSnapshot(
  canvas: Pick<StudioCanvas, 'loops' | 'crossfader'>,
  name: string,
  id?: string,
): SceneSnapshot {
  const now = Date.now();
  return {
    id: id ?? `scene-${now}-${Math.floor(Math.random() * 10000)}`,
    name: name.trim() || 'Scene',
    createdAt: now,
    crossfader: clampCrossfader(canvas.crossfader ?? 0.5),
    nodes: canvas.loops.map((node) => ({
      id: node.id,
      muteSound: Boolean(node.muteSound),
      solo: Boolean(node.solo),
      volume: round3(node.volume),
      radius: round2(node.radius),
      x: round2(node.x),
      y: round2(node.y),
      crossfadeGroup: normalizeCrossfadeGroup(node.crossfadeGroup),
      ...(node.fx ? { fx: { ...node.fx } } : {}),
    })),
  };
}

/** Applies a SceneSnapshot immutably to a canvas's nodes & crossfader. */
export function applySceneSnapshot(
  canvas: StudioCanvas,
  scene: SceneSnapshot,
): StudioCanvas {
  const byId = new Map<string, SceneSnapshot['nodes'][number]>();
  for (let i = 0; i < scene.nodes.length; i++) {
    byId.set(scene.nodes[i].id, scene.nodes[i]);
  }
  const nextLoops = canvas.loops.map((loop) => {
    const snap = byId.get(loop.id);
    if (!snap) return loop;
    const bounds = getNodeRadiusBounds({ ...loop, radius: snap.radius });
    const clampedRadius = Math.max(bounds.min, Math.min(bounds.max, snap.radius));
    const syncedVolume = radiusToGain(clampedRadius, bounds);
    return {
      ...loop,
      muteSound: Boolean(snap.muteSound),
      solo: Boolean(snap.solo),
      radius: clampedRadius,
      volume: Number.isFinite(snap.volume) ? Math.max(0, Math.min(1, snap.volume)) : syncedVolume,
      x: Number.isFinite(snap.x) ? snap.x : loop.x,
      y: Number.isFinite(snap.y) ? snap.y : loop.y,
      crossfadeGroup: normalizeCrossfadeGroup(snap.crossfadeGroup),
      ...(loop.kind === 'fx' && snap.fx ? { fx: { ...loop.fx, ...snap.fx } } : {}),
    };
  });
  return {
    ...canvas,
    crossfader: clampCrossfader(scene.crossfader),
    loops: nextLoops,
    updatedAt: Date.now(),
  };
}

/** Matches an incoming MIDI CC/note message against a list of learned mappings. */
export function matchMidiMappings(
  mappings: MidiMapping[],
  event: { deviceId: string; channel: number; messageType: 'cc' | 'note'; number: number },
): MidiMapping[] {
  const out: MidiMapping[] = [];
  for (let i = 0; i < mappings.length; i++) {
    const m = mappings[i];
    if (m.messageType !== event.messageType) continue;
    if (m.number !== event.number) continue;
    if (m.deviceId !== 'any' && m.deviceId !== event.deviceId) continue;
    if (m.channel !== 0 && event.channel !== 0 && m.channel !== event.channel) continue;
    out.push(m);
  }
  return out;
}

export function formatMidiTargetLabel(target: MidiMappingTarget, loops: LoopNode[], scenes: SceneSnapshot[]): string {
  switch (target.type) {
    case 'transportPlayStop':
      return 'Play / Pause';
    case 'transportStop':
      return 'Stop';
    case 'tempo':
      return 'Tempo (BPM)';
    case 'crossfader':
      return 'Crossfader A/B';
    case 'metronomeToggle':
      return 'Metronome';
    case 'nodeMute': {
      const n = loops.find((l) => l.id === target.nodeId);
      return `Mute · ${n?.name ?? target.nodeId}`;
    }
    case 'nodeSolo': {
      const n = loops.find((l) => l.id === target.nodeId);
      return `Solo · ${n?.name ?? target.nodeId}`;
    }
    case 'nodeLaunch': {
      const n = loops.find((l) => l.id === target.nodeId);
      return `Launch · ${n?.name ?? target.nodeId}`;
    }
    case 'nodeGain': {
      const n = loops.find((l) => l.id === target.nodeId);
      return `Gain · ${n?.name ?? target.nodeId}`;
    }
    case 'sceneLaunch': {
      const s = scenes.find((sc) => sc.id === target.sceneId);
      return `Scene · ${s?.name ?? target.sceneId}`;
    }
  }
}

/** Computes BPM from a list of recent tap timestamps (ms). Returns null if fewer than 2 taps. */
export function computeTapTempo(tapTimesMs: number[]): number | null {
  const len = tapTimesMs.length;
  if (len < 2) return null;
  const start = len > 6 ? len - 6 : 0;
  let sum = 0;
  let count = 0;
  for (let i = start + 1; i < len; i++) {
    const dt = tapTimesMs[i] - tapTimesMs[i - 1];
    if (dt >= 200 && dt <= 3500) {
      sum += dt;
      count += 1;
    }
  }
  if (count === 0) return null;
  return clampBpm(60000 / (sum / count));
}
