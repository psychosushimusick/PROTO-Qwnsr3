import React, { useState, useEffect } from 'react';
import type { InspectorPresentation } from '../utils/useViewportLayout';
import {
  Play,
  Pause,
  Square,
  Plus,
  Minus,
  Crosshair,
  Trash2,
  GitBranch,
  X,
  Hourglass,
  Repeat,
  Volume2,
  VolumeX,
  AudioWaveform,
  Music,
  CircleDot,
  Circle,
  Spline,
  RotateCcw,
  ArrowRight,
  Library,
  Radio,
  Speaker,
  Mic,
  Keyboard,
  SlidersHorizontal,
  Copy,
  Headphones,
  Disc,
} from 'lucide-react';
import type {
  CrossfadeGroup,
  DurationUnit,
  FollowActionType,
  FxType,
  LoopKind,
  LoopMode,
  LoopNode,
  SpeakerConfig,
  TimeSignature,
  TriggerConnection,
  SignalEqBand,
  TriggerCrossingMode,
  MidiNoteFilterMode,
  NodeIoChannels,
} from '../types/loop';
import { normalizeSignalToTriggerData } from '../engine/signalToTrigger';
import { formatMidiNoteName, normalizeButtonData } from '../engine/buttonNode';
import { mergeTriggerConnections } from '../utils/loopMath';
import type { LibraryClipKind } from '../types/hardware';
import {
  MAX_DIVISIONS,
  RESOLUTION_PRESETS,
  beatsToSeconds,
  clampDivisions,
  clampDurationBeats,
  createDefaultAudioData,
  createDefaultCurveData,
  createDefaultMidiData,
  formatDurationCompact,
  formatTimeClock,
  getEffectiveDurationBeats,
  getEffectiveDurationSeconds,
  getLoopDepth,
  getNodeKindLabel,
  getNodeVisualColor,
  hmsToSeconds,
  isDataLoopKind,
  secondsToBeats,
  secondsToHms,
} from '../utils/loopMath';
import {
  SPEAKER_CONFIGS,
  computeProximityBeams,
  createDefaultFxData,
  gainToRadius,
  getBeamColor,
  getFxLabel,
  getNodeRadiusBounds,
  getSpeakerChannelCount,
  isNonLoopKind,
} from '../utils/proximityMath';
import { getBeatsPerBar } from '../utils/dawMath';
import { hardwareIoEngine } from '../audio/hardwareIoEngine';
import { synthEngine } from '../audio/synthEngine';
import { AudioLoopEditor } from './AudioLoopEditor';
import { MidiLoopEditor } from './MidiLoopEditor';
import { CurveLoopEditor } from './CurveLoopEditor';
import { useHoverLabel } from './HoverLabelContext';

interface InspectorPanelProps {
  folderName: string;
  bpm: number;
  timeSignature?: TimeSignature;
  loops: LoopNode[];
  selectedLoop: LoopNode;
  isRootPlaying: boolean;
  isAuditioning: boolean;
  isWaiting: boolean;
  isReceivingInput: boolean;
  waitingPointIndex: number | null;
  canDeleteLoop: boolean;
  onClose?: () => void;
  onCloseMobile?: () => void;
  onUpdateLoop: (loopId: string, patch: Partial<LoopNode>) => void;
  onResizePoints: (loopId: string, nextCount: number) => void;
  onTogglePoint: (loopId: string, pointIndex: number) => void;
  onAddChild: (parentId: string, mode?: LoopMode, kind?: LoopKind) => void;
  onDuplicateNode?: (loopId: string) => void;
  onFocusLoop: (loopId: string) => void;
  onDeleteBranch: (loopId: string) => void;
  onToggleRootPlay: (rootId: string) => void;
  onToggleAudition: (loopId: string) => void;
  onOpenLibrary?: (kind: LibraryClipKind) => void;
  onOpenAssetBrowser?: (loopId: string) => void;
  onOpenHardwareIo?: () => void;
  triggerConnections?: TriggerConnection[];
  onRemoveTriggerConnection?: (connectionId: string) => void;
  midiLearnButtonNodeId?: string | null;
  onToggleButtonMidiLearn?: (loopId: string) => void;
  onFireButtonTrigger?: (loopId: string) => void;
  presentation?: InspectorPresentation;
}

const FX_TYPES: ReadonlyArray<{ id: FxType; label: string; group: 'audio' | 'midi' }> = [
  { id: 'reverb', label: 'Reverb', group: 'audio' },
  { id: 'delay', label: 'Delay', group: 'audio' },
  { id: 'filter', label: 'Filter', group: 'audio' },
  { id: 'distortion', label: 'Drive', group: 'audio' },
  { id: 'midiEcho', label: 'MIDI Echo', group: 'midi' },
  { id: 'midiTranspose', label: 'Transpose', group: 'midi' },
];

function getFxParamMeta(fxType: FxType): { p1Label: string; p2Label: string | null } {
  switch (fxType) {
    case 'reverb':
      return { p1Label: 'Decay', p2Label: 'Tone' };
    case 'delay':
      return { p1Label: 'Time', p2Label: 'Feedback' };
    case 'filter':
      return { p1Label: 'Cutoff', p2Label: 'Resonance' };
    case 'distortion':
      return { p1Label: 'Drive', p2Label: 'Tone' };
    case 'midiEcho':
      return { p1Label: 'Delay', p2Label: 'Decay' };
    case 'midiTranspose':
      return { p1Label: 'Semitones', p2Label: null };
  }
}

