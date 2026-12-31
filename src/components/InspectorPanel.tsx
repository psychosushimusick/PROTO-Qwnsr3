import React, { useState, useEffect } from 'react';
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
  Link2,
  Library,
  Sliders,
} from 'lucide-react';
import type { DataConnection, DurationUnit, LoopKind, LoopMode, LoopNode } from '../types/loop';
import type { HardwareIoState, LibraryClipKind } from '../types/hardware';
import { hardwareIoEngine } from '../audio/hardwareIoEngine';
import { buildAudioBusChannelLabel } from '../audio/hardwareIoLogic';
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
import { AudioLoopEditor } from './AudioLoopEditor';
import { MidiLoopEditor } from './MidiLoopEditor';
import { CurveLoopEditor } from './CurveLoopEditor';
import { useHoverLabel } from './HoverLabelContext';

interface InspectorPanelProps {
  folderName: string;
  bpm: number;
  loops: LoopNode[];
  dataConnections: DataConnection[];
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
  onFocusLoop: (loopId: string) => void;
  onDeleteBranch: (loopId: string) => void;
  onToggleRootPlay: (rootId: string) => void;
  onToggleAudition: (loopId: string) => void;
  onAddDataConnection: (fromLoopId: string, toLoopId: string) => void;
  onRemoveDataConnection: (connectionId: string) => void;
  onOpenLibrary?: (kind: LibraryClipKind) => void;
  onOpenHardwareIo?: () => void;
}

