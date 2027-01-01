import { canConnectSignalNodes } from './proximityMath';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import type {
  AudioLoopData,
  CrossfadeGroup,
  CurvePoint,
  DataConnection,
  DataSignalType,
  DurationMode,
  FollowActionConfig,
  LaunchQuantization,
  LoopKind,
  LoopMode,
  LoopNode,
  MetronomeConfig,
  MidiLoopData,
  MidiMapping,
  MidiNoteEvent,
  MidiWaveType,
  SceneSnapshot,
  NodeIoChannels,
  SignalToTriggerData,
  StudioCanvas,
  TimeSignature,
  TriggerConnection,
} from '../types/loop';
import {
  clampDivisions,
  clampDurationBeats,
  createDefaultCurveData,
  getNodeVisualColor,
  normalizeCurvePoints,
  normalizeLoopKind,
} from './loopMath';
import {
  DEFAULT_METRONOME,
  MAX_BPM,
  MIN_BPM,
  clampBpm,
  clampCrossfader,
  clampSwing,
  normalizeCrossfadeGroup,
  normalizeLaunchQuantization,
  normalizeTimeSignature,
} from './dawMath';
import { getNodeRadiusBounds, radiusToGain } from './proximityMath';

export interface YamlLoopNode {
  id: string;
  name: string;
  kind: LoopKind;
  mode: LoopMode;
  retriggerOnTrigger?: boolean;
  parentPointIndex?: number;
  position: { x: number; y: number };
  radius: number;
  refRadius?: number;
  duration: {
    mode: DurationMode;
    beats: number;
    seconds: number;
  };
  divisions: number;
  activePoints: boolean[];
  muteSound: boolean;
  solo?: boolean;
  recordArm?: boolean;
  inputMonitor?: boolean;
  crossfadeGroup?: CrossfadeGroup;
  followAction?: FollowActionConfig;
  volume: number;
  audioInputBusId?: string | null;
  audioOutputBusId?: string | null;
  midiInputDeviceId?: string | null;
  midiOutputDeviceId?: string | null;
  audio?: {
    assetPath: string | null;
    fileName: string | null;
    originalDurationSec: number;
    trimStart: number;
    trimEnd: number;
    reverse: boolean;
    stretchRatio: number;
    pitchSemitones: number;
    fadeInSec: number;
    fadeOutSec: number;
    waveformPeaks?: number[];
  };
  midi?: {
    assetPath: string | null;
    fileName: string | null;
    wave: MidiWaveType;
    transpose: number;
    stretchRatio: number;
    lengthBeats: number;
    notes: MidiNoteEvent[];
  };
  curve?: {
    points: CurvePoint[];
  };
  masterOut?: {
    channelCount: number;
    config: 'mono' | 'stereo' | 'quad' | '5.1' | '7.1' | 'custom';
    hardwareOutputId?: string | null;
  };
  hardwareInput?: {
    busId?: string | null;
    deviceId?: string | null;
    label?: string;
    channels?: 'mono' | 'stereo';
    liveEnabled?: boolean;
  };
  fx?: {
    signalType: 'audio' | 'midi';
    fxType: 'reverb' | 'delay' | 'filter' | 'distortion' | 'midiEcho' | 'midiTranspose';
    mix: number;
    param1: number;
    param2: number;
  };
  ioChannels?: 'mono' | 'stereo';
  signalToTrigger?: import('../types/loop').SignalToTriggerData;
  button?: import('../types/loop').ButtonNodeData;
  enabled?: boolean;
  children?: YamlLoopNode[];
}

export interface YamlCanvasFile {
  schema: 'qwnsr/1';
  id: string;
  name: string;
  bpm: number;
  masterVolume: number;
  updatedAt: number;
  timeSignature?: TimeSignature;
  swing?: number;
  launchQuantization?: LaunchQuantization;
  crossfader?: number;
  metronome?: MetronomeConfig;
  scenes?: SceneSnapshot[];
  midiMappings?: MidiMapping[];
  loops: YamlLoopNode[];
  dataConnections?: DataConnection[];
  triggerConnections?: TriggerConnection[];
}

