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
} from 'lucide-react';
import type { DurationUnit, LoopKind, LoopMode, LoopNode } from '../types/loop';
import {
  MAX_DIVISIONS,
  RESOLUTION_PRESETS,
  beatsToSeconds,
  clampDivisions,
  clampDurationBeats,
  createDefaultAudioData,
  createDefaultMidiData,
  formatDurationCompact,
  formatTimeClock,
  getEffectiveDurationBeats,
  getEffectiveDurationSeconds,
  getLoopDepth,
  getNodeKindLabel,
  getNodeVisualColor,
  hmsToSeconds,
  secondsToBeats,
  secondsToHms,
} from '../utils/loopMath';
import { AudioLoopEditor } from './AudioLoopEditor';
import { MidiLoopEditor } from './MidiLoopEditor';
import { useHoverLabel } from './HoverLabelContext';

interface InspectorPanelProps {
  folderName: string;
  bpm: number;
  loops: LoopNode[];
  selectedLoop: LoopNode;
  isRootPlaying: boolean;
  isAuditioning: boolean;
  isWaiting: boolean;
  waitingPointIndex: number | null;
  canDeleteLoop: boolean;
  onCloseMobile?: () => void;
  onUpdateLoop: (loopId: string, patch: Partial<LoopNode>) => void;
  onResizePoints: (loopId: string, nextCount: number) => void;
  onTogglePoint: (loopId: string, pointIndex: number) => void;
  onAddChild: (parentId: string, mode?: LoopMode, kind?: LoopKind) => void;
  onFocusLoop: (loopId: string) => void;
  onDeleteBranch: (loopId: string) => void;
  onToggleRootPlay: (rootId: string) => void;
  onToggleAudition: (loopId: string) => void;
}

