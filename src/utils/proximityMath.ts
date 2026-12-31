import type {
  DataSignalType,
  FxNodeData,
  FxType,
  HardwareInputData,
  LoopKind,
  LoopNode,
  MasterOutData,
  NodeCategory,
  NonLoopKind,
  ProximityBeam,
  SpeakerConfig,
} from '../types/loop';

export const PROXIMITY_MAX_EDGE_DIST = 260;
/** Edge-to-edge distance within which proximity reaches 100% without nodes touching or sticking. */
export const PROXIMITY_FULL_EDGE_DIST = 108;

export const MASTER_OUT_COLOR = '#ef9a47';   // warm copper-amber
export const AUDIO_IN_COLOR = '#58d1b5';     // crisp seafoam-teal
export const MIDI_IN_COLOR = '#b08ef7';      // luminous iris
export const FX_AUDIO_COLOR = '#f2c15c';     // studio brass-gold
export const FX_MIDI_COLOR = '#c084fc';      // electric lavender

export const NON_LOOP_DEFAULT_RADIUS = 72;
export const MASTER_OUT_DEFAULT_RADIUS = 84;

export const RADIUS_MIN_FACTOR = 0.45;
export const RADIUS_MAX_FACTOR = 1.65;

export function isNonLoopKind(kind: LoopKind): kind is NonLoopKind {
  return kind === 'masterOut' || kind === 'audioInput' || kind === 'midiInput' || kind === 'fx';
}

export function getNodeCategory(kind: LoopKind): NodeCategory {
  return isNonLoopKind(kind) ? 'non-loop' : 'loop';
}

export function getNodeInputSignal(node: Pick<LoopNode, 'kind' | 'fx'>): DataSignalType | null {
  switch (node.kind) {
    case 'audio':
    case 'masterOut':
      return 'audio';
    case 'midi':
      return 'midi';
    case 'curve':
      return 'curve';
    case 'fx':
      return node.fx?.signalType === 'midi' ? 'midi' : 'audio';
    case 'audioInput':
    case 'midiInput':
    case 'empty':
    case 'trigger':
    default:
      return null;
  }
}

export function getNodeOutputSignal(node: Pick<LoopNode, 'kind' | 'fx'>): DataSignalType | null {
  switch (node.kind) {
    case 'audio':
    case 'audioInput':
      return 'audio';
    case 'midi':
    case 'midiInput':
      return 'midi';
    case 'curve':
      return 'curve';
    case 'fx':
      return node.fx?.signalType === 'midi' ? 'midi' : 'audio';
    case 'masterOut':
    case 'empty':
    case 'trigger':
    default:
      return null;
  }
}

/**
 * Signal hierarchy rank to guarantee predictable, cycle-free proximity beam routing:
 * 0: hardware inputs (sources only)
 * 1: loop nodes
 * 2: FX nodes (mix multiple upstream signals and beam onward)
 * 3: Master Out (hardware sink only)
 */
export function getNodeSignalRank(node: Pick<LoopNode, 'kind'>): number {
  switch (node.kind) {
    case 'audioInput':
    case 'midiInput':
      return 0;
    case 'fx':
      return 2;
    case 'masterOut':
      return 3;
    default:
      return 1;
  }
}

/**
 * Determines if `src` can emit a proximity beam directly into `dst`.
 * Rules:
 * - No self-connections
 * - Signal types must match (audio->audio, midi->midi, curve->curve)
 * - Strictly respects signal rank (input -> loop -> fx -> masterOut, plus input -> fx/masterOut, loop -> masterOut)
 * - For same-rank pairs (loop -> loop, fx -> fx), flows strictly left-to-right (ties broken by id) to avoid cycles
 */
export function canProximityBeam(src: LoopNode, dst: LoopNode): DataSignalType | null {
  if (src.id === dst.id) return null;
  const outSig = getNodeOutputSignal(src);
  const inSig = getNodeInputSignal(dst);
  if (!outSig || !inSig || outSig !== inSig) return null;

  const srcRank = getNodeSignalRank(src);
  const dstRank = getNodeSignalRank(dst);
  if (srcRank > dstRank) return null;

  if (srcRank === dstRank) {
    if (src.x > dst.x) return null;
    if (src.x === dst.x && src.id >= dst.id) return null;
  }

  return outSig;
}

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

export function computeEdgeDistance(
  a: Pick<LoopNode, 'x' | 'y' | 'radius'>,
  b: Pick<LoopNode, 'x' | 'y' | 'radius'>,
): number {
  return Math.max(0, Math.hypot(b.x - a.x, b.y - a.y) - a.radius - b.radius);
}