function buildTreeNode(loop: LoopNode, childrenMap: Map<string, LoopNode[]>): YamlLoopNode {
  const node: YamlLoopNode = {
    id: loop.id,
    name: loop.name,
    kind: loop.kind,
    mode: loop.mode,
    retriggerOnTrigger: loop.retriggerOnTrigger !== false,
    ...(loop.parentId !== null && loop.parentPointIndex !== null
      ? { parentPointIndex: loop.parentPointIndex }
      : {}),
    position: {
      x: Number(loop.x.toFixed(2)),
      y: Number(loop.y.toFixed(2)),
    },
    radius: Number(loop.radius.toFixed(2)),
    ...(typeof loop.refRadius === 'number' && loop.refRadius > 0
      ? { refRadius: Number(loop.refRadius.toFixed(2)) }
      : {}),
    duration: {
      mode: loop.durationMode,
      beats: Number(loop.durationBeats.toFixed(4)),
      seconds: Number(loop.durationSeconds.toFixed(4)),
    },
    divisions: loop.numPoints,
    activePoints: loop.activePoints.map(Boolean),
    muteSound: loop.muteSound,
    ...(loop.solo ? { solo: true } : {}),
    ...(loop.recordArm ? { recordArm: true } : {}),
    ...(loop.inputMonitor ? { inputMonitor: true } : {}),
    ...(loop.crossfadeGroup && loop.crossfadeGroup !== 'none' ? { crossfadeGroup: loop.crossfadeGroup } : {}),
    ...(loop.followAction && loop.followAction.action !== 'none'
      ? { followAction: { action: loop.followAction.action, bars: Math.max(1, Math.round(loop.followAction.bars || 4)) } }
      : {}),
    volume: Number(loop.volume.toFixed(3)),
    ...(loop.audioInputBusId ? { audioInputBusId: loop.audioInputBusId } : {}),
    ...(loop.audioOutputBusId ? { audioOutputBusId: loop.audioOutputBusId } : {}),
    ...(loop.midiInputDeviceId ? { midiInputDeviceId: loop.midiInputDeviceId } : {}),
    ...(loop.midiOutputDeviceId ? { midiOutputDeviceId: loop.midiOutputDeviceId } : {}),
  };

  if (loop.kind === 'audio' && loop.audio) {
    node.audio = {
      assetPath: loop.audio.assetPath,
      fileName: loop.audio.fileName,
      originalDurationSec: Number(loop.audio.originalDurationSec.toFixed(4)),
      trimStart: Number(loop.audio.trimStart.toFixed(4)),
      trimEnd: Number(loop.audio.trimEnd.toFixed(4)),
      reverse: Boolean(loop.audio.reverse),
      stretchRatio: Number(loop.audio.stretchRatio.toFixed(4)),
      pitchSemitones: loop.audio.pitchSemitones,
      fadeInSec: Number(loop.audio.fadeInSec.toFixed(4)),
      fadeOutSec: Number(loop.audio.fadeOutSec.toFixed(4)),
      ...(loop.audio.waveformPeaks ? { waveformPeaks: loop.audio.waveformPeaks } : {}),
    };
  }

  if (loop.kind === 'midi' && loop.midi) {
    node.midi = {
      assetPath: loop.midi.assetPath,
      fileName: loop.midi.fileName,
      wave: loop.midi.wave,
      transpose: loop.midi.transpose,
      stretchRatio: Number(loop.midi.stretchRatio.toFixed(4)),
      lengthBeats: Number(loop.midi.lengthBeats.toFixed(4)),
      notes: loop.midi.notes.map((n) => ({
        id: n.id,
        pitch: n.pitch,
        startBeat: Number(n.startBeat.toFixed(4)),
        durationBeats: Number(n.durationBeats.toFixed(4)),
        velocity: Number(n.velocity.toFixed(3)),
      })),
    };
  }

  if (loop.kind === 'curve' && loop.curve) {
    node.curve = {
      points: normalizeCurvePoints(loop.curve.points),
    };
  }

  if (loop.kind === 'masterOut' && loop.masterOut) {
    node.masterOut = {
      channelCount: Math.max(1, Math.min(32, Math.round(loop.masterOut.channelCount || 2))),
      config: loop.masterOut.config,
      ...(loop.masterOut.hardwareOutputId ? { hardwareOutputId: loop.masterOut.hardwareOutputId } : {}),
    };
  }

  if ((loop.kind === 'audioInput' || loop.kind === 'midiInput') && loop.hardwareInput) {
    node.hardwareInput = {
      ...(loop.hardwareInput.busId ? { busId: loop.hardwareInput.busId } : {}),
      ...(loop.hardwareInput.deviceId ? { deviceId: loop.hardwareInput.deviceId } : {}),
      ...(loop.hardwareInput.label ? { label: loop.hardwareInput.label } : {}),
      ...(loop.hardwareInput.channels ? { channels: loop.hardwareInput.channels } : {}),
      ...(typeof loop.hardwareInput.liveEnabled === 'boolean'
        ? { liveEnabled: loop.hardwareInput.liveEnabled }
        : {}),
    };
  }

  if (loop.kind === 'fx' && loop.fx) {
    node.fx = {
      signalType: loop.fx.signalType,
      fxType: loop.fx.fxType,
      mix: Number(loop.fx.mix.toFixed(3)),
      param1: Number(loop.fx.param1.toFixed(3)),
      param2: Number(loop.fx.param2.toFixed(3)),
    };
  }

  if (loop.ioChannels === 'mono' || loop.ioChannels === 'stereo') {
    node.ioChannels = loop.ioChannels;
  }

  if (loop.kind === 'signalToTrigger' && loop.signalToTrigger) {
    node.signalToTrigger = { ...loop.signalToTrigger };
  }

  if (loop.kind === 'button' && loop.button) {
    node.button = { ...loop.button };
  }

  if (loop.enabled === false) {
    node.enabled = false;
  }

  const children = childrenMap.get(loop.id) ?? [];
  if (children.length > 0) {
    node.children = children
      .slice()
      .sort((a, b) => (a.parentPointIndex ?? 0) - (b.parentPointIndex ?? 0))
      .map((child) => buildTreeNode(child, childrenMap));
  }

  return node;
}

