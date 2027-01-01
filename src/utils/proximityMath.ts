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
  NodeIoChannels,
  SpeakerConfig,
  StereoChannelSelection,
  StereoRoutingInfo,
} from '../types/loop';

export const PROXIMITY_MAX_EDGE_DIST = 260;
/** Edge-to-edge distance within which proximity reaches 100% without nodes touching or sticking. */
export const PROXIMITY_FULL_EDGE_DIST = 108;

export const MASTER_OUT_COLOR = '#ef9a47';   // warm copper-amber
export const AUDIO_IN_COLOR = '#58d1b5';     // crisp seafoam-teal
export const MIDI_IN_COLOR = '#b08ef7';      // luminous iris
export const FX_AUDIO_COLOR = '#f2c15c';     // studio brass-gold
export const FX_MIDI_COLOR = '#c084fc';      // electric lavender
export const SIGNAL_TO_TRIGGER_COLOR = '#f97316'; // vibrant signal-amber
export const BUTTON_NODE_COLOR = '#f43f5e';       // tactile rose-coral

export const NON_LOOP_DEFAULT_RADIUS = 72;
export const MASTER_OUT_DEFAULT_RADIUS = 84;

export const RADIUS_MIN_FACTOR = 0.45;
export const RADIUS_MAX_FACTOR = 1.65;

// Numeric signal encoding for hot inner loops (0 = none, 1 = audio, 2 = midi, 3 = curve)
const SIG_NONE = 0;
const SIG_AUDIO = 1;
const SIG_MIDI = 2;
const SIG_CURVE = 3;
const SIG_NAMES: readonly (DataSignalType | null)[] = [null, 'audio', 'midi', 'curve'];

// Memoization cache for identical node-array references + range parameters
interface BeamCacheEntry {
  maxEdgeDist: number;
  fullEdgeDist: number;
  beams: ProximityBeam[];
}
const beamArrayCache = new WeakMap<LoopNode[], BeamCacheEntry>();

function round2(n: number): number {
  return Math.round(n * 100) * 0.01;
}

function round3(n: number): number {
  return Math.round(n * 1000) * 0.001;
}

function round4(n: number): number {
  return Math.round(n * 10000) * 0.0001;
}

export function isNonLoopKind(kind: LoopKind): kind is NonLoopKind {
  return (
    kind === 'masterOut' ||
    kind === 'audioInput' ||
    kind === 'midiInput' ||
    kind === 'fx' ||
    kind === 'signalToTrigger' ||
    kind === 'button'
  );
}

/** Non-loop nodes that emit triggers from their dedicated bottom trigger output handle. */
export function isTriggerEmitterNonLoop(kind: LoopKind): boolean {
  return kind === 'signalToTrigger' || kind === 'button';
}

/** Returns true unless the node is explicitly disabled (`enabled === false`). */
export function isNodeEnabled(node: Pick<LoopNode, 'enabled'>): boolean {
  return node.enabled !== false;
}

/** Hardware inputs are strictly output-only sources (never accept incoming software beams). */
export function isOutputOnlyNode(node: Pick<LoopNode, 'kind'>): boolean {
  return node.kind === 'audioInput' || node.kind === 'midiInput';
}

/** Hardware outputs (Master Out) are strictly input-only sinks (never emit beams back into software). */
export function isInputOnlyNode(node: Pick<LoopNode, 'kind'>): boolean {
  return node.kind === 'masterOut';
}

export function getNodeIoChannels(node: Pick<LoopNode, 'kind' | 'ioChannels' | 'masterOut'>): NodeIoChannels {
  if (node.ioChannels === 'stereo' || node.ioChannels === 'mono') return node.ioChannels;
  if (node.kind === 'masterOut') {
    return (node.masterOut?.channelCount ?? 2) >= 2 ? 'stereo' : 'mono';
  }
  return 'mono';
}

export function isStereoNode(node: Pick<LoopNode, 'kind' | 'ioChannels' | 'masterOut'>): boolean {
  return getNodeIoChannels(node) === 'stereo';
}

