/**
 * Node category:
 * - 'loop': rhythmic/media loop nodes with circumference trigger points
 * - 'non-loop': hardware I/O, FX DSP, and Master Out nodes connected strictly by proximity beams
 */
export type NodeCategory = 'loop' | 'non-loop';

export type LoopOnlyKind = 'empty' | 'trigger' | 'audio' | 'midi' | 'curve';
export type NonLoopKind = 'masterOut' | 'audioInput' | 'midiInput' | 'fx' | 'signalToTrigger' | 'button';

/**
 * Node content kind:
 * Loop nodes:
 * - 'empty': blank container loop
 * - 'trigger': rhythmic trigger loop (emits triggers on circumference divisions)
 * - 'audio': audio sample/retrospective recording loop
 * - 'midi': MIDI event sequence/retrospective recording loop
 * - 'curve': normalized 0..1 XY curve loop
 * Non-loop nodes:
 * - 'masterOut': hardware audio output sink with configurable channel layout (mono/stereo/quad/5.1/7.1/custom)
 * - 'audioInput': hardware audio input source beaming live audio to nearby compatible nodes
 * - 'midiInput': hardware MIDI input source beaming live MIDI to nearby compatible nodes
 * - 'fx': audio or MIDI effect processor mixing all beamed-in signals together
 */
export type LoopKind = LoopOnlyKind | NonLoopKind;

/** Data signal types carried by proximity beams (distinct from circumference triggers). */
export type DataSignalType = 'audio' | 'midi' | 'curve';

export type FxType = 'reverb' | 'delay' | 'filter' | 'distortion' | 'midiEcho' | 'midiTranspose';

export type SpeakerConfig = 'mono' | 'stereo' | 'quad' | '5.1' | '7.1' | 'custom';


/** Channel layout for spatial I/O zones on audio-capable nodes. */
export type NodeIoChannels = 'mono' | 'stereo';

/** Selected channel(s) on a node edge ('ch1' = upper/left, 'ch2' = lower/right, 'both' = centre-axis mono->L+R). */
export type StereoChannelSelection = 'ch1' | 'ch2' | 'both';

export interface StereoRoutingInfo {
  sourceChannels: NodeIoChannels;
  targetChannels: NodeIoChannels;
  sourceSelection: StereoChannelSelection;
  targetSelection: StereoChannelSelection;
  snappedToCentre: boolean;
  /** 2x2 gain matrix: [L->L, L->R, R->L, R->R] */
  matrix: [number, number, number, number];
}

export type TriggerCrossingMode = 'rising' | 'falling' | 'both';

export type SignalEqBand = 'full' | 'low' | 'mid' | 'high' | 'bandpass';

export type MidiNoteFilterMode = 'all' | 'note' | 'range';

export interface SignalToTriggerData {
  /** Audio detection threshold in dBFS (typically -60..0) */
  thresholdDb: number;
  /** Trigger on rising crossing, falling crossing, or both */
  crossingMode: TriggerCrossingMode;
  /** Frequency-selective sidechain EQ band */
  eqBand: SignalEqBand;
  /** Center/cutoff frequency in Hz for EQ band */
  eqFrequencyHz: number;
  /** Q factor for mid/bandpass EQ */
  eqQ: number;
  /** Hysteresis margin in dB to prevent trigger chatter */
  hysteresisDb: number;
  /** Minimum ms between consecutive audio triggers */
  debounceMs: number;
  /** MIDI note filter mode ('all' triggers on every note-on by default) */
  midiNoteMode: MidiNoteFilterMode;
  /** Single MIDI note (0..127) when midiNoteMode === 'note' */
  midiNote: number;
  /** Inclusive MIDI note range when midiNoteMode === 'range' */
  midiNoteMin: number;
  midiNoteMax: number;
  /** Inclusive MIDI velocity filter (1..127) */
  midiVelocityMin: number;
  midiVelocityMax: number;
}

export interface ButtonNodeData {
  /** Linked MIDI input device ID, or null/'any' for any MIDI input device */
  midiDeviceId: string | null;
  /** Optional display name of the linked MIDI device */
  midiDeviceName?: string | null;
  /** Linked MIDI note number (0..127, e.g. 60 = C4) */
  midiNote: number;
  /** Optional MIDI channel filter (0 = Any/Omni, 1..16 = specific channel) */
  midiChannel: number;
}

/** Explicit universal trigger wire independent of structural parentId/parentPointIndex. */
export interface TriggerConnection {
  id: string;
  fromLoopId: string;
  /** Circumference division index for loop sources, or null for Signal-to-Trigger nodes */
  fromPointIndex: number | null;
  toLoopId: string;
}