/**
 * Converts a StudioCanvas (flat LoopNode[]) into a nested YAML document where
 * `children:` directly reflects the hierarchy of nodes on the canvas and
 * `dataConnections:` stores central I/O patch cables.
 */
export function canvasToYamlObject(canvas: StudioCanvas): YamlCanvasFile {
  const childrenMap = new Map<string, LoopNode[]>();
  const validIds = new Set(canvas.loops.map((l) => l.id));
  const roots: LoopNode[] = [];

  for (const loop of canvas.loops) {
    if (!loop.parentId || !validIds.has(loop.parentId)) {
      roots.push(loop);
    } else {
      const list = childrenMap.get(loop.parentId) ?? [];
      list.push(loop);
      childrenMap.set(loop.parentId, list);
    }
  }

  const nodeById = new Map<string, LoopNode>(canvas.loops.map((l) => [l.id, l]));
  const validConnections = (canvas.dataConnections ?? []).filter((conn) => {
    if (!validIds.has(conn.fromLoopId) || !validIds.has(conn.toLoopId) || conn.fromLoopId === conn.toLoopId) {
      return false;
    }
    const src = nodeById.get(conn.fromLoopId);
    const dst = nodeById.get(conn.toLoopId);
    return Boolean(src && dst && canConnectSignalNodes(src, dst).allowed);
  });

  const validTriggerConnections = (canvas.triggerConnections ?? []).filter((conn) => {
    if (!validIds.has(conn.fromLoopId) || !validIds.has(conn.toLoopId) || conn.fromLoopId === conn.toLoopId) {
      return false;
    }
    const src = nodeById.get(conn.fromLoopId);
    const dst = nodeById.get(conn.toLoopId);
    if (!src || !dst) return false;
    return true;
  });

  return {
    schema: 'qwnsr/1',
    id: canvas.id,
    name: canvas.name,
    bpm: clampBpm(canvas.bpm),
    masterVolume: Number(canvas.masterVolume.toFixed(3)),
    updatedAt: canvas.updatedAt,
    ...(canvas.timeSignature ? { timeSignature: normalizeTimeSignature(canvas.timeSignature) } : {}),
    ...(typeof canvas.swing === 'number' && canvas.swing > 0 ? { swing: clampSwing(canvas.swing) } : {}),
    ...(canvas.launchQuantization ? { launchQuantization: normalizeLaunchQuantization(canvas.launchQuantization) } : {}),
    ...(typeof canvas.crossfader === 'number' && Math.abs(canvas.crossfader - 0.5) > 0.001
      ? { crossfader: Math.round(clampCrossfader(canvas.crossfader) * 10000) / 10000 }
      : {}),
    ...(canvas.metronome
      ? {
          metronome: {
            enabled: Boolean(canvas.metronome.enabled),
            volume: Math.max(0, Math.min(1, Number((canvas.metronome.volume ?? 0.5).toFixed(3)))),
            accent: canvas.metronome.accent !== false,
            countInBars: ([0, 1, 2, 4].includes(canvas.metronome.countInBars) ? canvas.metronome.countInBars : 0) as 0 | 1 | 2 | 4,
          },
        }
      : {}),
    ...(Array.isArray(canvas.scenes) && canvas.scenes.length > 0 ? { scenes: canvas.scenes } : {}),
    ...(Array.isArray(canvas.midiMappings) && canvas.midiMappings.length > 0 ? { midiMappings: canvas.midiMappings } : {}),
    loops: roots.map((r) => buildTreeNode(r, childrenMap)),
    ...(validConnections.length > 0 ? { dataConnections: validConnections } : {}),
    ...(validTriggerConnections.length > 0 ? { triggerConnections: validTriggerConnections } : {}),
  };
}