export const STEREO_CENTRE_SNAP_THRESHOLD = 0.22;

/**
 * Computes spatial stereo channel selection and 2x2 routing matrix [L->L, L->R, R->L, R->R].
 * - Upper positioning (dy < -threshold) selects upper channel (Ch 1 / Left).
 * - Lower positioning (dy > +threshold) selects lower channel (Ch 2 / Right).
 * - Horizontal centre-axis snapping (|dy| <= threshold) duplicates mono into both L+R (or maps stereo L->L, R->R).
 */
export function computeSpatialStereoRouting(
  src: Pick<LoopNode, 'x' | 'y' | 'radius' | 'kind' | 'ioChannels' | 'masterOut'>,
  dst: Pick<LoopNode, 'x' | 'y' | 'radius' | 'kind' | 'ioChannels' | 'masterOut'>,
): StereoRoutingInfo {
  const sourceChannels = getNodeIoChannels(src);
  const targetChannels = getNodeIoChannels(dst);

  // Relative vertical offset of src vs dst normalized by target radius (for target input zone)
  const dstRefR = Math.max(24, dst.radius);
  const srcRelToDst = (src.y - dst.y) / dstRefR;
  // Relative vertical offset of dst vs src normalized by source radius (for source output zone)
  const srcRefR = Math.max(24, src.radius);
  const dstRelToSrc = (dst.y - src.y) / srcRefR;

  let targetSelection: StereoChannelSelection = 'both';
  let sourceSelection: StereoChannelSelection = 'both';
  let snappedToCentre = false;

  if (targetChannels === 'stereo') {
    if (Math.abs(srcRelToDst) <= STEREO_CENTRE_SNAP_THRESHOLD) {
      targetSelection = 'both';
      snappedToCentre = true;
    } else if (srcRelToDst < 0) {
      targetSelection = 'ch1';
    } else {
      targetSelection = 'ch2';
    }
  }

  if (sourceChannels === 'stereo') {
    if (Math.abs(dstRelToSrc) <= STEREO_CENTRE_SNAP_THRESHOLD) {
      sourceSelection = 'both';
      snappedToCentre = true;
    } else if (dstRelToSrc < 0) {
      sourceSelection = 'ch1';
    } else {
      sourceSelection = 'ch2';
    }
  }

  // Build deterministic 2x2 matrix: [L->L, L->R, R->L, R->R]
  let matrix: [number, number, number, number] = [1, 0, 0, 1];
  if (sourceChannels === 'mono' && targetChannels === 'mono') {
    matrix = [1, 0, 0, 1];
  } else if (sourceChannels === 'mono' && targetChannels === 'stereo') {
    if (targetSelection === 'ch1') {
      matrix = [1, 0, 0, 0];
    } else if (targetSelection === 'ch2') {
      matrix = [0, 1, 0, 0];
    } else {
      // Centre-axis snap duplicates mono into both L and R
      matrix = [1, 1, 0, 0];
    }
  } else if (sourceChannels === 'stereo' && targetChannels === 'mono') {
    if (sourceSelection === 'ch1') {
      matrix = [1, 0, 0, 0];
    } else if (sourceSelection === 'ch2') {
      matrix = [0, 0, 1, 0];
    } else {
      matrix = [0.5, 0, 0.5, 0];
    }
  } else {
    // Stereo -> Stereo
    if (sourceSelection === 'both' && targetSelection === 'both') {
      matrix = [1, 0, 0, 1];
    } else if (sourceSelection === 'ch1' && targetSelection === 'ch1') {
      matrix = [1, 0, 0, 0];
    } else if (sourceSelection === 'ch1' && targetSelection === 'ch2') {
      matrix = [0, 1, 0, 0];
    } else if (sourceSelection === 'ch1' && targetSelection === 'both') {
      matrix = [1, 1, 0, 0];
    } else if (sourceSelection === 'ch2' && targetSelection === 'ch1') {
      matrix = [0, 0, 1, 0];
    } else if (sourceSelection === 'ch2' && targetSelection === 'ch2') {
      matrix = [0, 0, 0, 1];
    } else if (sourceSelection === 'ch2' && targetSelection === 'both') {
      matrix = [0, 0, 1, 1];
    } else if (sourceSelection === 'both' && targetSelection === 'ch1') {
      matrix = [0.5, 0, 0.5, 0];
    } else {
      // both -> ch2
      matrix = [0, 0.5, 0, 0.5];
    }
  }

  return {
    sourceChannels,
    targetChannels,
    sourceSelection,
    targetSelection,
    snappedToCentre,
    matrix,
  };
}