export const InspectorPanel: React.FC<InspectorPanelProps> = ({
  folderName,
  bpm,
  loops,
  dataConnections,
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
  onFocusLoop,
  onDeleteBranch,
  onToggleRootPlay,
  onToggleAudition,
  onAddDataConnection,
  onRemoveDataConnection,
  onOpenLibrary,
  onOpenHardwareIo,
}) => {
  const { bindHover } = useHoverLabel();
  const [hwState, setHwState] = useState<HardwareIoState>(() => hardwareIoEngine.getState());
  useEffect(() => hardwareIoEngine.subscribe(() => setHwState(hardwareIoEngine.getState())), []);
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
    const beatsVal = nextUnit === 'bars' ? selectedLoop.durationBeats / 4 : selectedLoop.durationBeats;
    setMusicalDraft(String(Number(beatsVal.toFixed(4))));

    const hms = secondsToHms(selectedLoop.durationSeconds);
    setHoursDraft(String(hms.hours));
    setMinsDraft(String(hms.minutes));
    setSecsDraft(String(hms.seconds));
  }, [selectedLoop.id, selectedLoop.durationMode, selectedLoop.durationBeats, selectedLoop.durationSeconds]);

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
      setMusicalDraft(String(Number((next === 'bars' ? beats / 4 : beats).toFixed(4))));
      onUpdateLoop(selectedLoop.id, {
        durationMode: 'musical',
        durationBeats: beats,
      });
    }
  };

  const commitMusicalDuration = (raw: string) => {
    const parsed = Number(raw);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      const resetVal = durationUnit === 'bars' ? selectedLoop.durationBeats / 4 : selectedLoop.durationBeats;
      setMusicalDraft(String(Number(resetVal.toFixed(4))));
      return;
    }
    const beats = clampDurationBeats(durationUnit === 'bars' ? parsed * 4 : parsed);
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
  const nodeColor = getNodeVisualColor(selectedLoop.mode, selectedLoop.kind);
  const isDataLoop = isDataLoopKind(selectedLoop.kind);
  const retriggerOn = selectedLoop.retriggerOnTrigger !== false;

  const incomingConns = isDataLoop
    ? dataConnections.filter((c) => c.toLoopId === selectedLoop.id && c.dataType === selectedLoop.kind)
    : [];
  const outgoingConns = isDataLoop
    ? dataConnections.filter((c) => c.fromLoopId === selectedLoop.id && c.dataType === selectedLoop.kind)
    : [];
  const compatibleTargets = isDataLoop
    ? loops.filter(
        (l) =>
          l.id !== selectedLoop.id &&
          l.kind === selectedLoop.kind &&
          !outgoingConns.some((c) => c.toLoopId === l.id),
      )
    : [];

  const handleDismiss = onClose ?? onCloseMobile;

  return (
    <aside
      aria-label="Node details"
      data-testid="inspector-panel"
      className="w-[310px] max-w-full shrink-0 bg-[#151a14] border-l border-[#272f26] flex flex-col h-full overflow-hidden"
    >
      <div className="flex-1 min-h-0 overflow-y-auto">
        {/* Header: Name + Action Icons */}
        <div className="p-3.5 border-b border-[#262e24]">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 font-mono text-[10px] text-[#8d9a87] min-w-0 truncate">
              <span data-testid="selected-kind-label">{getNodeKindLabel(selectedLoop.kind, selectedLoop.mode)}</span>
              <span aria-hidden="true">·</span>
              <span>{isRoot ? 'root' : `d${depth}`}</span>
              {parentLoop && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>pt {(selectedLoop.parentPointIndex ?? 0) + 1}</span>
                </>
              )}
              {isWaiting && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-[#f0c96d]">wait {(waitingPointIndex ?? 0) + 1}</span>
                </>
              )}
              {isReceivingInput && (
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
            <button
              type="button"
              aria-label={isRoot ? (isRootPlaying ? 'Stop root' : 'Play root') : isAuditioning ? 'Stop preview' : 'Preview loop'}
              onClick={() => (isRoot ? onToggleRootPlay(selectedLoop.id) : onToggleAudition(selectedLoop.id))}
              {...bindHover(isRoot ? (isRootPlaying ? 'Stop root' : 'Play root') : isAuditioning ? 'Stop preview' : 'Preview')}
              className="w-8 h-8 rounded-md border flex items-center justify-center cursor-pointer transition-colors shrink-0"
              style={{
                backgroundColor: isRootPlaying || isAuditioning ? nodeColor : '#1d241c',
                borderColor: nodeColor,
                color: isRootPlaying || isAuditioning ? '#131910' : nodeColor,
              }}
            >
              {isRoot ? (
                isRootPlaying ? <Square className="w-3.5 h-3.5 fill-current" /> : <Play className="w-3.5 h-3.5 fill-current translate-x-[0.5px]" />
              ) : isAuditioning ? (
                <Pause className="w-3.5 h-3.5 fill-current" />
              ) : (
                <Play className="w-3.5 h-3.5 fill-current translate-x-[0.5px]" />
              )}
            </button>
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

            <button
              type="button"
              aria-label={selectedLoop.muteSound ? 'Unmute node' : 'Mute node'}
              onClick={() => onUpdateLoop(selectedLoop.id, { muteSound: !selectedLoop.muteSound })}
              {...bindHover(selectedLoop.muteSound ? 'Unmute' : 'Mute')}
              className={`w-9 h-9 rounded-lg border flex items-center justify-center cursor-pointer transition-colors shrink-0 ${
                selectedLoop.muteSound
                  ? 'border-[#5a4337] bg-[#291e1a] text-[#e09d88]'
                  : 'border-[#2f392d] bg-[#1c221b] text-[#9aa894] hover:text-[#b7ef70]'
              }`}
            >
              {selectedLoop.muteSound ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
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

        {/* Central Data I/O Routing & Hardware Bus Assignment (for audio, midi, curve loops) */}
        {isDataLoop && (
          <div className="p-3.5 border-b border-[#262e24] space-y-2.5" data-testid="data-io-section">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 font-mono text-[10px] text-[#8d9a87]">
                <Link2 className="w-3 h-3" style={{ color: nodeColor }} />
                Data I/O ({selectedLoop.kind})
              </span>
              <div className="flex items-center gap-1">
                {isReceivingInput && (
                  <span className="font-mono text-[9px]" style={{ color: nodeColor }}>
                    passthrough
                  </span>
                )}
                {onOpenLibrary && (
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

            {/* Hardware Audio / MIDI Bus Assignment */}
            {(selectedLoop.kind === 'audio' || selectedLoop.kind === 'midi') && (
              <div className="rounded-md border border-[#283127] bg-[#181d17] p-2 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[9px] uppercase tracking-wider text-[#909e8c]">
                    Hardware {selectedLoop.kind === 'audio' ? 'Audio' : 'MIDI'}
                  </span>
                  {onOpenHardwareIo && (
                    <button
                      type="button"
                      onClick={onOpenHardwareIo}
                      className="font-mono text-[9px] text-[#ff9f38] hover:underline flex items-center gap-0.5 cursor-pointer"
                    >
                      <Sliders className="w-2.5 h-2.5" /> Setup
                    </button>
                  )}
                </div>

                {selectedLoop.kind === 'audio' ? (
                  <div className="grid grid-cols-1 gap-1.5">
                    <label className="flex items-center justify-between gap-2 font-mono text-[10px]">
                      <span className="text-[#8a9887] shrink-0">In</span>
                      <select
                        aria-label="Audio input bus"
                        value={selectedLoop.audioInputBusId ?? ''}
                        onChange={(e) =>
                          onUpdateLoop(selectedLoop.id, { audioInputBusId: e.target.value || null })
                        }
                        className="flex-1 min-w-0 bg-[#131712] border border-[#2e372c] rounded px-1.5 py-0.5 text-[10px] text-[#dce5d7] focus:outline-none focus:border-[#7bd3e8] cursor-pointer"
                      >
                        <option value="">Default Input</option>
                        {hwState.audioInputs.filter((b) => b.enabled).map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.name} ({buildAudioBusChannelLabel(b)})
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="flex items-center justify-between gap-2 font-mono text-[10px]">
                      <span className="text-[#8a9887] shrink-0">Out</span>
                      <select
                        aria-label="Audio output bus"
                        value={selectedLoop.audioOutputBusId ?? ''}
                        onChange={(e) =>
                          onUpdateLoop(selectedLoop.id, { audioOutputBusId: e.target.value || null })
                        }
                        className="flex-1 min-w-0 bg-[#131712] border border-[#2e372c] rounded px-1.5 py-0.5 text-[10px] text-[#dce5d7] focus:outline-none focus:border-[#ff9f38] cursor-pointer"
                      >
                        <option value="">Main Output</option>
                        {hwState.audioOutputs.filter((b) => b.enabled).map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.name} ({buildAudioBusChannelLabel(b)})
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-1.5">
                    <label className="flex items-center justify-between gap-2 font-mono text-[10px]">
                      <span className="text-[#8a9887] shrink-0">In</span>
                      <select
                        aria-label="MIDI input device"
                        value={selectedLoop.midiInputDeviceId ?? ''}
                        onChange={(e) =>
                          onUpdateLoop(selectedLoop.id, { midiInputDeviceId: e.target.value || null })
                        }
                        className="flex-1 min-w-0 bg-[#131712] border border-[#2e372c] rounded px-1.5 py-0.5 text-[10px] text-[#dce5d7] focus:outline-none focus:border-[#c9a6f7] cursor-pointer"
                      >
                        <option value="">All MIDI In</option>
                        {hwState.midiDevices
                          .filter((d) => d.direction === 'in' && d.enabled)
                          .map((d) => (
                            <option key={d.id} value={d.id}>
                              {d.name}
                            </option>
                          ))}
                      </select>
                    </label>
                    <label className="flex items-center justify-between gap-2 font-mono text-[10px]">
                      <span className="text-[#8a9887] shrink-0">Out</span>
                      <select
                        aria-label="MIDI output device"
                        value={selectedLoop.midiOutputDeviceId ?? ''}
                        onChange={(e) =>
                          onUpdateLoop(selectedLoop.id, { midiOutputDeviceId: e.target.value || null })
                        }
                        className="flex-1 min-w-0 bg-[#131712] border border-[#2e372c] rounded px-1.5 py-0.5 text-[10px] text-[#dce5d7] focus:outline-none focus:border-[#c9a6f7] cursor-pointer"
                      >
                        <option value="">Internal Synth</option>
                        {hwState.midiDevices
                          .filter((d) => d.direction === 'out' && d.enabled)
                          .map((d) => (
                            <option key={d.id} value={d.id}>
                              {d.name}
                            </option>
                          ))}
                      </select>
                    </label>
                  </div>
                )}
              </div>
            )}

            {/* Active incoming cables */}
            {incomingConns.length > 0 && (
              <div className="space-y-1">
                {incomingConns.map((conn) => {
                  const src = loops.find((l) => l.id === conn.fromLoopId);
                  return (
                    <div
                      key={conn.id}
                      className="flex items-center justify-between gap-2 px-2 py-1 rounded bg-[#1a2019] border border-[#2a3328] font-mono text-[10px]"
                    >
                      <button
                        type="button"
                        onClick={() => src && onFocusLoop(src.id)}
                        className="flex items-center gap-1.5 text-[#dce6d3] hover:text-white truncate cursor-pointer"
                      >
                        <ArrowRight className="w-3 h-3 shrink-0" style={{ color: nodeColor }} />
                        <span className="truncate">in · {src?.name ?? conn.fromLoopId}</span>
                      </button>
                      <button
                        type="button"
                        aria-label="Disconnect incoming data cable"
                        onClick={() => onRemoveDataConnection(conn.id)}
                        className="text-[#8e9b88] hover:text-[#f0a594] cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Active outgoing cables */}
            {outgoingConns.length > 0 && (
              <div className="space-y-1">
                {outgoingConns.map((conn) => {
                  const dst = loops.find((l) => l.id === conn.toLoopId);
                  return (
                    <div
                      key={conn.id}
                      className="flex items-center justify-between gap-2 px-2 py-1 rounded bg-[#1a2019] border border-[#2a3328] font-mono text-[10px]"
                    >
                      <button
                        type="button"
                        onClick={() => dst && onFocusLoop(dst.id)}
                        className="flex items-center gap-1.5 text-[#dce6d3] hover:text-white truncate cursor-pointer"
                      >
                        <span className="truncate">out · {dst?.name ?? conn.toLoopId}</span>
                        <ArrowRight className="w-3 h-3 shrink-0" style={{ color: nodeColor }} />
                      </button>
                      <button
                        type="button"
                        aria-label="Disconnect outgoing data cable"
                        onClick={() => onRemoveDataConnection(conn.id)}
                        className="text-[#8e9b88] hover:text-[#f0a594] cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            {compatibleTargets.length > 0 && (
              <select
                data-testid="data-connect-select"
                aria-label="Send data output to loop"
                defaultValue=""
                onChange={(e) => {
                  const targetId = e.target.value;
                  if (targetId) {
                    onAddDataConnection(selectedLoop.id, targetId);
                    e.target.value = '';
                  }
                }}
                className="w-full bg-[#1b221a] border border-[#2f392d] rounded-md px-2 py-1 text-[10px] font-mono text-[#cfd8c8] focus:outline-none focus:border-[#b7ef70] cursor-pointer"
              >
                <option value="">+ Send output to…</option>
                {compatibleTargets.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            )}
          </div>
        )}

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

        {/* Output Level */}
        <div className="p-3.5">
          <div className="flex justify-between font-mono text-[10px] text-[#8d9a87] mb-1">
            <label htmlFor="loop-volume">Level</label>
            <span className="tabular-nums text-[#d8e2cf]">{Math.round(selectedLoop.volume * 100)}%</span>
          </div>
          <input
            id="loop-volume"
            type="range"
            min="0"
            max="1"
            step="0.02"
            value={selectedLoop.volume}
            onChange={(e) => onUpdateLoop(selectedLoop.id, { volume: Number(e.target.value) })}
            className="loop-slider w-full"
          />
        </div>
      </div>

      {/* Pinned icon-only child spawn & delete actions */}
      <div className="shrink-0 p-3 border-t border-[#262e24] bg-[#151a14] flex items-center justify-between gap-1.5">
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

        {canDeleteLoop && (
          <button
            type="button"
            aria-label={`Delete ${selectedLoop.name}`}
            onClick={() => onDeleteBranch(selectedLoop.id)}
            {...bindHover(`Delete ${selectedLoop.name}${directChildren.length > 0 ? ' & children' : ''}`)}
            className="w-7 h-7 rounded-md border border-[#493631] text-[#d59684] hover:bg-[#2c1f1c] flex items-center justify-center cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    </aside>
  );
};