export interface MasterOutData {
  channelCount: number;
  config: SpeakerConfig;
  hardwareOutputId?: string | null;
}

export interface HardwareInputData {
  busId?: string | null;
  deviceId?: string | null;
  label?: string;
  channels?: 'mono' | 'stereo';
  /** Whether a hardware input node is armed to beam live signal when in proximity */
  liveEnabled?: boolean;
}

export interface FxNodeData {
  signalType: 'audio' | 'midi';
  fxType: FxType;
  /** Dry/wet mix 0..1 */
  mix: number;
  /** Primary FX parameter 0..1 (decay / time / cutoff / drive / echo delay / transpose norm) */
  param1: number;
  /** Secondary FX parameter 0..1 (damping / feedback / resonance / tone / echo decay / spread) */
  param2: number;
}

export interface ProximityBeam {
  id: string;
  fromId: string;
  toId: string;
  dataType: DataSignalType;
  /** Edge-to-edge world distance between nodes */
  distance: number;
  /** Maximum edge-to-edge distance at which a beam connects */
  maxRange: number;
  /** Normalized proximity intensity in [0, 1] (1 = touching, 0 = at cutoff) */
  proximity: number;
  /** Combined output intensity: source node gain * proximity */
  effectiveGain: number;
  /** Stereo/mono spatial channel routing metadata */
  stereoRouting?: StereoRoutingInfo;
}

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

export interface CurvePoint {
  id: string;
  x: number; // normalized [0, 1]
  y: number; // normalized [0, 1]
}