export function computeChannelMatrixGains(
  routing: StereoRoutingInfo | undefined,
  gain: number,
): [number, number, number, number] {
  const g = clamp01(gain);
  if (!routing) return [g, 0, 0, g];
  const [m0, m1, m2, m3] = routing.matrix;
  return [m0 * g, m1 * g, m2 * g, m3 * g];
}

export function getNodeCategory(kind: LoopKind): NodeCategory {
  return isNonLoopKind(kind) ? 'non-loop' : 'loop';
}

const MASK_NONE = 0;
const MASK_AUDIO = 1;
const MASK_MIDI = 2;
const MASK_CURVE = 4;

function getInputSignalMask(node: Pick<LoopNode, 'kind' | 'fx'>): number {
  switch (node.kind) {
    case 'audio':
    case 'masterOut':
      return MASK_AUDIO;
    case 'midi':
      return MASK_MIDI;
    case 'curve':
      return MASK_CURVE;
    case 'fx':
      return node.fx?.signalType === 'midi' ? MASK_MIDI : MASK_AUDIO;
    case 'signalToTrigger':
      return MASK_AUDIO | MASK_MIDI;
    default:
      return MASK_NONE;
  }
}

function getOutputSignalMask(node: Pick<LoopNode, 'kind' | 'fx'>): number {
  switch (node.kind) {
    case 'audio':
    case 'audioInput':
      return MASK_AUDIO;
    case 'midi':
    case 'midiInput':
      return MASK_MIDI;
    case 'curve':
      return MASK_CURVE;
    case 'fx':
      return node.fx?.signalType === 'midi' ? MASK_MIDI : MASK_AUDIO;
    case 'signalToTrigger':
      return MASK_AUDIO | MASK_MIDI;
    default:
      return MASK_NONE;
  }
}

function maskToSignalList(mask: number): DataSignalType[] {
  const out: DataSignalType[] = [];
  if (mask & MASK_AUDIO) out.push('audio');
  if (mask & MASK_MIDI) out.push('midi');
  if (mask & MASK_CURVE) out.push('curve');
  return out;
}

function getInputSignalCode(node: Pick<LoopNode, 'kind' | 'fx'>): number {
  const mask = getInputSignalMask(node);
  if (mask & MASK_AUDIO) return SIG_AUDIO;
  if (mask & MASK_MIDI) return SIG_MIDI;
  if (mask & MASK_CURVE) return SIG_CURVE;
  return SIG_NONE;
}

function getOutputSignalCode(node: Pick<LoopNode, 'kind' | 'fx'>): number {
  const mask = getOutputSignalMask(node);
  if (mask & MASK_AUDIO) return SIG_AUDIO;
  if (mask & MASK_MIDI) return SIG_MIDI;
  if (mask & MASK_CURVE) return SIG_CURVE;
  return SIG_NONE;
}

/**
 * Authoritative directionality & signal-compatibility check used by UI, YAML persistence,
 * transport, and Web Audio engine.
 */
export function canConnectSignalNodes(
  src: Pick<LoopNode, 'id' | 'kind' | 'fx'>,
  dst: Pick<LoopNode, 'id' | 'kind' | 'fx'>,
): { allowed: boolean; dataTypes: DataSignalType[] } {
  if (src.id === dst.id) return { allowed: false, dataTypes: [] };
  if (isInputOnlyNode(src)) return { allowed: false, dataTypes: [] };
  if (isOutputOnlyNode(dst)) return { allowed: false, dataTypes: [] };
  const shared = getOutputSignalMask(src) & getInputSignalMask(dst);
  if (shared === 0) return { allowed: false, dataTypes: [] };
  return { allowed: true, dataTypes: maskToSignalList(shared) };
}