/**
 * Computes all active proximity beams between compatible nodes.
 * A node automatically beams to ALL nearby compatible nodes (fan-out),
 * and a single FX or Master Out node receives ALL nearby compatible beams (mixing/fan-in).
 * Distance sets both connection state (beyond maxEdgeDist => disconnected) and intensity (0..1),
 * reaching 100% cleanly within `fullEdgeDist` so nodes never need to touch or stick.
 */
export function computeProximityBeams(
  nodes: LoopNode[],
  maxEdgeDist: number = PROXIMITY_MAX_EDGE_DIST,
  fullEdgeDist: number = PROXIMITY_FULL_EDGE_DIST,
): ProximityBeam[] {
  if (nodes.length <= 1) return [];
  const safeRange = Math.max(10, maxEdgeDist);
  const safeFull = Math.min(safeRange * 0.6, Math.max(0, fullEdgeDist));
  const falloffSpan = Math.max(1, safeRange - safeFull);
  const beams: ProximityBeam[] = [];

  for (let i = 0; i < nodes.length; i++) {
    const src = nodes[i];
    if (!getNodeOutputSignal(src)) continue;

    for (let j = 0; j < nodes.length; j++) {
      if (i === j) continue;
      const dst = nodes[j];
      const dataType = canProximityBeam(src, dst);
      if (!dataType) continue;

      const distance = computeEdgeDistance(src, dst);
      if (distance >= safeRange) continue;

      const proximity =
        distance <= safeFull ? 1 : clamp01(1 - (distance - safeFull) / falloffSpan);
      const srcGain = clamp01(src.volume);
      const effectiveGain = clamp01(srcGain * proximity);

      beams.push({
        id: `beam:${src.id}->${dst.id}`,
        fromId: src.id,
        toId: dst.id,
        dataType,
        distance: Number(distance.toFixed(2)),
        maxRange: safeRange,
        proximity: Number(proximity.toFixed(4)),
        effectiveGain: Number(effectiveGain.toFixed(4)),
      });
    }
  }

  return beams;
}

// --- Node radius <-> Output Gain mapping (resizing adjusts gain directly!) ---

export function getNodeReferenceRadius(node: Pick<LoopNode, 'kind' | 'radius' | 'refRadius'>): number {
  if (typeof node.refRadius === 'number' && Number.isFinite(node.refRadius) && node.refRadius > 0) {
    return node.refRadius;
  }
  if (node.kind === 'masterOut') return MASTER_OUT_DEFAULT_RADIUS;
  if (isNonLoopKind(node.kind)) return NON_LOOP_DEFAULT_RADIUS;
  return Math.max(12, node.radius);
}

export function getNodeRadiusBounds(node: Pick<LoopNode, 'kind' | 'radius' | 'refRadius'>): {
  min: number;
  max: number;
  ref: number;
} {
  const ref = getNodeReferenceRadius(node);
  return {
    min: Math.max(4, Number((ref * RADIUS_MIN_FACTOR).toFixed(2))),
    max: Number((ref * RADIUS_MAX_FACTOR).toFixed(2)),
    ref,
  };
}

export function radiusToGain(radius: number, bounds: { min: number; max: number }): number {
  const span = Math.max(1e-6, bounds.max - bounds.min);
  return Number(clamp01((radius - bounds.min) / span).toFixed(3));
}

export function gainToRadius(gain: number, bounds: { min: number; max: number }): number {
  const g = clamp01(gain);
  return Number((bounds.min + g * (bounds.max - bounds.min)).toFixed(2));
}

/** Applies a resize gesture to a node, updating both its visual radius and its output gain (volume). */
export function applyNodeResize(
  node: LoopNode,
  rawRadius: number,
): { radius: number; volume: number; refRadius: number } {
  const bounds = getNodeRadiusBounds(node);
  const clampedRadius = Number(Math.max(bounds.min, Math.min(bounds.max, rawRadius)).toFixed(2));
  const volume = radiusToGain(clampedRadius, bounds);
  return {
    radius: clampedRadius,
    volume,
    refRadius: bounds.ref,
  };
}

// --- Master Out speaker channel layout helpers ---

export const SPEAKER_CONFIGS: ReadonlyArray<{ id: SpeakerConfig; label: string; channels: number }> = [
  { id: 'mono', label: 'Mono', channels: 1 },
  { id: 'stereo', label: 'Stereo', channels: 2 },
  { id: 'quad', label: 'Quad', channels: 4 },
  { id: '5.1', label: '5.1', channels: 6 },
  { id: '7.1', label: '7.1', channels: 8 },
  { id: 'custom', label: 'Custom', channels: 2 },
];

