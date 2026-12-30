import type { CameraState, LoopNode, PresetId, VoiceType } from '../types/loop';

export const ROOT_LOOP_ID = 'root-loop';
export const ROOT_RADIUS = 138;
export const CHILD_SCALE_RATIO = 0.42;
export const MIN_ZOOM = 0.05;
export const MAX_ZOOM = 1e9;
export const TWO_PI = Math.PI * 2;

export const LOOP_PALETTE: readonly string[] = [
  '#b7ef70', // sage lime (root default)
  '#7ee6b4', // mint
  '#63d2d6', // seafoam
  '#f0c96d', // warm amber
  '#f29674', // terracotta coral
  '#c9b3f5', // soft iris
  '#8fc4f7', // glacier sky
  '#e7a6d1', // rose quartz
];

export const VOICE_OPTIONS: readonly {
  id: VoiceType;
  label: string;
  defaultNote: string;
  defaultDecay: number;
  defaultCutoff: number;
  defaultBeats: number;
}[] = [
  { id: 'kick', label: 'Kick', defaultNote: 'C2', defaultDecay: 0.32, defaultCutoff: 1200, defaultBeats: 4 },
  { id: 'snare', label: 'Snare', defaultNote: 'D3', defaultDecay: 0.18, defaultCutoff: 4200, defaultBeats: 2 },
  { id: 'hat', label: 'Hat', defaultNote: 'A4', defaultDecay: 0.08, defaultCutoff: 8500, defaultBeats: 1 },
  { id: 'sub', label: 'Sub', defaultNote: 'A2', defaultDecay: 0.45, defaultCutoff: 650, defaultBeats: 2 },
  { id: 'pluck', label: 'Pluck', defaultNote: 'E4', defaultDecay: 0.28, defaultCutoff: 2800, defaultBeats: 2 },
  { id: 'bell', label: 'Bell', defaultNote: 'A4', defaultDecay: 0.65, defaultCutoff: 6000, defaultBeats: 2 },
  { id: 'chord', label: 'Chord', defaultNote: 'C4', defaultDecay: 0.55, defaultCutoff: 2400, defaultBeats: 4 },
  { id: 'lead', label: 'Lead', defaultNote: 'G4', defaultDecay: 0.35, defaultCutoff: 3600, defaultBeats: 1 },
];

export const DURATION_OPTIONS: readonly { value: number; label: string }[] = [
  { value: 0.5, label: '1/2 beat' },
  { value: 1, label: '1 beat' },
  { value: 2, label: '2 beats' },
  { value: 4, label: '1 bar' },
  { value: 8, label: '2 bars' },
];

export const SCALE_NOTES: readonly string[] = [
  'A1', 'C2', 'D2', 'E2', 'G2',
  'A2', 'C3', 'D3', 'E3', 'G3',
  'A3', 'C4', 'D4', 'E4', 'G4',
  'A4', 'C5', 'D5', 'E5', 'G5',
  'A5', 'C6',
];

const NOTE_SEMITONES: Record<string, number> = {
  C: 0,
  'C#': 1,
  Db: 1,
  D: 2,
  'D#': 3,
  Eb: 3,
  E: 4,
  F: 5,
  'F#': 6,
  Gb: 6,
  G: 7,
  'G#': 8,
  Ab: 8,
  A: 9,
  'A#': 10,
  Bb: 10,
  B: 11,
};