export function getNodeInputSignal(node: Pick<LoopNode, 'kind' | 'fx'>): DataSignalType | null {
  return SIG_NAMES[getInputSignalCode(node)];
}

export function getNodeOutputSignal(node: Pick<LoopNode, 'kind' | 'fx'>): DataSignalType | null {
  return SIG_NAMES[getOutputSignalCode(node)];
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
    case 'signalToTrigger':
      return 2;
    case 'masterOut':
      return 3;
    default:
      return 1;
  }
}

/**
 * Determines if `src` can emit a proximity beam directly into `dst`.
 */
export function canProximityBeam(src: LoopNode, dst: LoopNode): DataSignalType | null {
  const compat = canConnectSignalNodes(src, dst);
  if (!compat.allowed || compat.dataTypes.length === 0) return null;

  const srcRank = getNodeSignalRank(src);
  const dstRank = getNodeSignalRank(dst);
  if (srcRank > dstRank) return null;

  if (srcRank === dstRank) {
    if (src.x > dst.x) return null;
    if (src.x === dst.x && src.id >= dst.id) return null;
  }

  return compat.dataTypes[0];
}

export function clamp01(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return value >= 1 ? 1 : value;
}

export function computeEdgeDistance(
  a: Pick<LoopNode, 'x' | 'y' | 'radius'>,
  b: Pick<LoopNode, 'x' | 'y' | 'radius'>,
): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const d = Math.sqrt(dx * dx + dy * dy) - a.radius - b.radius;
  return d > 0 ? d : 0;
}

/**
 * Computes all active proximity beams between compatible nodes.
 * Uses precomputed flat typed arrays, squared-distance early rejection,
 * uniform spatial hashing for large graphs (N >= 16), zero-string rounding,
 * and WeakMap memoization for identical node array references.
 */