export const InspectorPanel: React.FC<InspectorPanelProps> = ({
  folderName,
  bpm,
  loops,
  selectedLoop,
  isRootPlaying,
  isAuditioning,
  isWaiting,
  waitingPointIndex,
  canDeleteLoop,
  onCloseMobile,
  onUpdateLoop,
  onResizePoints,
  onTogglePoint,
  onAddChild,
  onFocusLoop,
  onDeleteBranch,
  onToggleRootPlay,
  onToggleAudition,
}) => {
  const { bindHover } = useHoverLabel();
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
    const nextUnit: DurationUnit = selectedLoop.durationMode === 'time' ? 'time' : durationUnit === 'bars' ? 'bars' : 'beats';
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
    onUpdateLoop(selectedLoop.id, patch);
  };

  const effectiveBeats = getEffectiveDurationBeats(selectedLoop, bpm);
  const effectiveSec = getEffectiveDurationSeconds(selectedLoop, bpm);
  const nodeColor = getNodeVisualColor(selectedLoop.mode, selectedLoop.kind);

  return (
    <aside
      aria-label="Node details"
      data-testid="inspector-panel"
      className="w-full lg:w-[310px] shrink-0 bg-[#151a14] border-l border-[#272f26] flex flex-col h-full overflow-hidden"
    >
      <div className="flex-1 min-h-0 overflow-y-auto">
        {/* Header: Name + Action Icons */}
        <div className="p-3.5 border-b border-[#262e24]">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 font-mono text-[10px] text-[#8d9a87] min-w-0 truncate">
              <span>{getNodeKindLabel(selectedLoop.kind, selectedLoop.mode)}</span>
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
            </div>

            {onCloseMobile && (
              <button
                type="button"
                onClick={onCloseMobile}
                aria-label="Close details"
                {...bindHover('Close')}
                className="lg:hidden w-7 h-7 rounded-md flex items-center justify-center text-[#96a390] hover:text-white hover:bg-[#232b21] cursor-pointer"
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

        {/* Node Kind & Mode Switchers (icon-only!) */}
        <div className="p-3.5 border-b border-[#262e24] flex items-center justify-between gap-2">
          <div className="flex items-center gap-1 bg-[#1a2019] p-1 rounded-lg border border-[#2a3328]">
            <button
              type="button"
              data-testid="kind-loop-btn"
              aria-label="Loop node"
              aria-pressed={selectedLoop.kind === 'loop'}
              onClick={() => handleChangeKind('loop')}
              {...bindHover('Trigger loop')}
              className={`w-8 h-7 rounded flex items-center justify-center cursor-pointer transition-colors ${
                selectedLoop.kind === 'loop' ? 'bg-[#283522] text-[#b7ef70]' : 'text-[#8e9b88] hover:text-white'
              }`}
            >
              <CircleDot className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              data-testid="kind-audio-btn"
              aria-label="Audio loop node"
              aria-pressed={selectedLoop.kind === 'audio'}
              onClick={() => handleChangeKind('audio')}
              {...bindHover('Audio loop')}
              className={`w-8 h-7 rounded flex items-center justify-center cursor-pointer transition-colors ${
                selectedLoop.kind === 'audio' ? 'bg-[#1d343a] text-[#7bd3e8]' : 'text-[#8e9b88] hover:text-white'
              }`}
            >
              <AudioWaveform className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              data-testid="kind-midi-btn"
              aria-label="MIDI loop node"
              aria-pressed={selectedLoop.kind === 'midi'}
              onClick={() => handleChangeKind('midi')}
              {...bindHover('MIDI loop')}
              className={`w-8 h-7 rounded flex items-center justify-center cursor-pointer transition-colors ${
                selectedLoop.kind === 'midi' ? 'bg-[#2e243b] text-[#c9a6f7]' : 'text-[#8e9b88] hover:text-white'
              }`}
            >
              <Music className="w-3.5 h-3.5" />
            </button>
          </div>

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
            aria-label={selectedLoop.muteSound ? 'Unmute node' : 'Mute node'}
            onClick={() => onUpdateLoop(selectedLoop.id, { muteSound: !selectedLoop.muteSound })}
            {...bindHover(selectedLoop.muteSound ? 'Unmute' : 'Mute')}
            className={`w-8 h-8 rounded-md border flex items-center justify-center cursor-pointer transition-colors ${
              selectedLoop.muteSound
                ? 'border-[#5a4337] bg-[#291e1a] text-[#e09d88]'
                : 'border-[#2f392d] bg-[#1c221b] text-[#9aa894] hover:text-[#b7ef70]'
            }`}
          >
            {selectedLoop.muteSound ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
          </button>
        </div>

        {/* Duration (BOTH musical beats/bars AND real time h:m:s for ALL waiting & non-waiting loops!) */}
        <div className="p-3.5 border-b border-[#262e24] space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-[10px] text-[#8d9a87]">Duration</span>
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

        {/* Node-specific Details Section */}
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

        {/* Divisions & Step Triggers (full grid for 'loop', compact for audio/midi) */}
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

          {selectedLoop.kind === 'loop' && (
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
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            aria-label="Add loop child"
            onClick={() => onAddChild(selectedLoop.id, 'continuous', 'loop')}
            {...bindHover('Add child loop')}
            className="w-8 h-8 rounded-md bg-[#b7ef70] text-[#151f10] hover:bg-[#c8f78b] flex items-center justify-center cursor-pointer"
          >
            <GitBranch className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            aria-label="Add waiting child"
            onClick={() => onAddChild(selectedLoop.id, 'waiting', 'loop')}
            {...bindHover('Add waiting loop')}
            className="w-8 h-8 rounded-md bg-[#332a17] border border-[#725f31] text-[#f0c96d] hover:bg-[#3f341d] flex items-center justify-center cursor-pointer"
          >
            <Hourglass className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            aria-label="Add audio child"
            onClick={() => onAddChild(selectedLoop.id, 'continuous', 'audio')}
            {...bindHover('Add audio loop')}
            className="w-8 h-8 rounded-md bg-[#192c31] border border-[#3c6975] text-[#7bd3e8] hover:bg-[#213b41] flex items-center justify-center cursor-pointer"
          >
            <AudioWaveform className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            aria-label="Add MIDI child"
            onClick={() => onAddChild(selectedLoop.id, 'continuous', 'midi')}
            {...bindHover('Add MIDI loop')}
            className="w-8 h-8 rounded-md bg-[#281f34] border border-[#5d467d] text-[#c9a6f7] hover:bg-[#352844] flex items-center justify-center cursor-pointer"
          >
            <Music className="w-3.5 h-3.5" />
          </button>
        </div>

        {canDeleteLoop && (
          <button
            type="button"
            aria-label={`Delete ${selectedLoop.name}`}
            onClick={() => onDeleteBranch(selectedLoop.id)}
            {...bindHover(`Delete ${selectedLoop.name}${directChildren.length > 0 ? ' & children' : ''}`)}
            className="w-8 h-8 rounded-md border border-[#493631] text-[#d59684] hover:bg-[#2c1f1c] flex items-center justify-center cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    </aside>
  );
};