export interface CurveLoopData {
  /** Ordered control points with both axes normalized to [0, 1]. */
  points: CurvePoint[];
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

export interface DataConnection {
  id: string;
  fromLoopId: string;
  toLoopId: string;
  dataType: DataSignalType;
}

export type TimeSignature = '3/4' | '4/4' | '5/4' | '6/8' | '7/8';

export type LaunchQuantization = 'off' | 'beat' | 'bar' | '2bars';

export type CrossfadeGroup = 'none' | 'A' | 'B';

export type FollowActionType = 'none' | 'stop' | 'playNext' | 'randomScene';

export interface FollowActionConfig {
  action: FollowActionType;
  bars: number;
}

export interface MetronomeConfig {
  enabled: boolean;
  volume: number; // 0..1
  accent: boolean;
  countInBars: 0 | 1 | 2 | 4;
}

export interface SceneNodeState {
  id: string;
  muteSound: boolean;
  solo: boolean;
  volume: number;
  radius: number;
  x: number;
  y: number;
  fx?: FxNodeData;
  crossfadeGroup: CrossfadeGroup;
}

export interface SceneSnapshot {
  id: string;
  name: string;
  createdAt: number;
  crossfader: number; // 0 = A, 0.5 = center, 1 = B
  nodes: SceneNodeState[];
  color?: string;
  states?: Record<string, { muteSound?: boolean; muted?: boolean; solo?: boolean; volume?: number; activePoints?: boolean[] }>;
}

export type PerformanceScene = SceneSnapshot;

export type MidiMappingTarget =
  | { type: 'transportPlayStop' }
  | { type: 'transportStop' }
  | { type: 'tempo' }
  | { type: 'crossfader' }
  | { type: 'metronomeToggle' }
  | { type: 'nodeMute'; nodeId: string }
  | { type: 'nodeSolo'; nodeId: string }
  | { type: 'nodeLaunch'; nodeId: string }
  | { type: 'nodeGain'; nodeId: string }
  | { type: 'sceneLaunch'; sceneId: string };

export interface MidiMapping {
  id: string;
  label: string;
  deviceId: string | 'any';
  channel: number; // 1..16 or 0 for any
  messageType: 'cc' | 'note';
  number: number; // 0..127
  target: MidiMappingTarget;
}

export interface LoopNode {
  id: string;
  name: string;
  x: number;
  y: number;
  radius: number;
  /** Reference radius corresponding to default scale; resizing relative to this sets output gain (volume). */
  refRadius?: number;
  parentId: string | null;
  parentPointIndex: number | null;
  kind: LoopKind;
  mode: LoopMode;
  /** When true (default), receiving a trigger while running restarts/rejiggers from phase 0. When false, ignores the trigger while running. */
  retriggerOnTrigger: boolean;
  numPoints: number;
  activePoints: boolean[];
  /** Whether duration is stored in musical units (beats/bars) or real time (h:m:s). Also serves as the retrospective recording buffer length. */
  durationMode: DurationMode;
  /** Loop duration in beats (1 bar = 4 beats). Used when durationMode === 'musical'. */
  durationBeats: number;
  /** Loop duration in real seconds (hours/minutes/seconds). Used when durationMode === 'time'. */
  durationSeconds: number;
  /** Whether this loop emits audio/MIDI when triggered. */
  muteSound: boolean;
  /** Whether this node is soloed (masterOut and fx are solo-safe). */
  solo?: boolean;
  /** Whether an audio/MIDI loop node is armed for quantized punch-in recording. */
  recordArm?: boolean;
  /** Whether live input monitoring is enabled while armed. */
  inputMonitor?: boolean;
  /** DJ crossfader A/B assignment. */
  crossfadeGroup?: CrossfadeGroup;
  /** Optional automatic follow action triggered after N bars of playback. */
  followAction?: FollowActionConfig;
  /** Output gain 0..1 (linked directly to node visual size via resizing) */
  volume: number;
  /** Computed category color */
  color: string;
  /** Optional hardware Audio input/output bus IDs */
  audioInputBusId?: string | null;
  audioOutputBusId?: string | null;
  /** Optional hardware MIDI input/output device IDs */
  midiInputDeviceId?: string | null;
  midiOutputDeviceId?: string | null;
  /** Unique properties for audio loops */
  audio?: AudioLoopData;
  /** Unique properties for MIDI loops */
  midi?: MidiLoopData;
  /** Unique properties for curve loops (normalized 0..1 X and Y axes) */
  curve?: CurveLoopData;
  /** Unique properties for Master Out non-loop nodes */
  masterOut?: MasterOutData;
  /** Unique properties for Hardware Input non-loop nodes (audioInput / midiInput) */
  hardwareInput?: HardwareInputData;
  /** Unique properties for FX non-loop nodes */
  fx?: FxNodeData;
  /** Spatial I/O channel layout ('mono' = 2 zones, 'stereo' = 4 quadrants) */
  ioChannels?: NodeIoChannels;
  /** Unique properties for Signal-to-Trigger non-loop nodes */
  signalToTrigger?: SignalToTriggerData;
  /** Unique properties for MIDI-linked Trigger Button non-loop nodes */
  button?: ButtonNodeData;
  /** Whether a non-loop node is enabled (defaults to true; toggled by incoming triggers on its central handle) */
  enabled?: boolean;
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
  /** Legacy wire connections (superseded by spatial proximity beams) */
  dataConnections: DataConnection[];
  /** Universal trigger connections persisted independently of parentId/parentPointIndex */
  triggerConnections?: TriggerConnection[];
  /** Optional DAW performance settings (backward-compatible with older YAML) */
  timeSignature?: TimeSignature;
  swing?: number; // 0..0.75
  launchQuantization?: LaunchQuantization;
  crossfader?: number; // 0 = A, 0.5 = center, 1 = B
  metronome?: MetronomeConfig;
  scenes?: SceneSnapshot[];
  midiMappings?: MidiMapping[];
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
      curves: string[];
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
  /** Whether this data node is currently receiving live incoming proximity beam signal */
  isReceivingInput: boolean;
  /** Whether this data node is currently emitting signal on outgoing proximity beams */
  isOutputActive: boolean;
  /** Whether incoming signal is currently passing straight through (clearing old buffer for loops) */
  isPassingThrough: boolean;
  /** Current normalized [0, 1] curve output value (playback or passthrough) */
  currentCurveValue: number | null;
  /** Visual pulse intensity [0, 1] for incoming signal */
  incomingPulse: number;
  /** Visual pulse intensity [0, 1] for outgoing signal */
  outgoingPulse: number;
  /** Live audio level [0, 1] for metering on FX / Master Out / Audio Input nodes */
  meterLevel?: number;
  /** Live sidechain detector level in dBFS for Signal-to-Trigger nodes */
  detectorDb?: number;
}

export interface PointHandleHit {
  loopId: string;
  pointIndex: number;
  worldX: number;
  worldY: number;
  screenX: number;
  screenY: number;
}

export interface DataHandleHit {
  loopId: string;
  port: 'in' | 'out';
  dataType: DataSignalType;
  worldX: number;
  worldY: number;
  screenX: number;
  screenY: number;
}

export interface DragSpawnState {
  parentId: string;
  /** Circumference division index for loop trigger points, or null for Signal-to-Trigger handle */
  pointIndex: number | null;
  startScreenX: number;
  startScreenY: number;
  currentScreenX: number;
  currentScreenY: number;
  movedEnough: boolean;
  /** Existing loop currently hovered as a direct trigger-wire target */
  hoverTargetLoopId?: string | null;
}

export interface DataCableDragState {
  fromLoopId: string;
  dataType: DataSignalType;
  startScreenX: number;
  startScreenY: number;
  currentScreenX: number;
  currentScreenY: number;
}