export function computeProximityBeams(
  nodes: LoopNode[],
  maxEdgeDist: number = PROXIMITY_MAX_EDGE_DIST,
  fullEdgeDist: number = PROXIMITY_FULL_EDGE_DIST,
): ProximityBeam[] {
  const n = nodes.length;
  if (n <= 1) return [];

  const cached = beamArrayCache.get(nodes);
  if (cached && cached.maxEdgeDist === maxEdgeDist && cached.fullEdgeDist === fullEdgeDist) {
    return cached.beams;
  }

  const safeRange = maxEdgeDist > 10 ? maxEdgeDist : 10;
  const safeFull = Math.min(safeRange * 0.6, fullEdgeDist > 0 ? fullEdgeDist : 0);
  const invFalloffSpan = 1 / Math.max(1, safeRange - safeFull);

  // Precompute flat per-node arrays once in O(N)
  const xs = new Float64Array(n);
  const ys = new Float64Array(n);
  const rs = new Float64Array(n);
  const vols = new Float64Array(n);
  const outSigs = new Uint8Array(n);
  const inSigs = new Uint8Array(n);
  const ranks = new Uint8Array(n);
  let maxRadius = 0;

  for (let i = 0; i < n; i++) {
    const node = nodes[i];
    xs[i] = node.x;
    ys[i] = node.y;
    const r = node.radius;
    rs[i] = r;
    if (r > maxRadius) maxRadius = r;
    vols[i] = clamp01(node.volume);
    const disabledNonLoop = isNonLoopKind(node.kind) && node.enabled === false;
    outSigs[i] = disabledNonLoop ? MASK_NONE : getOutputSignalMask(node);
    inSigs[i] = disabledNonLoop ? MASK_NONE : getInputSignalMask(node);
    ranks[i] = getNodeSignalRank(node);
  }

  const beams: ProximityBeam[] = [];

  const evaluatePair = (i: number, j: number) => {
    const sharedMask = outSigs[i] & inSigs[j];
    if (sharedMask === 0) return;
    if (isInputOnlyNode(nodes[i]) || isOutputOnlyNode(nodes[j])) return;
    const srcRank = ranks[i];
    const dstRank = ranks[j];
    if (srcRank > dstRank) return;
    if (srcRank === dstRank) {
      if (xs[i] > xs[j]) return;
      if (xs[i] === xs[j] && nodes[i].id >= nodes[j].id) return;
    }

    const dx = xs[j] - xs[i];
    const dy = ys[j] - ys[i];
    const sumR = rs[i] + rs[j];
    const maxCenterDist = safeRange + sumR;
    const distSq = dx * dx + dy * dy;
    if (distSq >= maxCenterDist * maxCenterDist) return;

    const rawDist = Math.sqrt(distSq) - sumR;
    const distance = rawDist > 0 ? rawDist : 0;
    if (distance >= safeRange) return;

    const proximity =
      distance <= safeFull ? 1 : clamp01(1 - (distance - safeFull) * invFalloffSpan);
    const effectiveGain = clamp01(vols[i] * proximity);
    const srcId = nodes[i].id;
    const dstId = nodes[j].id;

    const dataType: DataSignalType =
      (sharedMask & MASK_AUDIO) ? 'audio' : (sharedMask & MASK_MIDI) ? 'midi' : 'curve';

    beams.push({
      id: `beam:${srcId}->${dstId}`,
      fromId: srcId,
      toId: dstId,
      dataType,
      distance: round2(distance),
      maxRange: safeRange,
      proximity: round4(proximity),
      effectiveGain: round4(effectiveGain),
      ...(dataType === 'audio'
        ? { stereoRouting: computeSpatialStereoRouting(nodes[i], nodes[j]) }
        : {}),
    });
  };

  if (n < 16) {
    // Fast direct loop with squared-distance early-out (no spatial grid overhead for small canvases)
    for (let i = 0; i < n; i++) {
      if (outSigs[i] === SIG_NONE) continue;
      for (let j = 0; j < n; j++) {
        if (i === j) continue;
        evaluatePair(i, j);
      }
    }
  } else {
    // Uniform spatial grid for O(N) average-case beam resolution on large canvases
    const cellSize = Math.max(64, safeRange + maxRadius * 2);
    const invCell = 1 / cellSize;
    const grid = new Map<number, number[]>();

    const hashCell = (cx: number, cy: number): number => ((cx + 32768) << 16) ^ (cy + 32768);

    for (let j = 0; j < n; j++) {
      if (inSigs[j] === SIG_NONE) continue;
      const cx = Math.floor(xs[j] * invCell);
      const cy = Math.floor(ys[j] * invCell);
      const key = hashCell(cx, cy);
      let bucket = grid.get(key);
      if (!bucket) {
        bucket = [];
        grid.set(key, bucket);
      }
      bucket.push(j);
    }

    for (let i = 0; i < n; i++) {
      if (outSigs[i] === SIG_NONE) continue;
      const cx = Math.floor(xs[i] * invCell);
      const cy = Math.floor(ys[i] * invCell);
      for (let ox = -1; ox <= 1; ox++) {
        for (let oy = -1; oy <= 1; oy++) {
          const bucket = grid.get(hashCell(cx + ox, cy + oy));
          if (!bucket) continue;
          for (let b = 0; b < bucket.length; b++) {
            const j = bucket[b];
            if (i !== j) evaluatePair(i, j);
          }
        }
      }
    }
  }

  beamArrayCache.set(nodes, { maxEdgeDist, fullEdgeDist, beams });
  return beams;
}

// --- Node radius <-> Output Gain mapping (resizing adjusts gain directly!) ---

