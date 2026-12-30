/**
 * Node content kind:
 * - 'loop': rhythmic/container trigger loop (can be waiting or non-waiting)
 * - 'audio': audio sample/recording loop with trim, reverse, stretch, fade, pitch
 * - 'midi': MIDI event sequence loop with piano roll notes, transpose, stretch, .mid import/export
 */
export type LoopKind = 'loop' | 'audio' | 'midi';

/**
 * - 'continuous': non-waiting loop (fires triggers on circumference and keeps advancing)
 * - 'waiting': waiting loop (pauses at any point that has attached child loops until all of them finish, recursively)
 */
export type LoopMode = 'continuous' | 'waiting';

/**
 * How the loop's duration is authored:
 * - 'musical': beats / bars (scales with BPM)
 * - 'time': real wall-clock hours / minutes / seconds (independent of BPM)
 */
export type DurationMode = 'musical' | 'time';

export type DurationUnit = 'beats' | 'bars' | 'time';

export type MidiWaveType = 'sine' | 'triangle' | 'sawtooth' | 'square';

export type TransportStatus = 'stopped' | 'playing' | 'paused';

export interface MidiNoteEvent {
  id: string;
  pitch: number;        // 0..127 MIDI note number (60 = C4)
  startBeat: number;    // offset from start of MIDI loop in beats
  durationBeats: number;
  velocity: number;     // 0..1
}

export interface AudioLoopData {
  /** Workspace-relative path inside the canvas folder, e.g. 'assets/audio/sample.wav' */
  assetPath: string | null;
  /** Display filename for the user */
  fileName: string | null;
  /** Full unedited duration in seconds */
  originalDurationSec: number;
  /** Non-destructive selection start [0, 1) */
  trimStart: number;
  /** Non-destructive selection end (trimStart, 1] */
  trimEnd: number;
  /** Play selection backwards */
  reverse: boolean;
  /** Elongation/time-stretch ratio (1 = original speed, 2 = twice as long/slower, 0.5 = half length/faster) */
  stretchRatio: number;
  /** Pitch offset in semitones (-24..24) */
  pitchSemitones: number;
  /** Fade in duration in seconds */
  fadeInSec: number;
  /** Fade out duration in seconds */
  fadeOutSec: number;
  /** Simplified peak envelope [0..1] for fast waveform rendering in canvas & details panel */
  waveformPeaks?: number[];
}

export interface MidiLoopData {
  /** Workspace-relative path inside the canvas folder, e.g. 'assets/midi/pattern.mid' */
  assetPath: string | null;
  /** Display filename for the user */
  fileName: string | null;
  /** Neutral oscillator timbre for built-in playback */
  wave: MidiWaveType;
  /** Semitone transpose (-24..24) */
  transpose: number;
  /** Elongation multiplier for note timing (1 = normal) */
  stretchRatio: number;
  /** Internal sequence length in beats (reference for note positions) */
  lengthBeats: number;
  /** Ordered MIDI notes */
  notes: MidiNoteEvent[];
}

export interface LoopNode {
  id: string;
  name: string;
  x: number;
  y: number;
  radius: number;
  parentId: string | null;
  parentPointIndex: number | null;
  kind: LoopKind;
  mode: LoopMode;
  numPoints: number;
  activePoints: boolean[];
  /** Whether duration is stored in musical units (beats/bars) or real time (h:m:s). */
  durationMode: DurationMode;
  /** Loop duration in beats (1 bar = 4 beats). Used when durationMode === 'musical'. */
  durationBeats: number;
  /** Loop duration in real seconds (hours/minutes/seconds). Used when durationMode === 'time'. */
  durationSeconds: number;
  /** Whether this loop emits audio/MIDI when triggered. */
  muteSound: boolean;
  /** Output gain 0..1 */
  volume: number;
  /** Computed category color */
  color: string;
  /** Unique properties for audio loops */
  audio?: AudioLoopData;
  /** Unique properties for MIDI loops */
  midi?: MidiLoopData;
}

export interface StudioCanvas {
  id: string;
  /** Folder slug inside the workspace directory */
  folderName: string;
  name: string;
  bpm: number;
  masterVolume: number;
  updatedAt: number;
  loops: LoopNode[];
}

export interface WorkspaceSummary {
  workspaceRoot: string;
  workspaceName: string;
  canvasFolders: {
    folderName: string;
    id: string;
    name: string;
    bpm: number;
    loopCount: number;
    updatedAt: number;
    assets: {
      audio: string[];
      midi: string[];
      recordings: string[];
    };
  }[];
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
  /** Active MIDI note pitches currently sounding (for canvas & piano-roll highlight) */
  activeMidiNotes: number[];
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