export function serializeCanvasToYaml(canvas: StudioCanvas): string {
  const obj = canvasToYamlObject(canvas);
  return stringifyYaml(obj, {
    indent: 2,
    lineWidth: 110,
  });
}

function flattenYamlNode(
  node: Partial<YamlLoopNode>,
  parentId: string | null,
  out: LoopNode[],
  idxRef: { value: number },
) {
  const index = idxRef.value++;
  const mode: LoopMode = node.mode === 'waiting' ? 'waiting' : 'continuous';
  const kind: LoopKind = normalizeLoopKind(node.kind);
  const numPoints = clampDivisions(node.divisions ?? 8);
  const activePoints = Array.from({ length: numPoints }, (_, i) => Boolean(node.activePoints?.[i]));
  const durationMode: DurationMode =
    node.duration?.mode === 'time' ? 'time' : 'musical';
  const durationBeats = clampDurationBeats(node.duration?.beats ?? 4);
  const durationSeconds =
    typeof node.duration?.seconds === 'number' && Number.isFinite(node.duration.seconds) && node.duration.seconds > 0
      ? Number(node.duration.seconds.toFixed(4))
      : 2;

  const id = typeof node.id === 'string' && node.id.trim() ? node.id : `loop-${index}`;

  const radius = typeof node.radius === 'number' && node.radius > 0 ? node.radius : 120;
  const refRadius = typeof node.refRadius === 'number' && node.refRadius > 0 ? node.refRadius : radius;
  const bounds = getNodeRadiusBounds({ kind, radius, refRadius });
  const clampedRadius = Number(Math.max(bounds.min, Math.min(bounds.max, radius)).toFixed(2));
  const canonicalVolume = radiusToGain(clampedRadius, bounds);
  const fxSignal = kind === 'fx' && node.fx?.signalType === 'midi' ? 'midi' : 'audio';

  const rawFollow = node.followAction;
  const validFollowAction: FollowActionConfig | undefined =
    rawFollow &&
    (rawFollow.action === 'stop' || rawFollow.action === 'playNext' || rawFollow.action === 'randomScene')
      ? {
          action: rawFollow.action,
          bars: Math.max(1, Math.min(64, Math.round(Number(rawFollow.bars) || 4))),
        }
      : undefined;

  const loop: LoopNode = {
    id,
    name: typeof node.name === 'string' ? node.name : `Loop ${index + 1}`,
    x: typeof node.position?.x === 'number' ? node.position.x : 0,
    y: typeof node.position?.y === 'number' ? node.position.y : 0,
    radius: clampedRadius,
    refRadius,
    parentId,
    parentPointIndex: parentId !== null && typeof node.parentPointIndex === 'number' ? node.parentPointIndex : null,
    kind,
    mode,
    retriggerOnTrigger: typeof node.retriggerOnTrigger === 'boolean' ? node.retriggerOnTrigger : true,
    numPoints,
    activePoints,
    durationMode,
    durationBeats,
    durationSeconds,
    muteSound: Boolean(node.muteSound),
    solo: Boolean(node.solo),
    recordArm: Boolean(node.recordArm),
    inputMonitor: Boolean(node.inputMonitor),
    crossfadeGroup: normalizeCrossfadeGroup(node.crossfadeGroup),
    ...(validFollowAction ? { followAction: validFollowAction } : {}),
    volume: typeof node.volume === 'number' && Number.isFinite(node.volume)
      ? Math.max(0, Math.min(1, node.volume))
      : canonicalVolume,
    color: getNodeVisualColor(mode, kind, fxSignal),
    ...(typeof node.audioInputBusId === 'string' && node.audioInputBusId.trim()
      ? { audioInputBusId: node.audioInputBusId }
      : {}),
    ...(typeof node.audioOutputBusId === 'string' && node.audioOutputBusId.trim()
      ? { audioOutputBusId: node.audioOutputBusId }
      : {}),
    ...(typeof node.midiInputDeviceId === 'string' && node.midiInputDeviceId.trim()
      ? { midiInputDeviceId: node.midiInputDeviceId }
      : {}),
    ...(typeof node.midiOutputDeviceId === 'string' && node.midiOutputDeviceId.trim()
      ? { midiOutputDeviceId: node.midiOutputDeviceId }
      : {}),
  };

  if (kind === 'audio' && node.audio) {
    const audio: AudioLoopData = {
      assetPath: node.audio.assetPath ?? null,
      fileName: node.audio.fileName ?? null,
      originalDurationSec: Math.max(0, Number(node.audio.originalDurationSec) || 0),
      trimStart: Math.max(0, Math.min(0.99, Number(node.audio.trimStart) || 0)),
      trimEnd: Math.max(0.01, Math.min(1, Number(node.audio.trimEnd ?? 1) || 1)),
      reverse: Boolean(node.audio.reverse),
      stretchRatio: Math.max(0.25, Math.min(8, Number(node.audio.stretchRatio) || 1)),
      pitchSemitones: Math.max(-24, Math.min(24, Math.round(Number(node.audio.pitchSemitones) || 0))),
      fadeInSec: Math.max(0, Number(node.audio.fadeInSec) || 0),
      fadeOutSec: Math.max(0, Number(node.audio.fadeOutSec) || 0),
      ...(Array.isArray(node.audio.waveformPeaks)
        ? { waveformPeaks: node.audio.waveformPeaks.slice(0, 256).map((v) => Math.max(0, Math.min(1, Number(v) || 0))) }
        : {}),
    };
    loop.audio = audio;
  }

  if (kind === 'midi' && node.midi) {
    const wave: MidiWaveType =
      node.midi.wave === 'sine' || node.midi.wave === 'sawtooth' || node.midi.wave === 'square'
        ? node.midi.wave
        : 'triangle';
    const midi: MidiLoopData = {
      assetPath: node.midi.assetPath ?? null,
      fileName: node.midi.fileName ?? null,
      wave,
      transpose: Math.max(-24, Math.min(24, Math.round(Number(node.midi.transpose) || 0))),
      stretchRatio: Math.max(0.25, Math.min(8, Number(node.midi.stretchRatio) || 1)),
      lengthBeats: Math.max(0.25, Number(node.midi.lengthBeats) || 4),
      notes: Array.isArray(node.midi.notes)
        ? node.midi.notes.map((n, ni) => ({
            id: typeof n.id === 'string' ? n.id : `n-${ni}`,
            pitch: Math.max(0, Math.min(127, Math.round(Number(n.pitch) || 60))),
            startBeat: Math.max(0, Number(n.startBeat) || 0),
            durationBeats: Math.max(0.0625, Number(n.durationBeats) || 0.5),
            velocity: Math.max(0.05, Math.min(1, Number(n.velocity) || 0.8)),
          }))
        : [],
    };
    loop.midi = midi;
  }

  if (kind === 'curve') {
    loop.curve = {
      points: Array.isArray(node.curve?.points)
        ? normalizeCurvePoints(node.curve.points)
        : createDefaultCurveData().points,
    };
  }

  if (kind === 'masterOut') {
    const ch = Math.max(1, Math.min(32, Math.round(Number(node.masterOut?.channelCount) || 2)));
    const cfg = node.masterOut?.config;
    const validCfg =
      cfg === 'mono' || cfg === 'stereo' || cfg === 'quad' || cfg === '5.1' || cfg === '7.1' || cfg === 'custom'
        ? cfg
        : ch === 1 ? 'mono' : ch === 2 ? 'stereo' : ch === 4 ? 'quad' : ch === 6 ? '5.1' : ch === 8 ? '7.1' : 'custom';
    loop.masterOut = {
      channelCount: ch,
      config: validCfg,
      ...(node.masterOut?.hardwareOutputId ? { hardwareOutputId: node.masterOut.hardwareOutputId } : {}),
    };
  }

  if (kind === 'audioInput' || kind === 'midiInput') {
    loop.hardwareInput = {
      ...(node.hardwareInput?.busId ? { busId: node.hardwareInput.busId } : {}),
      ...(node.hardwareInput?.deviceId ? { deviceId: node.hardwareInput.deviceId } : {}),
      ...(node.hardwareInput?.label ? { label: node.hardwareInput.label } : {}),
      ...(node.hardwareInput?.channels === 'mono' || node.hardwareInput?.channels === 'stereo'
        ? { channels: node.hardwareInput.channels }
        : {}),
      liveEnabled: Boolean(node.hardwareInput?.liveEnabled),
    };
  }

  if (kind === 'fx') {
    const rawFx = node.fx?.fxType;
    const fxType =
      rawFx === 'reverb' ||
      rawFx === 'delay' ||
      rawFx === 'filter' ||
      rawFx === 'distortion' ||
      rawFx === 'midiEcho' ||
      rawFx === 'midiTranspose'
        ? rawFx
        : 'reverb';
    const signalType = fxType === 'midiEcho' || fxType === 'midiTranspose' ? 'midi' : 'audio';
    loop.fx = {
      signalType,
      fxType,
      mix: Math.max(0, Math.min(1, Number(node.fx?.mix ?? 0.55))),
      param1: Math.max(0, Math.min(1, Number(node.fx?.param1 ?? 0.55))),
      param2: Math.max(0, Math.min(1, Number(node.fx?.param2 ?? 0.4))),
    };
    loop.color = getNodeVisualColor(mode, kind, signalType);
  }

  if (node.ioChannels === 'mono' || node.ioChannels === 'stereo') {
    loop.ioChannels = node.ioChannels;
  }

  if (kind === 'signalToTrigger') {
    const rawS2t = node.signalToTrigger;
    loop.signalToTrigger = {
      thresholdDb: typeof rawS2t?.thresholdDb === 'number' ? rawS2t.thresholdDb : -18,
      crossingMode:
        rawS2t?.crossingMode === 'rising' || rawS2t?.crossingMode === 'falling' || rawS2t?.crossingMode === 'both'
          ? rawS2t.crossingMode
          : 'rising',
      eqBand:
        rawS2t?.eqBand === 'full' ||
        rawS2t?.eqBand === 'low' ||
        rawS2t?.eqBand === 'mid' ||
        rawS2t?.eqBand === 'high' ||
        rawS2t?.eqBand === 'bandpass'
          ? rawS2t.eqBand
          : 'full',
      eqFrequencyHz: typeof rawS2t?.eqFrequencyHz === 'number' ? rawS2t.eqFrequencyHz : 1000,
      eqQ: typeof rawS2t?.eqQ === 'number' ? rawS2t.eqQ : 1.4,
      hysteresisDb: typeof rawS2t?.hysteresisDb === 'number' ? rawS2t.hysteresisDb : 3,
      debounceMs: typeof rawS2t?.debounceMs === 'number' ? rawS2t.debounceMs : 60,
      midiNoteMode:
        rawS2t?.midiNoteMode === 'all' || rawS2t?.midiNoteMode === 'note' || rawS2t?.midiNoteMode === 'range'
          ? rawS2t.midiNoteMode
          : 'all',
      midiNote: typeof rawS2t?.midiNote === 'number' ? rawS2t.midiNote : 60,
      midiNoteMin: typeof rawS2t?.midiNoteMin === 'number' ? rawS2t.midiNoteMin : 0,
      midiNoteMax: typeof rawS2t?.midiNoteMax === 'number' ? rawS2t.midiNoteMax : 127,
      midiVelocityMin: typeof rawS2t?.midiVelocityMin === 'number' ? rawS2t.midiVelocityMin : 1,
      midiVelocityMax: typeof rawS2t?.midiVelocityMax === 'number' ? rawS2t.midiVelocityMax : 127,
    };
  }

  if (kind === 'button') {
    const rawBtn = node.button;
    loop.button = {
      midiDeviceId: typeof rawBtn?.midiDeviceId === 'string' && rawBtn.midiDeviceId.trim() && rawBtn.midiDeviceId !== 'any'
        ? rawBtn.midiDeviceId
        : null,
      midiDeviceName: typeof rawBtn?.midiDeviceName === 'string' && rawBtn.midiDeviceName.trim()
        ? rawBtn.midiDeviceName
        : null,
      midiNote: typeof rawBtn?.midiNote === 'number' && Number.isFinite(rawBtn.midiNote)
        ? Math.max(0, Math.min(127, Math.round(rawBtn.midiNote)))
        : 60,
      midiChannel: typeof rawBtn?.midiChannel === 'number' && Number.isFinite(rawBtn.midiChannel)
        ? Math.max(0, Math.min(16, Math.round(rawBtn.midiChannel)))
        : 0,
    };
  }

  if (typeof node.enabled === 'boolean') {
    loop.enabled = node.enabled;
  }

  out.push(loop);

  if (Array.isArray(node.children)) {
    for (const child of node.children) {
      if (child && typeof child === 'object') {
        flattenYamlNode(child, id, out, idxRef);
      }
    }
  }
}