export function getNodeReferenceRadius(node: Pick<LoopNode, 'kind' | 'radius' | 'refRadius'>): number {
  if (typeof node.refRadius === 'number' && Number.isFinite(node.refRadius) && node.refRadius > 0) {
    return node.refRadius;
  }
  if (node.kind === 'masterOut') return MASTER_OUT_DEFAULT_RADIUS;
  if (isNonLoopKind(node.kind)) return NON_LOOP_DEFAULT_RADIUS;
  return node.radius > 12 ? node.radius : 12;
}

export function getNodeRadiusBounds(node: Pick<LoopNode, 'kind' | 'radius' | 'refRadius'>): {
  min: number;
  max: number;
  ref: number;
} {
  const ref = getNodeReferenceRadius(node);
  const rawMin = round2(ref * RADIUS_MIN_FACTOR);
  return {
    min: rawMin > 4 ? rawMin : 4,
    max: round2(ref * RADIUS_MAX_FACTOR),
    ref,
  };
}

export function radiusToGain(radius: number, bounds: { min: number; max: number }): number {
  const span = bounds.max - bounds.min;
  const safeSpan = span > 1e-6 ? span : 1e-6;
  return round3(clamp01((radius - bounds.min) / safeSpan));
}

export function gainToRadius(gain: number, bounds: { min: number; max: number }): number {
  const g = clamp01(gain);
  return round2(bounds.min + g * (bounds.max - bounds.min));
}

/** Applies a resize gesture to a node, updating both its visual radius and its output gain (volume). */
export function applyNodeResize(
  node: LoopNode,
  rawRadius: number,
): { radius: number; volume: number; refRadius: number } {
  const bounds = getNodeRadiusBounds(node);
  const clampedRadius = round2(Math.max(bounds.min, Math.min(bounds.max, rawRadius)));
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

const STATIC_SPEAKER_POSITIONS: Record<Exclude<SpeakerConfig, 'custom'>, SpeakerPosition[]> = {
  mono: [{ label: 'C', x: 0, y: -0.5 }],
  stereo: [
    { label: 'L', x: -0.62, y: -0.35 },
    { label: 'R', x: 0.62, y: -0.35 },
  ],
  quad: [
    { label: 'FL', x: -0.62, y: -0.58 },
    { label: 'FR', x: 0.62, y: -0.58 },
    { label: 'RL', x: -0.62, y: 0.58 },
    { label: 'RR', x: 0.62, y: 0.58 },
  ],
  '5.1': [
    { label: 'L', x: -0.66, y: -0.52 },
    { label: 'C', x: 0, y: -0.74 },
    { label: 'R', x: 0.66, y: -0.52 },
    { label: 'LFE', x: 0, y: -0.1 },
    { label: 'LS', x: -0.72, y: 0.54 },
    { label: 'RS', x: 0.72, y: 0.54 },
  ],
  '7.1': [
    { label: 'L', x: -0.62, y: -0.62 },
    { label: 'C', x: 0, y: -0.78 },
    { label: 'R', x: 0.62, y: -0.62 },
    { label: 'LFE', x: 0, y: -0.12 },
    { label: 'LS', x: -0.82, y: 0.04 },
    { label: 'RS', x: 0.82, y: 0.04 },
    { label: 'LB', x: -0.56, y: 0.68 },
    { label: 'RB', x: 0.56, y: 0.68 },
  ],
};

const customSpeakerCache = new Map<number, SpeakerPosition[]>();

export function getSpeakerPositions(config: SpeakerConfig, channelCount: number): SpeakerPosition[] {
  if (config !== 'custom') {
    const preset = STATIC_SPEAKER_POSITIONS[config];
    if (preset) return preset;
  }
  const count = Math.max(1, Math.min(16, Math.round(channelCount || 2)));
  let cached = customSpeakerCache.get(count);
  if (!cached) {
    cached = Array.from({ length: count }, (_, i) => {
      const ang = (i / count) * Math.PI * 2 - Math.PI / 2;
      return {
        label: `${i + 1}`,
        x: Math.cos(ang) * 0.7,
        y: Math.sin(ang) * 0.7,
      };
    });
    customSpeakerCache.set(count, cached);
  }
  return cached;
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