export function noteToFrequency(note: string): number {
  const match = /^([A-G][#b]?)(-?\d)$/.exec(note.trim());
  if (!match) return 220;
  const [, pitch, octaveStr] = match;
  const semitone = NOTE_SEMITONES[pitch];
  if (semitone === undefined) return 220;
  const octave = Number(octaveStr);
  const midi = (octave + 1) * 12 + semitone;
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/** Step 0 is at 12 o'clock (-PI/2), advancing clockwise. */
export function getPointAngle(pointIndex: number, numPoints: number): number {
  const safeCount = Math.max(1, numPoints);
  return (pointIndex / safeCount) * TWO_PI - Math.PI / 2;
}

/** Normalized phase [0, 1) for a circumference point. */
export function getPointPhase(pointIndex: number, numPoints: number): number {
  const safeCount = Math.max(1, numPoints);
  return ((pointIndex % safeCount) + safeCount) % safeCount / safeCount;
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

/** Zooms camera around a fixed screen point so the world point beneath the cursor does not drift. */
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

/** Returns true if a playhead advancing from prevPhase -> nextPhase (both in [0, 1)) crossed targetPhase. */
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
  let depth = 0;
  let current = loops.find((l) => l.id === loopId);
  const seen = new Set<string>();
  while (current && current.parentId && !seen.has(current.id)) {
    seen.add(current.id);
    depth += 1;
    current = loops.find((l) => l.id === current!.parentId);
  }
  return depth;
}

export function getAncestorChain(loops: LoopNode[], loopId: string): LoopNode[] {
  const chain: LoopNode[] = [];
  let current = loops.find((l) => l.id === loopId);
  const seen = new Set<string>();
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    chain.unshift(current);
    current = current.parentId ? loops.find((l) => l.id === current!.parentId) : undefined;
  }
  return chain;
}

export function collectSubtreeIds(loops: LoopNode[], rootId: string): Set<string> {
  const result = new Set<string>();
  const stack = [rootId];
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (result.has(id)) continue;
    result.add(id);
    for (const loop of loops) {
      if (loop.parentId === id) {
        stack.push(loop.id);
      }
    }
  }
  return result;
}

export function resizeLoopPoints(loop: LoopNode, nextCount: number): LoopNode {
  const clamped = Math.min(16, Math.max(2, Math.round(nextCount)));
  const activePoints = Array.from({ length: clamped }, (_, i) => {
    if (i < loop.activePoints.length) return loop.activePoints[i];
    return false;
  });
  // Ensure parent point indices stay in bounds is handled by caller when shrinking
  return {
    ...loop,
    numPoints: clamped,
    activePoints,
  };
}

export function getVoiceDefaults(voice: VoiceType) {
  return VOICE_OPTIONS.find((v) => v.id === voice) ?? VOICE_OPTIONS[4];
}

const CHILD_VOICE_CYCLE: VoiceType[] = ['pluck', 'hat', 'bell', 'snare', 'sub', 'chord', 'lead', 'kick'];
const CHILD_NOTE_CYCLE = ['E4', 'G4', 'A4', 'C5', 'D5', 'E5', 'C4', 'A3'];

let generatedSeq = 1;
export function createChildLoop(
  parent: LoopNode,
  pointIndex: number,
  worldX: number,
  worldY: number,
  existingCount: number,
  customId?: string,
): LoopNode {
  const depthHint = existingCount % CHILD_VOICE_CYCLE.length;
  const voice = CHILD_VOICE_CYCLE[depthHint];
  const voiceInfo = getVoiceDefaults(voice);
  const note =
    voice === 'kick' || voice === 'sub'
      ? ['A2', 'C3', 'E2', 'G2'][existingCount % 4]
      : CHILD_NOTE_CYCLE[existingCount % CHILD_NOTE_CYCLE.length];
  const color = LOOP_PALETTE[(existingCount % (LOOP_PALETTE.length - 1)) + 1];
  const radius = parent.radius * CHILD_SCALE_RATIO;
  const id = customId ?? `loop-${Date.now()}-${generatedSeq++}`;
  const numPoints = 4;

  // Give child a clear initial pattern so triggering it produces instant musical sound.
  const activePoints =
    voice === 'hat'
      ? [true, true, true, true]
      : voice === 'kick' || voice === 'sub'
        ? [true, false, false, false]
        : [true, false, true, false];

  const parentBeats = Math.max(0.5, parent.durationBeats);
  const durationBeats = Math.max(0.5, Math.min(4, parentBeats / 2));

  return {
    id,
    name: `${voiceInfo.label} ${existingCount}`,
    x: worldX,
    y: worldY,
    radius,
    parentId: parent.id,
    parentPointIndex: pointIndex,
    numPoints,
    activePoints,
    voice,
    note,
    durationBeats,
    decay: voiceInfo.defaultDecay,
    cutoff: voiceInfo.defaultCutoff,
    volume: 0.72,
    color,
  };
}

/** Suggests a clean outward position when adding a child loop via button rather than dragging. */
export function getSuggestedChildPosition(
  parent: LoopNode,
  pointIndex: number,
  siblingIndex: number,
): { x: number; y: number } {
  const baseAngle = getPointAngle(pointIndex, parent.numPoints);
  const fanOffset = siblingIndex === 0 ? 0 : (siblingIndex % 2 === 1 ? 1 : -1) * Math.ceil(siblingIndex / 2) * 0.34;
  const angle = baseAngle + fanOffset;
  const dist = parent.radius * (1.82 + siblingIndex * 0.35);
  return {
    x: parent.x + Math.cos(angle) * dist,
    y: parent.y + Math.sin(angle) * dist,
  };
}

export function createBlankRoot(): LoopNode[] {
  return [
    {
      id: ROOT_LOOP_ID,
      name: 'Root',
      x: 0,
      y: 0,
      radius: ROOT_RADIUS,
      parentId: null,
      parentPointIndex: null,
      numPoints: 8,
      activePoints: [true, false, false, false, true, false, false, false],
      voice: 'kick',
      note: 'C2',
      durationBeats: 4,
      decay: 0.34,
      cutoff: 1200,
      volume: 0.85,
      color: LOOP_PALETTE[0],
    },
  ];
}

export function createStarterLoops(): LoopNode[] {
  const root: LoopNode = {
    id: ROOT_LOOP_ID,
    name: 'Root',
    x: 0,
    y: 0,
    radius: ROOT_RADIUS,
    parentId: null,
    parentPointIndex: null,
    numPoints: 8,
    activePoints: [true, false, false, false, true, false, false, false],
    voice: 'kick',
    note: 'C2',
    durationBeats: 4,
    decay: 0.34,
    cutoff: 1100,
    volume: 0.85,
    color: LOOP_PALETTE[0],
  };

  const hatPos = getSuggestedChildPosition(root, 2, 0);
  const hatLoop: LoopNode = {
    id: 'loop-hat-1',
    name: 'Hat pulse',
    x: hatPos.x,
    y: hatPos.y,
    radius: root.radius * CHILD_SCALE_RATIO,
    parentId: root.id,
    parentPointIndex: 2,
    numPoints: 4,
    activePoints: [true, false, true, true],
    voice: 'hat',
    note: 'A4',
    durationBeats: 1,
    decay: 0.08,
    cutoff: 9000,
    volume: 0.56,
    color: '#7ee6b4',
  };

  const pluckPos = getSuggestedChildPosition(root, 6, 0);
  const pluckLoop: LoopNode = {
    id: 'loop-pluck-2',
    name: 'Pluck echo',
    x: pluckPos.x,
    y: pluckPos.y,
    radius: root.radius * CHILD_SCALE_RATIO,
    parentId: root.id,
    parentPointIndex: 6,
    numPoints: 4,
    activePoints: [true, false, true, false],
    voice: 'pluck',
    note: 'E4',
    durationBeats: 1.5,
    decay: 0.28,
    cutoff: 2900,
    volume: 0.7,
    color: '#f0c96d',
  };

  // One nested grandchild loop to visually invite zooming in and branching deeper
  const bellPos = getSuggestedChildPosition(hatLoop, 1, 0);
  const bellLoop: LoopNode = {
    id: 'loop-bell-3',
    name: 'Bell spark',
    x: bellPos.x,
    y: bellPos.y,
    radius: hatLoop.radius * CHILD_SCALE_RATIO,
    parentId: hatLoop.id,
    parentPointIndex: 1,
    numPoints: 4,
    activePoints: [true, false, true, false],
    voice: 'bell',
    note: 'A5',
    durationBeats: 0.5,
    decay: 0.45,
    cutoff: 6400,
    volume: 0.52,
    color: '#c9b3f5',
  };

  return [root, hatLoop, pluckLoop, bellLoop];
}

export function createPolyGarden(): LoopNode[] {
  const root: LoopNode = {
    id: ROOT_LOOP_ID,
    name: 'Root',
    x: 0,
    y: 0,
    radius: ROOT_RADIUS,
    parentId: null,
    parentPointIndex: null,
    numPoints: 8,
    activePoints: [true, false, false, true, true, false, false, false],
    voice: 'kick',
    note: 'C2',
    durationBeats: 4,
    decay: 0.36,
    cutoff: 1050,
    volume: 0.85,
    color: LOOP_PALETTE[0],
  };

  const specs: { pt: number; id: string; name: string; voice: VoiceType; note: string; color: string; beats: number; steps: boolean[] }[] = [
    { pt: 1, id: 'garden-hat', name: 'Shaker', voice: 'hat', note: 'G5', color: '#7ee6b4', beats: 1, steps: [true, true, false, true] },
    { pt: 3, id: 'garden-chord', name: 'Soft chord', voice: 'chord', note: 'A3', color: '#c9b3f5', beats: 2, steps: [true, false, false, false] },
    { pt: 5, id: 'garden-snare', name: 'Snap', voice: 'snare', note: 'D3', color: '#f29674', beats: 1, steps: [true, false, true, false] },
    { pt: 7, id: 'garden-sub', name: 'Sub tail', voice: 'sub', note: 'G2', color: '#63d2d6', beats: 1, steps: [true, false, false, false] },
  ];

  const children: LoopNode[] = specs.map((s) => {
    const pos = getSuggestedChildPosition(root, s.pt, 0);
    const info = getVoiceDefaults(s.voice);
    return {
      id: s.id,
      name: s.name,
      x: pos.x,
      y: pos.y,
      radius: root.radius * CHILD_SCALE_RATIO,
      parentId: root.id,
      parentPointIndex: s.pt,
      numPoints: s.steps.length,
      activePoints: s.steps,
      voice: s.voice,
      note: s.note,
      durationBeats: s.beats,
      decay: info.defaultDecay,
      cutoff: info.defaultCutoff,
      volume: 0.65,
      color: s.color,
    };
  });

  const chordNode = children[1];
  const nestedPos = getSuggestedChildPosition(chordNode, 2, 0);
  const nestedBell: LoopNode = {
    id: 'garden-bell',
    name: 'Harmonic',
    x: nestedPos.x,
    y: nestedPos.y,
    radius: chordNode.radius * CHILD_SCALE_RATIO,
    parentId: chordNode.id,
    parentPointIndex: 2,
    numPoints: 4,
    activePoints: [true, false, true, false],
    voice: 'bell',
    note: 'E5',
    durationBeats: 0.5,
    decay: 0.55,
    cutoff: 6500,
    volume: 0.5,
    color: '#f0c96d',
  };

  return [root, ...children, nestedBell];
}

export function createPresetLoops(preset: PresetId): LoopNode[] {
  switch (preset) {
    case 'poly-garden':
      return createPolyGarden();
    case 'blank':
      return createBlankRoot();
    case 'starter':
    default:
      return createStarterLoops();
  }
}

export function cameraToFocusLoop(loop: LoopNode, viewportWidth: number, viewportHeight: number): CameraState {
  const targetScreenRadius = Math.max(85, Math.min(viewportWidth, viewportHeight) * 0.21);
  const zoom = clampZoom(targetScreenRadius / Math.max(1e-9, loop.radius));
  return {
    x: loop.x,
    y: loop.y,
    zoom,
  };
}
