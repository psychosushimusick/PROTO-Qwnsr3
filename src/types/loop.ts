export type VoiceType =
  | 'kick'
  | 'snare'
  | 'hat'
  | 'sub'
  | 'pluck'
  | 'bell'
  | 'chord'
  | 'lead';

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
  durationBeats: number;
  decay: number;
  cutoff: number;
  volume: number;
  color: string;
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
  /** Whether the loop is currently sweeping due to a parent trigger (for child loops) */
  isTriggeredRunning: boolean;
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