function isDataSignalType(val: unknown): val is DataSignalType {
  return val === 'audio' || val === 'midi' || val === 'curve';
}

/**
 * Parses a nested `canvas.yaml` string back into a StudioCanvas object.
 */
export function deserializeCanvasFromYaml(yamlText: string, folderName: string): StudioCanvas {
  const doc = parseYaml(yamlText) as Partial<YamlCanvasFile> | null;
  if (!doc || typeof doc !== 'object') {
    throw new Error('Invalid canvas.yaml structure');
  }

  const loops: LoopNode[] = [];
  const idxRef = { value: 0 };
  if (Array.isArray(doc.loops)) {
    for (const root of doc.loops) {
      if (root && typeof root === 'object') {
        flattenYamlNode(root, null, loops, idxRef);
      }
    }
  }

  const validIds = new Set(loops.map((l) => l.id));
  const nodeById = new Map<string, LoopNode>(loops.map((l) => [l.id, l]));
  const dataConnections: DataConnection[] = [];
  if (Array.isArray(doc.dataConnections)) {
    for (let i = 0; i < doc.dataConnections.length; i++) {
      const c = doc.dataConnections[i];
      if (
        c &&
        typeof c.fromLoopId === 'string' &&
        typeof c.toLoopId === 'string' &&
        c.fromLoopId !== c.toLoopId &&
        validIds.has(c.fromLoopId) &&
        validIds.has(c.toLoopId) &&
        isDataSignalType(c.dataType)
      ) {
        const src = nodeById.get(c.fromLoopId);
        const dst = nodeById.get(c.toLoopId);
        if (src && dst && canConnectSignalNodes(src, dst).allowed) {
          dataConnections.push({
            id: typeof c.id === 'string' && c.id.trim() ? c.id : `dc-${i}`,
            fromLoopId: c.fromLoopId,
            toLoopId: c.toLoopId,
            dataType: c.dataType,
          });
        }
      }
    }
  }

  const triggerConnections: TriggerConnection[] = [];
  if (Array.isArray(doc.triggerConnections)) {
    for (let i = 0; i < doc.triggerConnections.length; i++) {
      const tc = doc.triggerConnections[i];
      if (
        tc &&
        typeof tc.fromLoopId === 'string' &&
        typeof tc.toLoopId === 'string' &&
        tc.fromLoopId !== tc.toLoopId &&
        validIds.has(tc.fromLoopId) &&
        validIds.has(tc.toLoopId)
      ) {
        const src = nodeById.get(tc.fromLoopId);
        const dst = nodeById.get(tc.toLoopId);
        if (src && dst) {
          const isEmitterNonLoop = src.kind === 'signalToTrigger' || src.kind === 'button';
          const fromPointIndex =
            isEmitterNonLoop
              ? null
              : typeof tc.fromPointIndex === 'number' && Number.isInteger(tc.fromPointIndex)
                ? tc.fromPointIndex
                : null;
          if (isEmitterNonLoop || (fromPointIndex !== null && fromPointIndex >= 0 && fromPointIndex < src.numPoints)) {
            triggerConnections.push({
              id: typeof tc.id === 'string' && tc.id.trim() ? tc.id : `tc-${i}`,
              fromLoopId: tc.fromLoopId,
              fromPointIndex,
              toLoopId: tc.toLoopId,
            });
          }
        }
      }
    }
  }

  const rawMet = doc.metronome;
  const metronome: MetronomeConfig = rawMet
    ? {
        enabled: Boolean(rawMet.enabled),
        volume: typeof rawMet.volume === 'number' ? Math.max(0, Math.min(1, rawMet.volume)) : DEFAULT_METRONOME.volume,
        accent: rawMet.accent !== false,
        countInBars: ([0, 1, 2, 4].includes(Number(rawMet.countInBars))
          ? Number(rawMet.countInBars)
          : 0) as 0 | 1 | 2 | 4,
      }
    : { ...DEFAULT_METRONOME };

  const scenes: SceneSnapshot[] = Array.isArray(doc.scenes)
    ? doc.scenes
        .filter((s): s is SceneSnapshot => Boolean(s && typeof s.id === 'string' && Array.isArray(s.nodes)))
        .map((s) => ({
          id: s.id,
          name: typeof s.name === 'string' && s.name.trim() ? s.name : 'Scene',
          createdAt: typeof s.createdAt === 'number' ? s.createdAt : Date.now(),
          crossfader: clampCrossfader(s.crossfader ?? 0.5),
          nodes: s.nodes.map((n) => ({
            id: String(n.id),
            muteSound: Boolean(n.muteSound),
            solo: Boolean(n.solo),
            volume: typeof n.volume === 'number' ? Math.max(0, Math.min(1, n.volume)) : 0.46,
            radius: typeof n.radius === 'number' && n.radius > 0 ? n.radius : 72,
            x: typeof n.x === 'number' ? n.x : 0,
            y: typeof n.y === 'number' ? n.y : 0,
            crossfadeGroup: normalizeCrossfadeGroup(n.crossfadeGroup),
            ...(n.fx ? { fx: { ...n.fx } } : {}),
          })),
        }))
    : [];

  const midiMappings: MidiMapping[] = Array.isArray(doc.midiMappings)
    ? doc.midiMappings.filter(
        (m): m is MidiMapping =>
          Boolean(
            m &&
              typeof m.id === 'string' &&
              (m.messageType === 'cc' || m.messageType === 'note') &&
              typeof m.number === 'number' &&
              m.target &&
              typeof m.target === 'object',
          ),
      )
    : [];

  return {
    id: typeof doc.id === 'string' && doc.id.trim() ? doc.id : folderName,
    folderName,
    name: typeof doc.name === 'string' && doc.name.trim() ? doc.name : folderName,
    bpm: typeof doc.bpm === 'number' && doc.bpm >= MIN_BPM && doc.bpm <= MAX_BPM ? Math.round(doc.bpm) : 112,
    masterVolume:
      typeof doc.masterVolume === 'number'
        ? Math.max(0, Math.min(1, doc.masterVolume))
        : 0.72,
    updatedAt: typeof doc.updatedAt === 'number' ? doc.updatedAt : Date.now(),
    timeSignature: normalizeTimeSignature(doc.timeSignature),
    swing: clampSwing(doc.swing),
    launchQuantization: normalizeLaunchQuantization(doc.launchQuantization),
    crossfader: Math.round(clampCrossfader(doc.crossfader ?? 0.5) * 10000) / 10000,
    metronome,
    scenes,
    midiMappings,
    loops,
    dataConnections,
    ...(triggerConnections.length > 0 ? { triggerConnections } : {}),
  };
}