export function getSpeakerChannelCount(config: SpeakerConfig, customCount = 2): number {
  switch (config) {
    case 'mono':
      return 1;
    case 'stereo':
      return 2;
    case 'quad':
      return 4;
    case '5.1':
      return 6;
    case '7.1':
      return 8;
    case 'custom':
    default:
      return Math.max(1, Math.min(32, Math.round(customCount || 2)));
  }
}

export interface SpeakerPosition {
  label: string;
  /** Normalized offset inside [-1, 1] square/circle */
  x: number;
  y: number;
}

export function getSpeakerPositions(config: SpeakerConfig, channelCount: number): SpeakerPosition[] {
  switch (config) {
    case 'mono':
      return [{ label: 'C', x: 0, y: -0.5 }];
    case 'stereo':
      return [
        { label: 'L', x: -0.62, y: -0.35 },
        { label: 'R', x: 0.62, y: -0.35 },
      ];
    case 'quad':
      return [
        { label: 'FL', x: -0.62, y: -0.58 },
        { label: 'FR', x: 0.62, y: -0.58 },
        { label: 'RL', x: -0.62, y: 0.58 },
        { label: 'RR', x: 0.62, y: 0.58 },
      ];
    case '5.1':
      return [
        { label: 'L', x: -0.66, y: -0.52 },
        { label: 'C', x: 0, y: -0.74 },
        { label: 'R', x: 0.66, y: -0.52 },
        { label: 'LFE', x: 0, y: -0.1 },
        { label: 'LS', x: -0.72, y: 0.54 },
        { label: 'RS', x: 0.72, y: 0.54 },
      ];
    case '7.1':
      return [
        { label: 'L', x: -0.62, y: -0.62 },
        { label: 'C', x: 0, y: -0.78 },
        { label: 'R', x: 0.62, y: -0.62 },
        { label: 'LFE', x: 0, y: -0.12 },
        { label: 'LS', x: -0.82, y: 0.04 },
        { label: 'RS', x: 0.82, y: 0.04 },
        { label: 'LB', x: -0.56, y: 0.68 },
        { label: 'RB', x: 0.56, y: 0.68 },
      ];
    case 'custom':
    default: {
      const count = Math.max(1, Math.min(16, Math.round(channelCount || 2)));
      return Array.from({ length: count }, (_, i) => {
        const ang = (i / count) * Math.PI * 2 - Math.PI / 2;
        return {
          label: `${i + 1}`,
          x: Math.cos(ang) * 0.7,
          y: Math.sin(ang) * 0.7,
        };
      });
    }
  }
}

// --- Default factories for non-loop node data ---

export function createDefaultMasterOutData(channelCount = 2): MasterOutData {
  const safe = Math.max(1, Math.min(32, Math.round(channelCount || 2)));
  let config: SpeakerConfig = 'custom';
  if (safe === 1) config = 'mono';
  else if (safe === 2) config = 'stereo';
  else if (safe === 4) config = 'quad';
  else if (safe === 6) config = '5.1';
  else if (safe === 8) config = '7.1';
  return {
    channelCount: safe,
    config,
    hardwareOutputId: null,
  };
}

export function createDefaultHardwareInputData(kind: 'audioInput' | 'midiInput'): HardwareInputData {
  return {
    busId: kind === 'audioInput' ? 'bus-in-stereo-1' : null,
    deviceId: null,
    label: kind === 'audioInput' ? 'Stereo In' : 'MIDI In',
    channels: kind === 'audioInput' ? 'stereo' : undefined,
    liveEnabled: false,
  };
}

export function createDefaultFxData(fxType: FxType = 'reverb'): FxNodeData {
  const isMidi = fxType === 'midiEcho' || fxType === 'midiTranspose';
  return {
    signalType: isMidi ? 'midi' : 'audio',
    fxType,
    mix: 0.55,
    param1: fxType === 'delay' ? 0.38 : fxType === 'filter' ? 0.52 : fxType === 'distortion' ? 0.45 : fxType === 'midiTranspose' ? 0.6 : 0.62,
    param2: fxType === 'delay' ? 0.45 : fxType === 'filter' ? 0.3 : 0.4,
  };
}

export function getFxLabel(fxType: FxType): string {
  switch (fxType) {
    case 'reverb':
      return 'Reverb';
    case 'delay':
      return 'Delay';
    case 'filter':
      return 'Filter';
    case 'distortion':
      return 'Drive';
    case 'midiEcho':
      return 'MIDI Echo';
    case 'midiTranspose':
      return 'Transpose';
  }
}

export function getBeamColor(dataType: DataSignalType): string {
  if (dataType === 'audio') return '#7bd3e8';
  if (dataType === 'midi') return '#c9a6f7';
  return '#f2a66d';
}
