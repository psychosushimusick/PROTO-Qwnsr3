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
  return Math.max(0, Math.min(0.75, Number(n.toFixed(3))));
}

export function clampCrossfader(value: unknown): number {
  const n = typeof value === 'number' && Number.isFinite(value) ? value : 0.5;
  return Math.max(0, Math.min(1, Number(n.toFixed(3))));
}

/** Parses a time signature into numerator (beats/subdivisions) and denominator (note value). */
export function parseTimeSignature(sig: TimeSignature = '4/4'): { numerator: number; denominator: number } {
  switch (sig) {
    case '3/4':
      return { numerator: 3, denominator: 4 };
    case '5/4':
      return { numerator: 5, denominator: 4 };
    case '6/8':
      return { numerator: 6, denominator: 8 };
    case '7/8':
      return { numerator: 7, denominator: 8 };
    case '4/4':
    default:
      return { numerator: 4, denominator: 4 };
  }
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
  const { numerator, denominator } = parseTimeSignature(sig);
  return numerator * (4 / denominator);
}

/** Returns the number of metronome pulse clicks per bar (numerator). */
export function getMetronomeClicksPerBar(sig: TimeSignature = '4/4'): number {
  return parseTimeSignature(sig).numerator;
}

/** Duration of one metronome click in quarter-note beats. */
export function getMetronomeClickStepBeats(sig: TimeSignature = '4/4'): number {
  const { denominator } = parseTimeSignature(sig);
  return 4 / denominator;
}

/** Formats a total beat position into bar.beat.sixteenth respecting the active time signature. */
export function formatBarBeatSub(totalBeats: number, sig: TimeSignature = '4/4'): string {
  const safeBeats = Math.max(0, Number.isFinite(totalBeats) ? totalBeats : 0);
  const { numerator, denominator } = parseTimeSignature(sig);
  const stepBeats = 4 / denominator;
  const barBeats = numerator * stepBeats;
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
  const barBeats = getBeatsPerBar(sig);
  const bars = beats / barBeats;
  if (Math.abs(bars - Math.round(bars)) < 0.001 && Math.round(bars) >= 1) {
    const rounded = Math.round(bars);
    return `${rounded} ${rounded === 1 ? 'bar' : 'bars'}`;
  }
  const cleanBeats = Number(beats.toFixed(2));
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
  // Delay the center (0.5) toward up to 0.72 smoothly with triangular offset
  const maxDelay = 0.22 * (s / 0.75);
  const weight = frac <= 0.5 ? frac * 2 : (1 - frac) * 2;
  return beatFloor + Math.min(0.999, frac + weight * maxDelay);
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
  const safeBeat = Math.max(0, Number.isFinite(currentBeat) ? currentBeat : 0);
  if (quantization === 'off') return safeBeat;
  const barBeats = getBeatsPerBar(sig);
  const grid =
    quantization === 'beat'
      ? getMetronomeClickStepBeats(sig)
      : quantization === '2bars'
        ? barBeats * 2
        : barBeats;
  const eps = 1e-4;
  const remainder = safeBeat % grid;
  if (remainder < eps) return safeBeat;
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
    const t = (x - 0.5) * 2; // 0..1
    return Number(Math.cos(t * (Math.PI / 2)).toFixed(4));
  }
  // group === 'B'
  if (x >= 0.5) return 1;
  const t = x * 2; // 0..1
  return Number(Math.sin(t * (Math.PI / 2)).toFixed(4));
}

/** Solo-safe check: Master Out and FX nodes never get muted when another node is soloed. */
export function isSoloSafeNode(node: Pick<LoopNode, 'kind'>): boolean {
  return node.kind === 'masterOut' || node.kind === 'fx';
}

/** Computes whether a node is effectively audible considering mute + solo + solo-safe rules. */
export function isNodeEffectivelyMuted(node: LoopNode, allNodes: LoopNode[]): boolean {
  if (node.muteSound) return true;
  if (isSoloSafeNode(node)) return false;
  const anySoloed = allNodes.some((n) => !isSoloSafeNode(n) && Boolean(n.solo));
  if (!anySoloed) return false;
  return !node.solo;
}

/** Computes effective linear output gain for a node (mute/solo + volume + crossfader). */
export function getEffectiveNodeGain(
  node: LoopNode,
  allNodes: LoopNode[],
  crossfader = 0.5,
): number {
  if (isNodeEffectivelyMuted(node, allNodes)) return 0;
  const xf = isSoloSafeNode(node) ? 1 : getCrossfaderGain(node.crossfadeGroup, crossfader);
  return Math.max(0, Math.min(1, node.volume * xf));
}

/** Captures a named SceneSnapshot of node mute/solo/gain/radius/position/FX/crossfade state. */
export function captureSceneSnapshot(
  canvas: Pick<StudioCanvas, 'loops' | 'crossfader'>,
  name: string,
  id?: string,
): SceneSnapshot {
  return {
    id: id ?? `scene-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
    name: name.trim() || 'Scene',
    createdAt: Date.now(),
    crossfader: clampCrossfader(canvas.crossfader ?? 0.5),
    nodes: canvas.loops.map((node) => ({
      id: node.id,
      muteSound: Boolean(node.muteSound),
      solo: Boolean(node.solo),
      volume: Number(node.volume.toFixed(3)),
      radius: Number(node.radius.toFixed(2)),
      x: Number(node.x.toFixed(2)),
      y: Number(node.y.toFixed(2)),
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
  const byId = new Map(scene.nodes.map((n) => [n.id, n]));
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
  return mappings.filter((m) => {
    if (m.messageType !== event.messageType) return false;
    if (m.number !== event.number) return false;
    if (m.deviceId !== 'any' && m.deviceId !== event.deviceId) return false;
    if (m.channel !== 0 && event.channel !== 0 && m.channel !== event.channel) return false;
    return true;
  });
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
  if (tapTimesMs.length < 2) return null;
  const recent = tapTimesMs.slice(-6);
  const intervals: number[] = [];
  for (let i = 1; i < recent.length; i++) {
    const dt = recent[i] - recent[i - 1];
    if (dt >= 200 && dt <= 3500) {
      intervals.push(dt);
    }
  }
  if (intervals.length === 0) return null;
  const avgMs = intervals.reduce((a, b) => a + b, 0) / intervals.length;
  return clampBpm(60000 / avgMs);
}
