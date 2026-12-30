export type VoiceType =
  | 'kick'
  | 'snare'
  | 'hat'
  | 'sub'
  | 'pluck'
  | 'bell'
  | 'chord'
  | 'lead';

/**
 * - 'continuous': non-waiting loop (fires triggers on circumference and keeps advancing)
 * - 'waiting': waiting loop (pauses at any point that has attached child loops until all of them finish, recursively)
 */
export type LoopMode = 'continuous' | 'waiting';

export type LoopRole = 'show' | 'song' | 'section' | 'part';

export interface LoopNode {
  id: string;
  name: string;
  x: number;
  y: number;
  radius: number;
  parentId: string | null;
  parentPointIndex: number | null;
  numPoints: number;
  activePoints: boolean[];
  voice: VoiceType;
  note: string;
  /** Arbitrary loop duration in beats (e.g. 0.25, 1, 3.5, 16, 64). 1 bar = 4 beats. */
  durationBeats: number;
  /** Waiting vs non-waiting loop mode. Defaults to 'continuous'. */
  mode: LoopMode;
  /** Optional semantic tag for organizing shows/songs/sections/parts. */
  role?: LoopRole;
  /** Marks the primary origin loop on a canvas so multi-select group moves keep it anchored. */
  isOrigin?: boolean;
  /** Whether this loop emits audio when its own active points are crossed (can be muted for pure container Show/Song loops). */
  muteSound?: boolean;
  decay: number;
  cutoff: number;
  volume: number;
  color: string;
}

export interface StudioCanvas {
  id: string;
  name: string;
  description: string;
  bpm: number;
  masterVolume: number;
  updatedAt: number;
  loops: LoopNode[];
}

export interface CameraState {
  x: number;
  y: number;
  zoom: number;
}

export interface SignalPulse {
  id: number;
  fromLoopId: string;
  fromPointIndex: number;
  toLoopId: string;
  progress: number;
  durationSec: number;
  color: string;
}

export interface LoopRuntimeState {
  /** Current normalized phase in [0, 1) */
  phase: number;
  /** Whether a root loop is actively playing its own transport */
  isRootPlaying: boolean;
  /** Whether a child loop is currently sweeping due to a parent trigger */
  isTriggeredRunning: boolean;
  /** Whether a waiting loop is currently paused waiting for child loop(s) to finish */
  isWaiting: boolean;
  /** Index of the circumference point where this loop is currently waiting */
  waitingPointIndex: number | null;
  /** Child loop IDs that must all finish before this waiting loop resumes */
  waitingForChildIds: string[];
  /** Whether this child loop is being locally auditioned (independent of global transport) */
  isAuditioning: boolean;
  /** Current normalized audition phase in [0, 1) */
  auditionPhase: number;
  /** Visual glow intensity [0, 1] for the whole ring when triggered */
  ringPulse: number;
  /** Visual glow intensity [0, 1] per circumference point */
  pointPulses: number[];
}

export interface PointHandleHit {
  loopId: string;
  pointIndex: number;
  worldX: number;
  worldY: number;
  screenX: number;
  screenY: number;
}

export interface DragSpawnState {
  parentId: string;
  pointIndex: number;
  startScreenX: number;
  startScreenY: number;
  currentScreenX: number;
  currentScreenY: number;
  movedEnough: boolean;
}

export type PresetId = 'starter' | 'poly-garden' | 'blank';