export const InspectorPanel: React.FC<InspectorPanelProps> = ({
  folderName,
  bpm,
  timeSignature = '4/4',
  loops,
  selectedLoop,
  isRootPlaying,
  isAuditioning,
  isWaiting,
  isReceivingInput,
  waitingPointIndex,
  canDeleteLoop,
  onClose,
  onCloseMobile,
  onUpdateLoop,
  onResizePoints,
  onTogglePoint,
  onAddChild,
  onDuplicateNode,
  onFocusLoop,
  onDeleteBranch,
  onToggleRootPlay,
  onToggleAudition,
  onOpenLibrary,
  onOpenAssetBrowser,
  onOpenHardwareIo,
  triggerConnections = [],
  onRemoveTriggerConnection,
  midiLearnButtonNodeId = null,
  onToggleButtonMidiLearn,
  onFireButtonTrigger,
  presentation = 'docked',
}) => {
  const { bindHover } = useHoverLabel();
  const nonLoop = isNonLoopKind(selectedLoop.kind);
  const beatsPerBar = getBeatsPerBar(timeSignature);
  const isRoot = selectedLoop.parentId === null;
  const depth = getLoopDepth(loops, selectedLoop.id);
  const directChildren = loops
    .filter((l) => l.parentId === selectedLoop.id)
    .sort((a, b) => (a.parentPointIndex ?? 0) - (b.parentPointIndex ?? 0));
  const parentLoop = selectedLoop.parentId ? loops.find((l) => l.id === selectedLoop.parentId) : null;

  const [durationUnit, setDurationUnit] = useState<DurationUnit>(() =>
    selectedLoop.durationMode === 'time' ? 'time' : 'beats',
  );
  const [musicalDraft, setMusicalDraft] = useState<string>(String(selectedLoop.durationBeats));
  const [hoursDraft, setHoursDraft] = useState<string>('0');
  const [minsDraft, setMinsDraft] = useState<string>('0');
  const [secsDraft, setSecsDraft] = useState<string>('2');
  const [divisionsDraft, setDivisionsDraft] = useState<string>(String(selectedLoop.numPoints));

  // Sync duration unit & drafts whenever the selected loop changes
  useEffect(() => {
    const nextUnit: DurationUnit =
      selectedLoop.durationMode === 'time' ? 'time' : durationUnit === 'bars' ? 'bars' : 'beats';
    if (selectedLoop.durationMode === 'time') {
      setDurationUnit('time');
    } else if (durationUnit === 'time') {
      setDurationUnit('beats');
    }
    const beatsVal = nextUnit === 'bars' ? selectedLoop.durationBeats / beatsPerBar : selectedLoop.durationBeats;
    setMusicalDraft(String(Number(beatsVal.toFixed(4))));

    const hms = secondsToHms(selectedLoop.durationSeconds);
    setHoursDraft(String(hms.hours));
    setMinsDraft(String(hms.minutes));
    setSecsDraft(String(hms.seconds));
  }, [selectedLoop.id, selectedLoop.durationMode, selectedLoop.durationBeats, selectedLoop.durationSeconds, beatsPerBar]);

  useEffect(() => {
    setDivisionsDraft(String(selectedLoop.numPoints));
  }, [selectedLoop.id, selectedLoop.numPoints]);

  const switchDurationUnit = (next: DurationUnit) => {
    setDurationUnit(next);
    if (next === 'time') {
      const secs = getEffectiveDurationSeconds(selectedLoop, bpm);
      const hms = secondsToHms(secs);
      setHoursDraft(String(hms.hours));
      setMinsDraft(String(hms.minutes));
      setSecsDraft(String(hms.seconds));
      onUpdateLoop(selectedLoop.id, {
        durationMode: 'time',
        durationSeconds: secs,
      });
    } else {
      const beats = getEffectiveDurationBeats(selectedLoop, bpm);
      setMusicalDraft(String(Number((next === 'bars' ? beats / beatsPerBar : beats).toFixed(4))));
      onUpdateLoop(selectedLoop.id, {
        durationMode: 'musical',
        durationBeats: beats,
      });
    }
  };

  const commitMusicalDuration = (raw: string) => {
    const parsed = Number(raw);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      const resetVal = durationUnit === 'bars' ? selectedLoop.durationBeats / beatsPerBar : selectedLoop.durationBeats;
      setMusicalDraft(String(Number(resetVal.toFixed(4))));
      return;
    }
    const beats = clampDurationBeats(durationUnit === 'bars' ? parsed * beatsPerBar : parsed);
    onUpdateLoop(selectedLoop.id, {
      durationMode: 'musical',
      durationBeats: beats,
      durationSeconds: Number(beatsToSeconds(beats, bpm).toFixed(4)),
    });
  };

  const commitTimeDuration = (hStr: string, mStr: string, sStr: string) => {
    const h = Number(hStr);
    const m = Number(mStr);
    const s = Number(sStr);
    const totalSec = hmsToSeconds(
      Number.isFinite(h) ? h : 0,
      Number.isFinite(m) ? m : 0,
      Number.isFinite(s) ? s : 0,
    );
    onUpdateLoop(selectedLoop.id, {
      durationMode: 'time',
      durationSeconds: totalSec,
      durationBeats: clampDurationBeats(secondsToBeats(totalSec, bpm)),
    });
  };

  const commitDivisions = (raw: string) => {
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) {
      setDivisionsDraft(String(selectedLoop.numPoints));
      return;
    }
    const clamped = clampDivisions(parsed);
    onResizePoints(selectedLoop.id, clamped);
    setDivisionsDraft(String(clamped));
  };

  const handleChangeKind = (nextKind: LoopKind) => {
    if (nextKind === selectedLoop.kind) return;
    const patch: Partial<LoopNode> = {
      kind: nextKind,
      color: getNodeVisualColor(selectedLoop.mode, nextKind),
    };
    if (nextKind === 'audio' && !selectedLoop.audio) {
      patch.audio = createDefaultAudioData();
      patch.muteSound = false;
    }
    if (nextKind === 'midi' && !selectedLoop.midi) {
      patch.midi = createDefaultMidiData();
      patch.muteSound = false;
    }
    if (nextKind === 'curve' && !selectedLoop.curve) {
      patch.curve = createDefaultCurveData();
    }
    onUpdateLoop(selectedLoop.id, patch);
  };

  const effectiveBeats = getEffectiveDurationBeats(selectedLoop, bpm);
  const effectiveSec = getEffectiveDurationSeconds(selectedLoop, bpm);
  const nodeColor = getNodeVisualColor(selectedLoop.mode, selectedLoop.kind, selectedLoop.fx?.signalType);
  const isDataLoop = isDataLoopKind(selectedLoop.kind);
  const retriggerOn = selectedLoop.retriggerOnTrigger !== false;

  const allBeams = computeProximityBeams(loops);
  const incomingBeams = allBeams.filter((b) => b.toId === selectedLoop.id);
  const outgoingBeams = allBeams.filter((b) => b.fromId === selectedLoop.id);
  const hwState = hardwareIoEngine.getState();
  const maxHwChannels = synthEngine.getMaxHardwareChannels();

  const handleDismiss = onClose ?? onCloseMobile;

  const renderProximityBeamsList = () => {
    const hasAny = incomingBeams.length > 0 || outgoingBeams.length > 0;
    return (
      <div className="p-3.5 border-b border-[#262e24] space-y-2" data-testid="proximity-beams-section">
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 font-mono text-[10px] text-[#8d9a87]">
            <Radio className="w-3 h-3" style={{ color: nodeColor }} />
            Proximity Beams
          </span>
          <div className="flex items-center gap-1.5">
            {isReceivingInput && !nonLoop && (
              <span className="font-mono text-[9px]" style={{ color: nodeColor }}>
                input live
              </span>
            )}
            {!nonLoop && isDataLoop && onOpenLibrary && (
              <button
                type="button"
                data-testid="inspector-open-library-btn"
                onClick={() => onOpenLibrary(selectedLoop.kind as LibraryClipKind)}
                {...bindHover(`Browse ${selectedLoop.kind} library`)}
                className="px-1.5 py-0.5 rounded border border-[#303a2f] bg-[#1a2019] text-[#c8d4c2] hover:text-[#b7ef70] hover:border-[#506a3f] font-mono text-[9px] flex items-center gap-1 cursor-pointer"
              >
                <Library className="w-2.5 h-2.5" /> Library
              </button>
            )}
          </div>
        </div>

        {!hasAny ? (
          <p className="font-mono text-[10px] text-[#6d7968]">
            Move compatible nodes closer to beam signals automatically.
          </p>
        ) : (
          <div className="space-y-1">
            {incomingBeams.map((beam) => {
              const src = loops.find((l) => l.id === beam.fromId);
              const color = getBeamColor(beam.dataType);
              return (
                <button
                  key={beam.id}
                  type="button"
                  onClick={() => src && onFocusLoop(src.id)}
                  className="w-full flex items-center justify-between gap-2 px-2 py-1 rounded bg-[#1a2019] border border-[#2a3328] hover:border-[#495744] font-mono text-[10px] cursor-pointer text-left"
                >
                  <span className="flex items-center gap-1.5 text-[#dce6d3] truncate">
                    <ArrowRight className="w-3 h-3 shrink-0" style={{ color }} />
                    <span className="truncate">in · {src?.name ?? beam.fromId}</span>
                  </span>
                  <span className="tabular-nums text-[#aebaa8] shrink-0">
                    {Math.round(beam.effectiveGain * 100)}%
                  </span>
                </button>
              );
            })}
            {outgoingBeams.map((beam) => {
              const dst = loops.find((l) => l.id === beam.toId);
              const color = getBeamColor(beam.dataType);
              return (
                <button
                  key={beam.id}
                  type="button"
                  onClick={() => dst && onFocusLoop(dst.id)}
                  className="w-full flex items-center justify-between gap-2 px-2 py-1 rounded bg-[#1a2019] border border-[#2a3328] hover:border-[#495744] font-mono text-[10px] cursor-pointer text-left"
                >
                  <span className="flex items-center gap-1.5 text-[#dce6d3] truncate">
                    <span className="truncate">out · {dst?.name ?? beam.toId}</span>
                    <ArrowRight className="w-3 h-3 shrink-0" style={{ color }} />
                  </span>
                  <span className="tabular-nums text-[#aebaa8] shrink-0">
                    {Math.round(beam.effectiveGain * 100)}%
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  const asideClass =
    presentation === 'sheet'
      ? 'w-full max-w-full bg-[#151a14] border-t border-[#344032] rounded-t-2xl flex flex-col max-h-[68dvh] h-full overflow-hidden safe-bottom shadow-[0_-16px_40px_rgba(0,0,0,0.55)]'
      : presentation === 'drawer'
        ? 'w-full max-w-full shrink-0 bg-[#151a14] border-l border-[#2f3a2d] flex flex-col h-full overflow-hidden pr-[env(safe-area-inset-right)] shadow-[-12px_0_32px_rgba(0,0,0,0.5)]'
        : 'w-[310px] max-w-full shrink-0 bg-[#151a14] border-l border-[#272f26] flex flex-col h-full overflow-hidden';

  return (
    <aside
      aria-label="Node details"
      data-testid="inspector-panel"
      data-presentation={presentation}
      className={asideClass}
    >
      {presentation === 'sheet' && (
        <div className="flex items-center justify-center pt-2 pb-1 shrink-0 bg-[#151a14]" aria-hidden="true">
          <span className="w-10 h-1 rounded-full bg-[#3a4637]" />
        </div>
      )}
      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain-panel">
        {/* Header: Name + Action Icons */}
        <div className="p-3.5 border-b border-[#262e24]">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 font-mono text-[10px] text-[#8d9a87] min-w-0 truncate">
              <span data-testid="selected-kind-label">{getNodeKindLabel(selectedLoop.kind, selectedLoop.mode, selectedLoop)}</span>
              <span aria-hidden="true">·</span>
              <span>{nonLoop ? 'non-loop' : isRoot ? 'root' : `d${depth}`}</span>
              {!nonLoop && parentLoop && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>pt {(selectedLoop.parentPointIndex ?? 0) + 1}</span>
                </>
              )}
              {!nonLoop && isWaiting && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-[#f0c96d]">wait {(waitingPointIndex ?? 0) + 1}</span>
                </>
              )}
              {!nonLoop && isReceivingInput && (
                <>
                  <span aria-hidden="true">·</span>
                  <span style={{ color: nodeColor }}>input live</span>
                </>
              )}
            </div>

            {handleDismiss && (
              <button
                type="button"
                onClick={handleDismiss}
                aria-label="Close details"
                {...bindHover('Close details')}
                className="w-7 h-7 rounded-md flex items-center justify-center text-[#96a390] hover:text-white hover:bg-[#232b21] cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 mt-2">
            <span
              className="w-2.5 h-2.5 rounded-full shrink-0"
              style={{ backgroundColor: nodeColor }}
              aria-hidden="true"
            />
            <input
              type="text"
              data-testid="loop-name-input"
              aria-label="Node name"
              value={selectedLoop.name}
              onChange={(e) => onUpdateLoop(selectedLoop.id, { name: e.target.value })}
              className="flex-1 min-w-0 bg-transparent font-['Manrope',sans-serif] font-bold text-lg text-[#edf2e8] focus:outline-none focus:border-b focus:border-[#b7ef70] truncate"
            />
            {!nonLoop && (
              <button
                type="button"
                aria-label={
                  isReceivingInput
                    ? `Recording incoming signal on ${selectedLoop.name}`
                    : isRoot
                      ? isRootPlaying
                        ? 'Stop root'
                        : 'Play root'
                      : isAuditioning
                        ? 'Stop preview'
                        : 'Preview loop'
                }
                aria-pressed={isReceivingInput ? true : isRoot ? isRootPlaying : isAuditioning}
                data-recording={isReceivingInput ? 'true' : 'false'}
                onClick={() => {
                  if (isReceivingInput) return;
                  if (isRoot) onToggleRootPlay(selectedLoop.id);
                  else onToggleAudition(selectedLoop.id);
                }}
                {...bindHover(
                  isReceivingInput
                    ? 'Recording incoming signal'
                    : isRoot
                      ? isRootPlaying
                        ? 'Stop root'
                        : 'Play root'
                      : isAuditioning
                        ? 'Stop preview'
                        : 'Preview',
                )}
                className="w-8 h-8 rounded-md border flex items-center justify-center transition-colors shrink-0"
                style={{
                  cursor: isReceivingInput ? 'default' : 'pointer',
                  backgroundColor: isReceivingInput
                    ? '#2f1415'
                    : isRootPlaying || isAuditioning
                      ? nodeColor
                      : '#1d241c',
                  borderColor: isReceivingInput ? '#ff5a5f' : nodeColor,
                  color: isReceivingInput
                    ? '#ff5a5f'
                    : isRootPlaying || isAuditioning
                      ? '#131910'
                      : nodeColor,
                }}
              >
                {isReceivingInput ? (
                  <span className="w-3 h-3 rounded-full bg-current shadow-[0_0_8px_rgba(255,90,95,0.7)]" />
                ) : isRoot ? (
                  isRootPlaying ? <Square className="w-3.5 h-3.5 fill-current" /> : <Play className="w-3.5 h-3.5 fill-current translate-x-[0.5px]" />
                ) : isAuditioning ? (
                  <Pause className="w-3.5 h-3.5 fill-current" />
                ) : (
                  <Play className="w-3.5 h-3.5 fill-current translate-x-[0.5px]" />
                )}
              </button>
            )}
            <button
              type="button"
              aria-label="Focus node"
              onClick={() => onFocusLoop(selectedLoop.id)}
              {...bindHover('Zoom to node')}
              className="w-8 h-8 rounded-md border border-[#2f382d] bg-[#1d231c] text-[#b6c2b0] hover:text-[#b7ef70] flex items-center justify-center cursor-pointer shrink-0"
            >
              <Crosshair className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {nonLoop ? (
          <>
            {/* NON-LOOP ENABLE / DISABLE STATE (toggled via central round trigger-receiving handle) */}
            <div
              data-testid="inspector-nonloop-enabled"
              className="p-3.5 border-b border-[#262e24] flex items-center justify-between gap-2"
            >
              <div>
                <span className="block font-mono text-[10px] text-[#c7d3c1] uppercase tracking-wider">
                  Node State
                </span>
                <span className="block font-mono text-[9px] text-[#758270]">
                  Central round handle receives triggers to toggle
                </span>
              </div>
              <button
                type="button"
                data-testid="inspector-nonloop-enabled-toggle"
                aria-pressed={selectedLoop.enabled !== false}
                onClick={() => onUpdateLoop(selectedLoop.id, { enabled: selectedLoop.enabled === false })}
                className={`px-2.5 py-1 rounded-md border font-mono text-[10px] font-semibold cursor-pointer transition-colors ${
                  selectedLoop.enabled !== false
                    ? 'bg-[#1e331c] border-[#5f9c4e] text-[#b7ef70]'
                    : 'bg-[#2a1b1b] border-[#5c3636] text-[#e09d88]'
                }`}
              >
                {selectedLoop.enabled !== false ? 'ENABLED' : 'DISABLED'}
              </button>
            </div>

            {/* MASTER OUT CONTROLS */}
            {selectedLoop.kind === 'masterOut' && (() => {
              const mo = selectedLoop.masterOut ?? { channelCount: 2, config: 'stereo' as SpeakerConfig, hardwareOutputId: null };
              return (
                <div className="p-3.5 border-b border-[#262e24] space-y-3" data-testid="master-out-inspector">
                  <div className="flex items-center justify-between font-mono text-[10px] text-[#8d9a87]">
                    <span className="flex items-center gap-1.5">
                      <Speaker className="w-3 h-3 text-[#ef9a47]" />
                      Output Channels
                    </span>
                    <span className="tabular-nums text-[#f7d3a8]">
                      {mo.channelCount} ch · hw max {maxHwChannels}
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-1 bg-[#1a2019] p-1 rounded-lg border border-[#2a3328]">
                    {SPEAKER_CONFIGS.map((sc) => (
                      <button
                        key={sc.id}
                        type="button"
                        data-testid={`speaker-config-${sc.id}`}
                        aria-pressed={mo.config === sc.id}
                        onClick={() => {
                          const nextCount = sc.id === 'custom' ? mo.channelCount : getSpeakerChannelCount(sc.id);
                          onUpdateLoop(selectedLoop.id, {
                            masterOut: { ...mo, config: sc.id, channelCount: nextCount },
                          });
                        }}
                        className={`py-1 rounded font-mono text-[10px] cursor-pointer transition-colors ${
                          mo.config === sc.id
                            ? 'bg-[#3b2a19] text-[#f5b46e] font-semibold'
                            : 'text-[#8e9b88] hover:text-white'
                        }`}
                      >
                        {sc.label}
                      </button>
                    ))}
                  </div>

                  {mo.config === 'custom' && (
                    <label className="flex items-center justify-between gap-2 font-mono text-[10px] text-[#8d9a87]">
                      <span>Channel count</span>
                      <input
                        type="number"
                        data-testid="custom-channel-count-input"
                        min={1}
                        max={32}
                        value={mo.channelCount}
                        onChange={(e) => {
                          const next = getSpeakerChannelCount('custom', Number(e.target.value));
                          onUpdateLoop(selectedLoop.id, {
                            masterOut: { ...mo, config: 'custom', channelCount: next },
                          });
                        }}
                        className="w-16 bg-[#1b221a] border border-[#2f392d] rounded px-2 py-1 text-right text-xs font-mono tabular-nums text-[#e6ede0] focus:outline-none focus:border-[#ef9a47]"
                      />
                    </label>
                  )}

                  <div className="space-y-1">
                    <div className="flex items-center justify-between font-mono text-[10px] text-[#8d9a87]">
                      <label htmlFor="master-out-bus">Hardware Output Bus</label>
                      {onOpenHardwareIo && (
                        <button
                          type="button"
                          onClick={onOpenHardwareIo}
                          className="text-[#ef9a47] hover:underline cursor-pointer"
                        >
                          Configure
                        </button>
                      )}
                    </div>
                    <select
                      id="master-out-bus"
                      value={mo.hardwareOutputId ?? ''}
                      onChange={(e) =>
                        onUpdateLoop(selectedLoop.id, {
                          masterOut: { ...mo, hardwareOutputId: e.target.value || null },
                        })
                      }
                      className="w-full bg-[#1b221a] border border-[#2f392d] rounded-md px-2 py-1.5 text-[10.5px] font-mono text-[#e2eadb] focus:outline-none focus:border-[#ef9a47] cursor-pointer"
                    >
                      <option value="">System Default Output</option>
                      {hwState.audioOutputs.map((bus) => (
                        <option key={bus.id} value={bus.id}>
                          {bus.name} ({bus.channels})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              );
            })()}

            {/* HARDWARE AUDIO INPUT CONTROLS */}
            {selectedLoop.kind === 'audioInput' && (() => {
              const hw = selectedLoop.hardwareInput ?? { busId: null, deviceId: null, label: 'Audio In', liveEnabled: false };
              return (
                <div className="p-3.5 border-b border-[#262e24] space-y-3" data-testid="audio-input-inspector">
                  <div className="flex items-center justify-between font-mono text-[10px] text-[#8d9a87]">
                    <span className="flex items-center gap-1.5">
                      <Mic className="w-3 h-3 text-[#58d1b5]" />
                      Hardware Audio Input
                    </span>
                    {onOpenHardwareIo && (
                      <button
                        type="button"
                        onClick={onOpenHardwareIo}
                        className="text-[#58d1b5] hover:underline cursor-pointer"
                      >
                        Configure
                      </button>
                    )}
                  </div>

                  <select
                    aria-label="Audio input bus"
                    value={hw.busId ?? ''}
                    onChange={(e) => {
                      const bus = hwState.audioInputs.find((b) => b.id === e.target.value);
                      onUpdateLoop(selectedLoop.id, {
                        hardwareInput: {
                          ...hw,
                          busId: e.target.value || null,
                          label: bus?.name ?? hw.label,
                          channels: bus?.channels,
                        },
                      });
                    }}
                    className="w-full bg-[#1b221a] border border-[#2f392d] rounded-md px-2 py-1.5 text-[10.5px] font-mono text-[#e2eadb] focus:outline-none focus:border-[#58d1b5] cursor-pointer"
                  >
                    <option value="">Default Input</option>
                    {hwState.audioInputs.map((bus) => (
                      <option key={bus.id} value={bus.id}>
                        {bus.name} ({bus.channels})
                      </option>
                    ))}
                  </select>

                  <button
                    type="button"
                    data-testid="toggle-hardware-live-btn"
                    aria-pressed={Boolean(hw.liveEnabled)}
                    onClick={() =>
                      onUpdateLoop(selectedLoop.id, {
                        hardwareInput: { ...hw, liveEnabled: !hw.liveEnabled },
                      })
                    }
                    className={`w-full py-2 rounded-lg border font-mono text-[10.5px] cursor-pointer transition-colors ${
                      hw.liveEnabled
                        ? 'border-[#58d1b5] bg-[#18332f] text-[#b8f7e8]'
                        : 'border-[#2f392d] bg-[#1a2019] text-[#98a692] hover:text-white'
                    }`}
                  >
                    {hw.liveEnabled ? 'Live Beam Armed' : 'Arm Live Beam'}
                  </button>
                </div>
              );
            })()}

            {/* HARDWARE MIDI INPUT CONTROLS */}
            {selectedLoop.kind === 'midiInput' && (() => {
              const hw = selectedLoop.hardwareInput ?? { busId: null, deviceId: null, label: 'MIDI In', liveEnabled: false };
              const midiInputs = hwState.midiDevices.filter((d) => d.direction === 'in');
              return (
                <div className="p-3.5 border-b border-[#262e24] space-y-3" data-testid="midi-input-inspector">
                  <div className="flex items-center justify-between font-mono text-[10px] text-[#8d9a87]">
                    <span className="flex items-center gap-1.5">
                      <Keyboard className="w-3 h-3 text-[#b08ef7]" />
                      Hardware MIDI Input
                    </span>
                    {onOpenHardwareIo && (
                      <button
                        type="button"
                        onClick={onOpenHardwareIo}
                        className="text-[#b08ef7] hover:underline cursor-pointer"
                      >
                        Configure
                      </button>
                    )}
                  </div>

                  <select
                    aria-label="MIDI input device"
                    value={hw.deviceId ?? ''}
                    onChange={(e) => {
                      const dev = midiInputs.find((d) => d.id === e.target.value);
                      onUpdateLoop(selectedLoop.id, {
                        hardwareInput: {
                          ...hw,
                          deviceId: e.target.value || null,
                          label: dev?.name ?? 'MIDI In',
                        },
                      });
                    }}
                    className="w-full bg-[#1b221a] border border-[#2f392d] rounded-md px-2 py-1.5 text-[10.5px] font-mono text-[#e2eadb] focus:outline-none focus:border-[#b08ef7] cursor-pointer"
                  >
                    <option value="">All MIDI Inputs</option>
                    {midiInputs.map((dev) => (
                      <option key={dev.id} value={dev.id}>
                        {dev.name}
                      </option>
                    ))}
                  </select>

                  <button
                    type="button"
                    data-testid="toggle-hardware-live-btn"
                    aria-pressed={Boolean(hw.liveEnabled)}
                    onClick={() =>
                      onUpdateLoop(selectedLoop.id, {
                        hardwareInput: { ...hw, liveEnabled: !hw.liveEnabled },
                      })
                    }
                    className={`w-full py-2 rounded-lg border font-mono text-[10.5px] cursor-pointer transition-colors ${
                      hw.liveEnabled
                        ? 'border-[#b08ef7] bg-[#2a213d] text-[#e5dafc]'
                        : 'border-[#2f392d] bg-[#1a2019] text-[#98a692] hover:text-white'
                    }`}
                  >
                    {hw.liveEnabled ? 'Live Beam Armed' : 'Arm Live Beam'}
                  </button>
                </div>
              );
            })()}

            {/* FX NODE CONTROLS */}
            {selectedLoop.kind === 'fx' && (() => {
              const fx = selectedLoop.fx ?? createDefaultFxData('reverb');
              const meta = getFxParamMeta(fx.fxType);
              const transposeSemi = Math.round((fx.param1 - 0.5) * 24);
              return (
                <div className="p-3.5 border-b border-[#262e24] space-y-3" data-testid="fx-inspector">
                  <div className="flex items-center justify-between font-mono text-[10px] text-[#8d9a87]">
                    <span className="flex items-center gap-1.5">
                      <SlidersHorizontal className="w-3 h-3" style={{ color: nodeColor }} />
                      Effect Processor
                    </span>
                    <span style={{ color: nodeColor }}>{fx.signalType}</span>
                  </div>

                  <div className="grid grid-cols-3 gap-1 bg-[#1a2019] p-1 rounded-lg border border-[#2a3328]">
                    {FX_TYPES.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        data-testid={`fx-type-${item.id}`}
                        aria-pressed={fx.fxType === item.id}
                        onClick={() => {
                          const fresh = createDefaultFxData(item.id);
                          onUpdateLoop(selectedLoop.id, {
                            fx: { ...fresh, mix: fx.mix },
                            color: getNodeVisualColor('continuous', 'fx', fresh.signalType),
                          });
                        }}
                        className={`py-1 px-1 rounded font-mono text-[9.5px] cursor-pointer transition-colors truncate ${
                          fx.fxType === item.id
                            ? item.group === 'midi'
                              ? 'bg-[#2f2242] text-[#d6b3fc] font-semibold'
                              : 'bg-[#362c18] text-[#f7cf79] font-semibold'
                            : 'text-[#8e9b88] hover:text-white'
                        }`}
                      >
                        {getFxLabel(item.id)}
                      </button>
                    ))}
                  </div>

                  <div className="space-y-2.5">
                    <div>
                      <div className="flex justify-between font-mono text-[10px] text-[#8d9a87] mb-1">
                        <span>Mix</span>
                        <span className="tabular-nums text-[#e6ede0]">{Math.round(fx.mix * 100)}%</span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.01}
                        value={fx.mix}
                        onChange={(e) =>
                          onUpdateLoop(selectedLoop.id, {
                            fx: { ...fx, mix: Number(e.target.value) },
                          })
                        }
                        className="loop-slider w-full"
                      />
                    </div>

                    <div>
                      <div className="flex justify-between font-mono text-[10px] text-[#8d9a87] mb-1">
                        <span>{meta.p1Label}</span>
                        <span className="tabular-nums text-[#e6ede0]">
                          {fx.fxType === 'midiTranspose'
                            ? `${transposeSemi >= 0 ? '+' : ''}${transposeSemi} st`
                            : `${Math.round(fx.param1 * 100)}%`}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.01}
                        value={fx.param1}
                        onChange={(e) =>
                          onUpdateLoop(selectedLoop.id, {
                            fx: { ...fx, param1: Number(e.target.value) },
                          })
                        }
                        className="loop-slider w-full"
                      />
                    </div>

                    {meta.p2Label && (
                      <div>
                        <div className="flex justify-between font-mono text-[10px] text-[#8d9a87] mb-1">
                          <span>{meta.p2Label}</span>
                          <span className="tabular-nums text-[#e6ede0]">{Math.round(fx.param2 * 100)}%</span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={1}
                          step={0.01}
                          value={fx.param2}
                          onChange={(e) =>
                            onUpdateLoop(selectedLoop.id, {
                              fx: { ...fx, param2: Number(e.target.value) },
                            })
                          }
                          className="loop-slider w-full"
                        />
                      </div>
                    )}
                  </div>

                  <p className="font-mono text-[9.5px] text-[#758270]">
                    Multiple nearby {fx.signalType} nodes automatically mix together inside this FX.
                  </p>
                </div>
              );
            })()}

            {selectedLoop.kind === 'signalToTrigger' && (() => {
              const cfg = normalizeSignalToTriggerData(selectedLoop.signalToTrigger);
              const updateCfg = (patch: Partial<typeof cfg>) => {
                onUpdateLoop(selectedLoop.id, {
                  signalToTrigger: { ...cfg, ...patch },
                });
              };
              const bands: Array<{ id: SignalEqBand; label: string }> = [
                { id: 'full', label: 'Full' },
                { id: 'low', label: 'Low' },
                { id: 'mid', label: 'Mid' },
                { id: 'high', label: 'High' },
                { id: 'bandpass', label: 'Band' },
              ];
              const dirs: Array<{ id: TriggerCrossingMode; label: string }> = [
                { id: 'rising', label: 'Rising' },
                { id: 'falling', label: 'Falling' },
                { id: 'both', label: 'Both' },
              ];
              const midiModes: Array<{ id: MidiNoteFilterMode; label: string }> = [
                { id: 'all', label: 'All Notes' },
                { id: 'note', label: 'Single Note' },
                { id: 'range', label: 'Note Range' },
              ];
              return (
                <div
                  data-testid="inspector-signal-to-trigger"
                  className="p-3.5 border-b border-[#262e24] space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-[10px] text-[#f97316] uppercase tracking-wider font-semibold">
                      Signal to Trigger
                    </span>
                    <span className="font-mono text-[9px] text-[#8d9a87]">
                      Audio / MIDI pass-through
                    </span>
                  </div>

                  {/* Audio Detection */}
                  <div className="space-y-2 p-2.5 rounded-lg bg-[#161b15] border border-[#283127]">
                    <span className="block font-mono text-[9.5px] text-[#c7d3c1] uppercase tracking-wider">
                      Audio Detection
                    </span>

                    <div>
                      <div className="flex justify-between font-mono text-[10px] text-[#8d9a87] mb-1">
                        <span>Threshold</span>
                        <span data-testid="s2t-threshold-value" className="tabular-nums text-[#e6ede0]">
                          {cfg.thresholdDb} dB
                        </span>
                      </div>
                      <input
                        type="range"
                        data-testid="s2t-threshold-slider"
                        min={-60}
                        max={0}
                        step={1}
                        value={cfg.thresholdDb}
                        onChange={(e) => updateCfg({ thresholdDb: Number(e.target.value) })}
                        className="loop-slider w-full"
                      />
                    </div>

                    <div>
                      <span className="block font-mono text-[10px] text-[#8d9a87] mb-1">Crossing</span>
                      <div className="grid grid-cols-3 gap-1 bg-[#121611] p-0.5 rounded border border-[#2a3328]">
                        {dirs.map((d) => (
                          <button
                            key={d.id}
                            type="button"
                            data-testid={`s2t-direction-${d.id}`}
                            aria-pressed={cfg.crossingMode === d.id}
                            onClick={() => updateCfg({ crossingMode: d.id })}
                            className={`py-1 rounded font-mono text-[9.5px] cursor-pointer transition-colors ${
                              cfg.crossingMode === d.id
                                ? 'bg-[#3b2414] text-[#fb923c] font-semibold'
                                : 'text-[#879481] hover:text-white'
                            }`}
                          >
                            {d.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <span className="block font-mono text-[10px] text-[#8d9a87] mb-1">Sidechain EQ Band</span>
                      <div className="grid grid-cols-5 gap-1 bg-[#121611] p-0.5 rounded border border-[#2a3328]">
                        {bands.map((b) => (
                          <button
                            key={b.id}
                            type="button"
                            data-testid={`s2t-eq-${b.id}`}
                            aria-pressed={cfg.eqBand === b.id}
                            onClick={() => updateCfg({ eqBand: b.id })}
                            className={`py-1 rounded font-mono text-[9px] cursor-pointer transition-colors ${
                              cfg.eqBand === b.id
                                ? 'bg-[#3b2414] text-[#fb923c] font-semibold'
                                : 'text-[#879481] hover:text-white'
                            }`}
                          >
                            {b.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {cfg.eqBand !== 'full' && (
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <div className="flex justify-between font-mono text-[9.5px] text-[#8d9a87] mb-0.5">
                            <span>Freq</span>
                            <span className="tabular-nums text-[#e6ede0]">{Math.round(cfg.eqFrequencyHz)} Hz</span>
                          </div>
                          <input
                            type="range"
                            data-testid="s2t-eq-freq-slider"
                            min={40}
                            max={12000}
                            step={10}
                            value={cfg.eqFrequencyHz}
                            onChange={(e) => updateCfg({ eqFrequencyHz: Number(e.target.value) })}
                            className="loop-slider w-full"
                          />
                        </div>
                        <div>
                          <div className="flex justify-between font-mono text-[9.5px] text-[#8d9a87] mb-0.5">
                            <span>Q</span>
                            <span className="tabular-nums text-[#e6ede0]">{cfg.eqQ.toFixed(1)}</span>
                          </div>
                          <input
                            type="range"
                            data-testid="s2t-eq-q-slider"
                            min={0.3}
                            max={8}
                            step={0.1}
                            value={cfg.eqQ}
                            onChange={(e) => updateCfg({ eqQ: Number(e.target.value) })}
                            className="loop-slider w-full"
                          />
                        </div>
                      </div>
                    )}

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <div className="flex justify-between font-mono text-[9.5px] text-[#8d9a87] mb-0.5">
                          <span>Hysteresis</span>
                          <span className="tabular-nums text-[#e6ede0]">{cfg.hysteresisDb} dB</span>
                        </div>
                        <input
                          type="range"
                          min={0.5}
                          max={12}
                          step={0.5}
                          value={cfg.hysteresisDb}
                          onChange={(e) => updateCfg({ hysteresisDb: Number(e.target.value) })}
                          className="loop-slider w-full"
                        />
                      </div>
                      <div>
                        <div className="flex justify-between font-mono text-[9.5px] text-[#8d9a87] mb-0.5">
                          <span>Debounce</span>
                          <span className="tabular-nums text-[#e6ede0]">{cfg.debounceMs} ms</span>
                        </div>
                        <input
                          type="range"
                          min={10}
                          max={500}
                          step={10}
                          value={cfg.debounceMs}
                          onChange={(e) => updateCfg({ debounceMs: Number(e.target.value) })}
                          className="loop-slider w-full"
                        />
                      </div>
                    </div>
                  </div>

                  {/* MIDI Detection */}
                  <div className="space-y-2 p-2.5 rounded-lg bg-[#161b15] border border-[#283127]">
                    <span className="block font-mono text-[9.5px] text-[#c7d3c1] uppercase tracking-wider">
                      MIDI Detection
                    </span>
                    <div className="grid grid-cols-3 gap-1 bg-[#121611] p-0.5 rounded border border-[#2a3328]">
                      {midiModes.map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          data-testid={`s2t-midi-mode-${m.id}`}
                          aria-pressed={cfg.midiNoteMode === m.id}
                          onClick={() => updateCfg({ midiNoteMode: m.id })}
                          className={`py-1 rounded font-mono text-[9px] cursor-pointer transition-colors ${
                            cfg.midiNoteMode === m.id
                              ? 'bg-[#2e243b] text-[#c9a6f7] font-semibold'
                              : 'text-[#879481] hover:text-white'
                          }`}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>

                    {cfg.midiNoteMode === 'note' && (
                      <div className="flex items-center justify-between font-mono text-[10px] text-[#8d9a87]">
                        <span>Note (0-127)</span>
                        <input
                          type="number"
                          data-testid="s2t-midi-note-input"
                          min={0}
                          max={127}
                          value={cfg.midiNote}
                          onChange={(e) => updateCfg({ midiNote: Math.max(0, Math.min(127, Number(e.target.value) || 0)) })}
                          className="w-16 px-2 py-0.5 rounded bg-[#121611] border border-[#2f392d] text-[#e6ede0] text-right"
                        />
                      </div>
                    )}

                    {cfg.midiNoteMode === 'range' && (
                      <div className="grid grid-cols-2 gap-2 font-mono text-[10px] text-[#8d9a87]">
                        <label className="flex items-center justify-between gap-1">
                          <span>Min</span>
                          <input
                            type="number"
                            data-testid="s2t-midi-min-input"
                            min={0}
                            max={127}
                            value={cfg.midiNoteMin}
                            onChange={(e) => updateCfg({ midiNoteMin: Math.max(0, Math.min(127, Number(e.target.value) || 0)) })}
                            className="w-14 px-1.5 py-0.5 rounded bg-[#121611] border border-[#2f392d] text-[#e6ede0] text-right"
                          />
                        </label>
                        <label className="flex items-center justify-between gap-1">
                          <span>Max</span>
                          <input
                            type="number"
                            data-testid="s2t-midi-max-input"
                            min={0}
                            max={127}
                            value={cfg.midiNoteMax}
                            onChange={(e) => updateCfg({ midiNoteMax: Math.max(0, Math.min(127, Number(e.target.value) || 0)) })}
                            className="w-14 px-1.5 py-0.5 rounded bg-[#121611] border border-[#2f392d] text-[#e6ede0] text-right"
                          />
                        </label>
                      </div>
                    )}

                    <div className="grid grid-cols-2 gap-2 font-mono text-[10px] text-[#8d9a87]">
                      <label className="flex items-center justify-between gap-1">
                        <span>Vel Min</span>
                        <input
                          type="number"
                          data-testid="s2t-vel-min-input"
                          min={0}
                          max={127}
                          value={cfg.midiVelocityMin}
                          onChange={(e) => updateCfg({ midiVelocityMin: Math.max(0, Math.min(127, Number(e.target.value) || 0)) })}
                          className="w-14 px-1.5 py-0.5 rounded bg-[#121611] border border-[#2f392d] text-[#e6ede0] text-right"
                        />
                      </label>
                      <label className="flex items-center justify-between gap-1">
                        <span>Vel Max</span>
                        <input
                          type="number"
                          data-testid="s2t-vel-max-input"
                          min={0}
                          max={127}
                          value={cfg.midiVelocityMax}
                          onChange={(e) => updateCfg({ midiVelocityMax: Math.max(0, Math.min(127, Number(e.target.value) || 0)) })}
                          className="w-14 px-1.5 py-0.5 rounded bg-[#121611] border border-[#2f392d] text-[#e6ede0] text-right"
                        />
                      </label>
                    </div>
                  </div>

                  <p className="font-mono text-[9.5px] text-[#758270]">
                    Drag the bottom trigger handle onto empty space to spawn a loop, or onto any loop or non-loop node to connect.
                  </p>
                </div>
              );
            })()}

            {selectedLoop.kind === 'button' && (() => {
              const cfg = normalizeButtonData(selectedLoop.button);
              const isLearningThis = midiLearnButtonNodeId === selectedLoop.id;
              const midiInputPorts = hardwareIoEngine.getMidiPorts().filter((p) => p.direction === 'input' || (p.direction as string) === 'in');
              const updateBtn = (patch: Partial<typeof cfg>) => {
                onUpdateLoop(selectedLoop.id, {
                  button: { ...cfg, ...patch },
                });
              };
              return (
                <div
                  data-testid="inspector-button-node"
                  className="p-3.5 border-b border-[#262e24] space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-[10px] text-[#f43f5e] uppercase tracking-wider font-semibold">
                      MIDI Trigger Button
                    </span>
                    <span className="font-mono text-[9.5px] text-[#fda4af] tabular-nums">
                      {formatMidiNoteName(cfg.midiNote)} (#{cfg.midiNote})
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      data-testid="button-fire-trigger"
                      disabled={selectedLoop.enabled === false}
                      onClick={() => onFireButtonTrigger?.(selectedLoop.id)}
                      className="py-1.5 px-2 rounded-lg border border-[#f43f5e] bg-[#3b1520] hover:bg-[#4c1b29] disabled:opacity-45 font-mono text-[10px] font-semibold text-[#ffe4e6] cursor-pointer transition-colors"
                    >
                      Trigger Now
                    </button>
                    <button
                      type="button"
                      data-testid="button-midi-learn"
                      aria-pressed={isLearningThis}
                      onClick={() => onToggleButtonMidiLearn?.(selectedLoop.id)}
                      className={`py-1.5 px-2 rounded-lg border font-mono text-[10px] font-semibold cursor-pointer transition-colors ${
                        isLearningThis
                          ? 'border-[#facc15] bg-[#3b3010] text-[#fef08a] animate-pulse'
                          : 'border-[#3a2835] bg-[#1e1820] text-[#d9c8fc] hover:border-[#b08ef7]'
                      }`}
                    >
                      {isLearningThis ? 'Listening…' : 'MIDI Learn'}
                    </button>
                  </div>

                  <div className="space-y-2 p-2.5 rounded-lg bg-[#161b15] border border-[#283127]">
                    <div>
                      <label className="block font-mono text-[10px] text-[#8d9a87] mb-1">
                        MIDI Device
                      </label>
                      <select
                        data-testid="button-midi-device-select"
                        aria-label="Linked MIDI device"
                        value={cfg.midiDeviceId ?? ''}
                        onChange={(e) => {
                          const id = e.target.value || null;
                          const port = midiInputPorts.find((p) => p.id === id);
                          updateBtn({
                            midiDeviceId: id,
                            midiDeviceName: port?.name ?? null,
                          });
                        }}
                        className="w-full bg-[#121611] border border-[#2f392d] rounded-md px-2 py-1.5 text-[10.5px] font-mono text-[#e2eadb] focus:outline-none focus:border-[#f43f5e] cursor-pointer"
                      >
                        <option value="">Any MIDI Device</option>
                        {cfg.midiDeviceId && !midiInputPorts.some((p) => p.id === cfg.midiDeviceId) && (
                          <option value={cfg.midiDeviceId}>
                            {cfg.midiDeviceName || cfg.midiDeviceId} (offline)
                          </option>
                        )}
                        {midiInputPorts.map((port) => (
                          <option key={port.id} value={port.id}>
                            {port.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="grid grid-cols-2 gap-2 font-mono text-[10px] text-[#8d9a87]">
                      <label className="flex flex-col gap-1">
                        <span>MIDI Note ({formatMidiNoteName(cfg.midiNote)})</span>
                        <input
                          type="number"
                          data-testid="button-midi-note-input"
                          min={0}
                          max={127}
                          value={cfg.midiNote}
                          onChange={(e) =>
                            updateBtn({ midiNote: Math.max(0, Math.min(127, Number(e.target.value) || 0)) })
                          }
                          className="w-full px-2 py-1 rounded bg-[#121611] border border-[#2f392d] text-[#e6ede0] text-right"
                        />
                      </label>
                      <label className="flex flex-col gap-1">
                        <span>Channel</span>
                        <select
                          data-testid="button-midi-channel-select"
                          aria-label="MIDI channel"
                          value={cfg.midiChannel}
                          onChange={(e) => updateBtn({ midiChannel: Math.max(0, Math.min(16, Number(e.target.value) || 0)) })}
                          className="w-full bg-[#121611] border border-[#2f392d] rounded px-2 py-1 text-[10.5px] font-mono text-[#e2eadb] cursor-pointer"
                        >
                          <option value={0}>Any (Omni)</option>
                          {Array.from({ length: 16 }, (_, idx) => idx + 1).map((ch) => (
                            <option key={ch} value={ch}>
                              Ch {ch}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>
                  </div>

                  <p className="font-mono text-[9.5px] text-[#758270]">
                    Fires its trigger wire immediately when the linked MIDI note is triggered (or when clicked). Drag the bottom handle to connect to any loop or non-loop node.
                  </p>
                </div>
              );
            })()}

            {renderProximityBeamsList()}
          </>
        ) : (
          <>
            {/* Loop Content Type (empty, trigger, audio, midi, curve) */}
            <div className="p-3.5 border-b border-[#262e24] space-y-2.5">
              <div className="grid grid-cols-5 gap-1 bg-[#1a2019] p-1 rounded-lg border border-[#2a3328]">
                <button
                  type="button"
                  data-testid="kind-empty-btn"
                  aria-label="Empty loop"
                  aria-pressed={selectedLoop.kind === 'empty'}
                  onClick={() => handleChangeKind('empty')}
                  {...bindHover('Empty loop')}
                  className={`h-7 rounded flex items-center justify-center cursor-pointer transition-colors ${
                    selectedLoop.kind === 'empty' ? 'bg-[#283127] text-[#dce6d3]' : 'text-[#7e8b78] hover:text-white'
                  }`}
                >
                  <Circle className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  data-testid="kind-trigger-btn"
                  aria-label="Trigger loop"
                  aria-pressed={selectedLoop.kind === 'trigger'}
                  onClick={() => handleChangeKind('trigger')}
                  {...bindHover('Trigger loop')}
                  className={`h-7 rounded flex items-center justify-center cursor-pointer transition-colors ${
                    selectedLoop.kind === 'trigger' ? 'bg-[#283522] text-[#b7ef70]' : 'text-[#8e9b88] hover:text-white'
                  }`}
                >
                  <CircleDot className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  data-testid="kind-audio-btn"
                  aria-label="Audio loop"
                  aria-pressed={selectedLoop.kind === 'audio'}
                  onClick={() => handleChangeKind('audio')}
                  {...bindHover('Audio loop')}
                  className={`h-7 rounded flex items-center justify-center cursor-pointer transition-colors ${
                    selectedLoop.kind === 'audio' ? 'bg-[#1d343a] text-[#7bd3e8]' : 'text-[#8e9b88] hover:text-white'
                  }`}
                >
                  <AudioWaveform className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  data-testid="kind-midi-btn"
                  aria-label="MIDI loop"
                  aria-pressed={selectedLoop.kind === 'midi'}
                  onClick={() => handleChangeKind('midi')}
                  {...bindHover('MIDI loop')}
                  className={`h-7 rounded flex items-center justify-center cursor-pointer transition-colors ${
                    selectedLoop.kind === 'midi' ? 'bg-[#2e243b] text-[#c9a6f7]' : 'text-[#8e9b88] hover:text-white'
                  }`}
                >
                  <Music className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  data-testid="kind-curve-btn"
                  aria-label="Curve loop"
                  aria-pressed={selectedLoop.kind === 'curve'}
                  onClick={() => handleChangeKind('curve')}
                  {...bindHover('Curve loop (0–1 XY)')}
                  className={`h-7 rounded flex items-center justify-center cursor-pointer transition-colors ${
                    selectedLoop.kind === 'curve' ? 'bg-[#38271b] text-[#f2a66d]' : 'text-[#8e9b88] hover:text-white'
                  }`}
                >
                  <Spline className="w-3.5 h-3.5" />
                </button>
              </div>

              {/* Base Category (Non-waiting / Waiting), Retrigger toggle & Mute */}
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1 bg-[#1a2019] p-1 rounded-lg border border-[#2a3328]">
                  <button
                    type="button"
                    data-testid="mode-continuous-btn"
                    aria-label="Non-waiting mode"
                    aria-pressed={selectedLoop.mode === 'continuous'}
                    onClick={() => onUpdateLoop(selectedLoop.id, { mode: 'continuous' })}
                    {...bindHover('Non-waiting')}
                    className={`w-8 h-7 rounded flex items-center justify-center cursor-pointer transition-colors ${
                      selectedLoop.mode === 'continuous' ? 'bg-[#263520] text-[#b7ef70]' : 'text-[#8e9b88] hover:text-white'
                    }`}
                  >
                    <Repeat className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    data-testid="mode-waiting-btn"
                    aria-label="Waiting mode"
                    aria-pressed={selectedLoop.mode === 'waiting'}
                    onClick={() => onUpdateLoop(selectedLoop.id, { mode: 'waiting' })}
                    {...bindHover('Waiting')}
                    className={`w-8 h-7 rounded flex items-center justify-center cursor-pointer transition-colors ${
                      selectedLoop.mode === 'waiting' ? 'bg-[#362d1a] text-[#f0c96d]' : 'text-[#8e9b88] hover:text-white'
                    }`}
                  >
                    <Hourglass className="w-3.5 h-3.5" />
                  </button>
                </div>

                <button
                  type="button"
                  data-testid="retrigger-toggle-btn"
                  aria-label={retriggerOn ? 'Retrigger on trigger enabled' : 'Retrigger on trigger disabled'}
                  aria-pressed={retriggerOn}
                  onClick={() => onUpdateLoop(selectedLoop.id, { retriggerOnTrigger: !retriggerOn })}
                  {...bindHover(retriggerOn ? 'Retrigger ON (restarts when triggered)' : 'Retrigger OFF (ignores trigger while running)')}
                  className={`flex-1 h-9 rounded-lg border px-2.5 flex items-center justify-center gap-1.5 font-mono text-[10px] cursor-pointer transition-colors ${
                    retriggerOn
                      ? 'border-[#506a3f] bg-[#212c1d] text-[#b7ef70]'
                      : 'border-[#2f392d] bg-[#1a2019] text-[#8d9a87] hover:text-white'
                  }`}
                >
                  <RotateCcw className="w-3 h-3 shrink-0" />
                  <span>{retriggerOn ? 'Retrigger' : 'No retrig'}</span>
                </button>

              </div>
            </div>

            {/* Duration (also serves as the retrospective recording buffer length for data loops) */}
            <div className="p-3.5 border-b border-[#262e24] space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-[10px] text-[#8d9a87]">
                  {isDataLoop ? 'Duration · Buffer' : 'Duration'}
                </span>
                <div className="flex bg-[#1a2019] border border-[#2d362b] rounded-md p-0.5">
                  {(['beats', 'bars', 'time'] as DurationUnit[]).map((u) => (
                    <button
                      key={u}
                      type="button"
                      data-testid={`duration-unit-${u}`}
                      onClick={() => switchDurationUnit(u)}
                      {...bindHover(u === 'time' ? 'Hours : Minutes : Seconds' : u === 'bars' ? 'Bars' : 'Beats')}
                      className={`px-2 py-0.5 rounded text-[10px] font-mono cursor-pointer transition-colors ${
                        durationUnit === u ? 'bg-[#283522] text-[#b7ef70]' : 'text-[#8e9b88] hover:text-white'
                      }`}
                    >
                      {u}
                    </button>
                  ))}
                </div>
              </div>

              {durationUnit === 'time' ? (
                <div className="grid grid-cols-3 gap-1.5">
                  <label className="flex flex-col gap-0.5">
                    <span className="font-mono text-[9px] text-[#7c8976]">hr</span>
                    <input
                      type="number"
                      data-testid="duration-hours-input"
                      min="0"
                      max="24"
                      value={hoursDraft}
                      onChange={(e) => setHoursDraft(e.target.value)}
                      onBlur={() => commitTimeDuration(hoursDraft, minsDraft, secsDraft)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') commitTimeDuration(hoursDraft, minsDraft, secsDraft);
                      }}
                      className="bg-[#1b221a] border border-[#2f392d] rounded px-2 py-1 text-xs font-mono tabular-nums text-[#e6ede0] focus:outline-none focus:border-[#b7ef70]"
                    />
                  </label>
                  <label className="flex flex-col gap-0.5">
                    <span className="font-mono text-[9px] text-[#7c8976]">min</span>
                    <input
                      type="number"
                      data-testid="duration-minutes-input"
                      min="0"
                      max="59"
                      value={minsDraft}
                      onChange={(e) => setMinsDraft(e.target.value)}
                      onBlur={() => commitTimeDuration(hoursDraft, minsDraft, secsDraft)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') commitTimeDuration(hoursDraft, minsDraft, secsDraft);
                      }}
                      className="bg-[#1b221a] border border-[#2f392d] rounded px-2 py-1 text-xs font-mono tabular-nums text-[#e6ede0] focus:outline-none focus:border-[#b7ef70]"
                    />
                  </label>
                  <label className="flex flex-col gap-0.5">
                    <span className="font-mono text-[9px] text-[#7c8976]">sec</span>
                    <input
                      type="number"
                      data-testid="duration-seconds-input"
                      step="any"
                      min="0"
                      max="59.99"
                      value={secsDraft}
                      onChange={(e) => setSecsDraft(e.target.value)}
                      onBlur={() => commitTimeDuration(hoursDraft, minsDraft, secsDraft)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') commitTimeDuration(hoursDraft, minsDraft, secsDraft);
                      }}
                      className="bg-[#1b221a] border border-[#2f392d] rounded px-2 py-1 text-xs font-mono tabular-nums text-[#e6ede0] focus:outline-none focus:border-[#b7ef70]"
                    />
                  </label>
                </div>
              ) : (
                <input
                  data-testid="duration-input"
                  aria-label={`Duration in ${durationUnit}`}
                  type="number"
                  step="any"
                  min="0.0625"
                  max="4096"
                  value={musicalDraft}
                  onChange={(e) => setMusicalDraft(e.target.value)}
                  onBlur={(e) => commitMusicalDuration(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') commitMusicalDuration((e.target as HTMLInputElement).value);
                  }}
                  className="w-full bg-[#1b221a] border border-[#2f392d] rounded-md px-2.5 py-1.5 text-xs font-mono tabular-nums text-[#e6ede0] focus:outline-none focus:border-[#b7ef70]"
                />
              )}

              <div className="flex items-center justify-between font-mono text-[10px] tabular-nums text-[#818f7a]">
                <span>{formatDurationCompact(effectiveBeats, 'musical')}</span>
                <span>{formatTimeClock(effectiveSec)}</span>
              </div>
            </div>

            {/* Universal Asset Library Browser Button for Audio, MIDI & Curve */}
            {isDataLoop && onOpenAssetBrowser && (
              <div className="px-3.5 py-2.5 border-b border-[#262e24]">
                <button
                  type="button"
                  data-testid="inspector-browse-library-btn"
                  onClick={() => onOpenAssetBrowser(selectedLoop.id)}
                  className="w-full h-8 rounded-lg border border-[#3e5038] bg-[#1d271b] hover:bg-[#253322] hover:border-[#628554] text-[#d6f5b0] font-mono text-[11px] flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                >
                  <Library className="w-3.5 h-3.5" />
                  <span>Browse Library</span>
                </button>
              </div>
            )}

            {/* Node-specific Data Editors */}
            {selectedLoop.kind === 'audio' && (
              <AudioLoopEditor
                folderName={folderName}
                loop={selectedLoop}
                bpm={bpm}
                onUpdateLoop={onUpdateLoop}
              />
            )}

            {selectedLoop.kind === 'midi' && (
              <MidiLoopEditor
                folderName={folderName}
                loop={selectedLoop}
                bpm={bpm}
                onUpdateLoop={onUpdateLoop}
              />
            )}

            {selectedLoop.kind === 'curve' && (
              <CurveLoopEditor
                loop={selectedLoop}
                onUpdateLoop={onUpdateLoop}
              />
            )}

            {/* Read-only Proximity Beams for data loops */}
            {isDataLoop && renderProximityBeamsList()}

            {/* Waiting Node: Attached Child Branches List */}
            {selectedLoop.mode === 'waiting' && directChildren.length > 0 && (
              <div className="p-3.5 border-b border-[#262e24] space-y-1.5">
                <span className="block font-mono text-[10px] text-[#f0c96d]">
                  Sequence ({directChildren.length})
                </span>
                <div className="space-y-1">
                  {directChildren.map((child) => (
                    <button
                      key={child.id}
                      type="button"
                      onClick={() => onFocusLoop(child.id)}
                      {...bindHover(`Focus ${child.name}`)}
                      className="w-full px-2.5 py-1.5 rounded-md bg-[#1b2019] border border-[#2b3328] hover:border-[#55614a] flex items-center justify-between gap-2 text-left cursor-pointer"
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <span className="font-mono text-[10px] text-[#7f8c79] tabular-nums">
                          pt {(child.parentPointIndex ?? 0) + 1}
                        </span>
                        <span className="text-xs text-[#e6ede0] truncate">{child.name}</span>
                      </span>
                      <span className="font-mono text-[10px] text-[#9aa894] tabular-nums shrink-0">
                        {formatDurationCompact(
                          getEffectiveDurationBeats(child, bpm),
                          child.durationMode,
                          getEffectiveDurationSeconds(child, bpm),
                        )}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Divisions & Step Triggers (circumference handles remain available for all loops) */}
            <div className="p-3.5 border-b border-[#262e24] space-y-2.5">
              <div className="flex items-center justify-between">
                <label htmlFor="divisions-input" className="font-mono text-[10px] text-[#8d9a87]">
                  Divisions
                </label>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    aria-label="Decrease divisions"
                    disabled={selectedLoop.numPoints <= 1}
                    onClick={() => onResizePoints(selectedLoop.id, selectedLoop.numPoints - 1)}
                    {...bindHover('Decrease divisions')}
                    className="w-6 h-6 rounded bg-[#1d241c] border border-[#2e382c] flex items-center justify-center text-[#b7ef70] hover:bg-[#2a3525] disabled:opacity-30 cursor-pointer"
                  >
                    <Minus className="w-3 h-3" />
                  </button>
                  <input
                    id="divisions-input"
                    data-testid="divisions-input"
                    type="number"
                    min="1"
                    max={MAX_DIVISIONS}
                    value={divisionsDraft}
                    onChange={(e) => setDivisionsDraft(e.target.value)}
                    onBlur={(e) => commitDivisions(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') commitDivisions((e.target as HTMLInputElement).value);
                    }}
                    className="w-11 bg-[#1b221a] border border-[#2f392d] rounded px-1 py-0.5 text-center font-mono text-xs tabular-nums text-[#e8efe2] focus:outline-none focus:border-[#b7ef70]"
                  />
                  <button
                    type="button"
                    aria-label="Increase divisions"
                    disabled={selectedLoop.numPoints >= MAX_DIVISIONS}
                    onClick={() => onResizePoints(selectedLoop.id, selectedLoop.numPoints + 1)}
                    {...bindHover('Increase divisions')}
                    className="w-6 h-6 rounded bg-[#1d241c] border border-[#2e382c] flex items-center justify-center text-[#b7ef70] hover:bg-[#2a3525] disabled:opacity-30 cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-6 gap-1">
                {RESOLUTION_PRESETS.map((res) => (
                  <button
                    key={res}
                    type="button"
                    onClick={() => onResizePoints(selectedLoop.id, res)}
                    {...bindHover(`${res} divisions`)}
                    className={`py-1 rounded text-[10px] font-mono tabular-nums cursor-pointer border ${
                      selectedLoop.numPoints === res
                        ? 'bg-[#283522] text-[#b7ef70] border-[#567443]'
                        : 'bg-[#1a2019] text-[#98a492] border-[#293227] hover:text-white'
                    }`}
                  >
                    {res}
                  </button>
                ))}
              </div>

              {selectedLoop.kind === 'trigger' && (
                <div className="grid grid-cols-8 gap-1 max-h-32 overflow-y-auto pr-0.5 pt-1">
                  {selectedLoop.activePoints.map((isActive, idx) => {
                    const hasChild = directChildren.some((c) => c.parentPointIndex === idx);
                    return (
                      <button
                        key={idx}
                        type="button"
                        aria-label={`Step ${idx + 1} ${isActive ? 'active' : 'inactive'}`}
                        aria-pressed={isActive}
                        onClick={() => onTogglePoint(selectedLoop.id, idx)}
                        {...bindHover(`Step ${idx + 1}${hasChild ? ' (child)' : ''}`)}
                        className={`relative h-6 rounded font-mono text-[9px] tabular-nums cursor-pointer border ${
                          isActive
                            ? 'text-[#141c10] font-semibold border-transparent'
                            : 'bg-[#1a2019] text-[#8d9987] border-[#2b3429] hover:border-[#4c5e44]'
                        }`}
                        style={isActive ? { backgroundColor: nodeColor } : undefined}
                      >
                        {idx + 1}
                        {hasChild && (
                          <span
                            className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-[#f0c96d] border border-[#151a14]"
                            aria-hidden="true"
                          />
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </>
        )}

        {/* Performance: Crossfader Group, Solo-Safe & Follow Action */}
        <div className="p-3.5 border-b border-[#262e24] space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-[10px] text-[#8d9a87]">Crossfader</span>
            <div className="flex items-center gap-1 bg-[#1a2019] p-0.5 rounded border border-[#2a3328]">
              {(['none', 'A', 'B'] as CrossfadeGroup[]).map((grp) => (
                <button
                  key={grp}
                  type="button"
                  data-testid={`crossfade-group-${grp}`}
                  aria-pressed={(selectedLoop.crossfadeGroup ?? 'none') === grp}
                  onClick={() => onUpdateLoop(selectedLoop.id, { crossfadeGroup: grp })}
                  className={`px-2 py-0.5 rounded font-mono text-[9.5px] cursor-pointer ${
                    (selectedLoop.crossfadeGroup ?? 'none') === grp
                      ? grp === 'A'
                        ? 'bg-[#1a343b] text-[#7bd3e8] font-semibold'
                        : grp === 'B'
                          ? 'bg-[#362617] text-[#f2a66d] font-semibold'
                          : 'bg-[#2a3428] text-[#e6ede0]'
                      : 'text-[#879481] hover:text-white'
                  }`}
                >
                  {grp === 'none' ? 'Off' : grp}
                </button>
              ))}
            </div>
          </div>

          {/* Spatial Stereo / Mono I/O Configuration (no pan knobs) */}
          {(selectedLoop.kind === 'audio' ||
            selectedLoop.kind === 'audioInput' ||
            selectedLoop.kind === 'masterOut' ||
            selectedLoop.kind === 'signalToTrigger' ||
            (selectedLoop.kind === 'fx' && selectedLoop.fx?.signalType === 'audio')) && (
            <div className="flex items-center justify-between gap-2 pt-1 border-t border-[#222a21]">
              <span className="font-mono text-[10px] text-[#8d9a87]">Spatial I/O</span>
              <div className="flex items-center gap-1 bg-[#1a2019] p-0.5 rounded border border-[#2a3328]">
                {(['mono', 'stereo'] as NodeIoChannels[]).map((mode) => {
                  const activeMode: NodeIoChannels =
                    selectedLoop.ioChannels ?? (selectedLoop.kind === 'masterOut' ? 'stereo' : 'mono');
                  return (
                    <button
                      key={mode}
                      type="button"
                      data-testid={`inspector-io-${mode}-btn`}
                      aria-pressed={activeMode === mode}
                      onClick={() => onUpdateLoop(selectedLoop.id, { ioChannels: mode })}
                      className={`px-2 py-0.5 rounded font-mono text-[9.5px] uppercase cursor-pointer ${
                        activeMode === mode
                          ? 'bg-[#1d343a] text-[#7bd3e8] font-semibold'
                          : 'text-[#879481] hover:text-white'
                      }`}
                    >
                      {mode}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Universal Trigger Connections (outgoing & incoming) */}
          {(() => {
            const allWires = mergeTriggerConnections(loops, triggerConnections);
            const outgoing = allWires.filter((w) => w.fromLoopId === selectedLoop.id);
            const incoming = allWires.filter((w) => w.toLoopId === selectedLoop.id);
            if (outgoing.length === 0 && incoming.length === 0) return null;
            return (
              <div
                data-testid="inspector-trigger-connections"
                className="space-y-1.5 pt-2 border-t border-[#222a21]"
              >
                <span className="block font-mono text-[10px] text-[#f0c96d]">
                  Trigger Wires ({outgoing.length} out · {incoming.length} in)
                </span>
                {outgoing.map((w) => {
                  const target = loops.find((l) => l.id === w.toLoopId);
                  return (
                    <div
                      key={w.id}
                      data-testid={`trigger-wire-out-${w.toLoopId}`}
                      className="flex items-center justify-between gap-1.5 px-2 py-1 rounded bg-[#181e17] border border-[#2a3328] font-mono text-[9.5px]"
                    >
                      <button
                        type="button"
                        onClick={() => onFocusLoop(w.toLoopId)}
                        className="truncate text-[#d9e5d3] hover:text-[#b7ef70] text-left cursor-pointer"
                      >
                        {w.fromPointIndex === null ? (selectedLoop.kind === 'button' ? 'BTN' : 'S2T') : `P${w.fromPointIndex + 1}`} → {target?.name ?? w.toLoopId}
                      </button>
                      {onRemoveTriggerConnection && !w.id.startsWith('legacy-') && (
                        <button
                          type="button"
                          onClick={() => onRemoveTriggerConnection(w.id)}
                          className="text-[#8e9b88] hover:text-[#ff8e92] cursor-pointer px-1"
                          title="Remove trigger wire"
                        >
                          ×
                        </button>
                      )}
                    </div>
                  );
                })}
                {incoming.map((w) => {
                  const src = loops.find((l) => l.id === w.fromLoopId);
                  return (
                    <div
                      key={`in-${w.id}`}
                      className="flex items-center justify-between gap-1.5 px-2 py-1 rounded bg-[#141914] border border-[#232b22] font-mono text-[9.5px] text-[#8d9a87]"
                    >
                      <button
                        type="button"
                        onClick={() => onFocusLoop(w.fromLoopId)}
                        className="truncate hover:text-white text-left cursor-pointer"
                      >
                        ← {src?.name ?? w.fromLoopId} ({w.fromPointIndex === null ? 'S2T' : `P${w.fromPointIndex + 1}`})
                      </button>
                    </div>
                  );
                })}
              </div>
            );
          })()}

          {!nonLoop && isRoot && (
            <div className="space-y-1.5 pt-1 border-t border-[#222a21]">
              <div className="flex items-center justify-between font-mono text-[10px] text-[#8d9a87]">
                <span>Follow action</span>
                {(selectedLoop.followAction?.action ?? 'none') !== 'none' && (
                  <label className="flex items-center gap-1 text-[9.5px]">
                    <span>after</span>
                    <input
                      type="number"
                      min={1}
                      max={64}
                      aria-label="Follow action bars"
                      value={selectedLoop.followAction?.bars ?? 4}
                      onChange={(e) =>
                        onUpdateLoop(selectedLoop.id, {
                          followAction: {
                            action: selectedLoop.followAction?.action ?? 'stop',
                            bars: Math.max(1, Math.min(64, Math.round(Number(e.target.value) || 4))),
                          },
                        })
                      }
                      className="w-10 bg-[#1a2019] border border-[#2f392d] rounded px-1 py-0.5 text-center font-mono text-[10px] tabular-nums text-[#e6ede0]"
                    />
                    <span>bars</span>
                  </label>
                )}
              </div>
              <select
                data-testid="follow-action-select"
                aria-label="Follow action"
                value={selectedLoop.followAction?.action ?? 'none'}
                onChange={(e) =>
                  onUpdateLoop(selectedLoop.id, {
                    followAction: {
                      action: e.target.value as FollowActionType,
                      bars: selectedLoop.followAction?.bars ?? 4,
                    },
                  })
                }
                className="w-full bg-[#1b221a] border border-[#2f392d] rounded-md px-2 py-1 text-[10.5px] font-mono text-[#e2eadb] focus:outline-none focus:border-[#b7ef70] cursor-pointer"
              >
                <option value="none">None (loop continuously)</option>
                <option value="stop">Stop after N bars</option>
                <option value="playNext">Play next root loop</option>
                <option value="randomScene">Launch random scene</option>
              </select>
            </div>
          )}
        </div>

        {/* Canonical Output Gain slider — synced 1:1 with canvas node radius */}
        <div className="p-3.5 space-y-2" data-testid="gain-readout">
          <div className="flex items-center justify-between font-mono text-[10px] text-[#8d9a87]">
            <span>Output Gain</span>
            <span className="tabular-nums text-[#e6ede0]" data-testid="gain-percent-value">
              {Math.round(selectedLoop.volume * 100)}%
            </span>
          </div>
          <input
            type="range"
            data-testid="inspector-gain-slider"
            aria-label="Output gain"
            min={0}
            max={1}
            step={0.01}
            value={Math.max(0, Math.min(1, selectedLoop.volume))}
            onChange={(e) => {
              const vol = Math.max(0, Math.min(1, Number(e.target.value)));
              const bounds = getNodeRadiusBounds(selectedLoop);
              const nextRadius = Math.round(gainToRadius(vol, bounds) * 10) / 10;
              onUpdateLoop(selectedLoop.id, {
                volume: vol,
                radius: nextRadius,
                ...(selectedLoop.parentId === null && !nonLoop ? { refRadius: nextRadius } : {}),
              });
            }}
            className="loop-slider w-full"
          />
          <p className="font-mono text-[9.5px] text-[#758270]">
            Synced with node size · r {Math.round(selectedLoop.radius)}
          </p>
        </div>
      </div>

      {/* Pinned icon-only child spawn (loop nodes only), duplicate & delete actions */}
      <div className="shrink-0 p-3 border-t border-[#262e24] bg-[#151a14] flex items-center justify-between gap-1.5">
        {!nonLoop ? (
          <div className="flex items-center gap-1">
            <button
              type="button"
              data-testid="add-empty-child-btn"
              aria-label="Add empty child"
              onClick={() => onAddChild(selectedLoop.id, 'continuous', 'empty')}
              {...bindHover('Add empty loop')}
              className="w-7 h-7 rounded-md bg-[#242b23] border border-[#424f3e] text-[#dce6d3] hover:bg-[#2d362b] flex items-center justify-center cursor-pointer"
            >
              <Circle className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              aria-label="Add trigger child"
              onClick={() => onAddChild(selectedLoop.id, 'continuous', 'trigger')}
              {...bindHover('Add trigger loop')}
              className="w-7 h-7 rounded-md bg-[#b7ef70] text-[#151f10] hover:bg-[#c8f78b] flex items-center justify-center cursor-pointer"
            >
              <GitBranch className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              aria-label="Add waiting child"
              onClick={() => onAddChild(selectedLoop.id, 'waiting', 'empty')}
              {...bindHover('Add waiting loop')}
              className="w-7 h-7 rounded-md bg-[#332a17] border border-[#725f31] text-[#f0c96d] hover:bg-[#3f341d] flex items-center justify-center cursor-pointer"
            >
              <Hourglass className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              aria-label="Add audio child"
              onClick={() => onAddChild(selectedLoop.id, 'continuous', 'audio')}
              {...bindHover('Add audio loop')}
              className="w-7 h-7 rounded-md bg-[#192c31] border border-[#3c6975] text-[#7bd3e8] hover:bg-[#213b41] flex items-center justify-center cursor-pointer"
            >
              <AudioWaveform className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              aria-label="Add MIDI child"
              onClick={() => onAddChild(selectedLoop.id, 'continuous', 'midi')}
              {...bindHover('Add MIDI loop')}
              className="w-7 h-7 rounded-md bg-[#281f34] border border-[#5d467d] text-[#c9a6f7] hover:bg-[#352844] flex items-center justify-center cursor-pointer"
            >
              <Music className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              aria-label="Add curve child"
              onClick={() => onAddChild(selectedLoop.id, 'continuous', 'curve')}
              {...bindHover('Add curve loop')}
              className="w-7 h-7 rounded-md bg-[#332318] border border-[#754f34] text-[#f2a66d] hover:bg-[#3f2c1e] flex items-center justify-center cursor-pointer"
            >
              <Spline className="w-3.5 h-3.5" />
            </button>
          </div>
        ) : (
          <span className="font-mono text-[9.5px] text-[#768471]">
            Proximity routing active
          </span>
        )}

        <div className="flex items-center gap-1 shrink-0">
          {onDuplicateNode && (
            <button
              type="button"
              data-testid="inspector-duplicate-btn"
              aria-label={`Duplicate ${selectedLoop.name}`}
              onClick={() => onDuplicateNode(selectedLoop.id)}
              {...bindHover(`Duplicate ${selectedLoop.name} (Ctrl/Cmd+D)`)}
              className="w-7 h-7 rounded-md border border-[#2f392d] text-[#b4c2ae] hover:text-[#b7ef70] hover:border-[#4f6940] flex items-center justify-center cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5" />
            </button>
          )}
          {canDeleteLoop && (
            <button
              type="button"
              data-testid="inspector-delete-btn"
              aria-label={`Delete ${selectedLoop.name}`}
              onClick={() => onDeleteBranch(selectedLoop.id)}
              {...bindHover(`Delete ${selectedLoop.name}${directChildren.length > 0 ? ' & children' : ''}`)}
              className="w-7 h-7 rounded-md border border-[#493631] text-[#d59684] hover:bg-[#2c1f1c] flex items-center justify-center cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>
    </aside>
  );
};
