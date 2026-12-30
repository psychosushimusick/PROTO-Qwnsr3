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
} from 'lucide-react';
import type { LoopMode, LoopNode, VoiceType } from '../types/loop';
import {
  MAX_DIVISIONS,
  RESOLUTION_PRESETS,
  SCALE_NOTES,
  VOICE_OPTIONS,
  clampDivisions,
  clampDurationBeats,
  formatDurationCompact,
  getLoopDepth,
} from '../utils/loopMath';

interface InspectorPanelProps {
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
  onAddChild: (parentId: string, mode?: LoopMode) => void;
  onFocusLoop: (loopId: string) => void;
  onDeleteBranch: (loopId: string) => void;
  onToggleRootPlay: (rootId: string) => void;
  onToggleAudition: (loopId: string) => void;
}

export const InspectorPanel: React.FC<InspectorPanelProps> = ({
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
  const isRoot = selectedLoop.parentId === null;
  const depth = getLoopDepth(loops, selectedLoop.id);
  const directChildren = loops.filter((l) => l.parentId === selectedLoop.id);
  const parentLoop = selectedLoop.parentId ? loops.find((l) => l.id === selectedLoop.parentId) : null;

  // Editable loop name & arbitrary duration state
  const [durationUnit, setDurationUnit] = useState<'beats' | 'bars'>('beats');
  const [durationDraft, setDurationDraft] = useState<string>(String(selectedLoop.durationBeats));
  const [divisionsDraft, setDivisionsDraft] = useState<string>(String(selectedLoop.numPoints));

  useEffect(() => {
    const val = durationUnit === 'bars' ? selectedLoop.durationBeats / 4 : selectedLoop.durationBeats;
    setDurationDraft(String(Number(val.toFixed(4))));
  }, [selectedLoop.id, selectedLoop.durationBeats, durationUnit]);

  useEffect(() => {
    setDivisionsDraft(String(selectedLoop.numPoints));
  }, [selectedLoop.id, selectedLoop.numPoints]);

  const commitDuration = (raw: string) => {
    const parsed = Number(raw);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      const resetVal = durationUnit === 'bars' ? selectedLoop.durationBeats / 4 : selectedLoop.durationBeats;
      setDurationDraft(String(Number(resetVal.toFixed(4))));
      return;
    }
    const beats = durationUnit === 'bars' ? parsed * 4 : parsed;
    const clamped = clampDurationBeats(beats);
    onUpdateLoop(selectedLoop.id, { durationBeats: clamped });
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

  const activeCount = selectedLoop.activePoints.filter(Boolean).length;

  return (
    <aside
      aria-label="Loop inspector"
      className="w-full lg:w-[304px] shrink-0 bg-[#151a14] border-l border-[#272f26] flex flex-col h-full overflow-hidden"
    >
      <div className="flex-1 min-h-0 overflow-y-auto">
      {/* Selected Loop Header */}
      <div className="p-3.5 border-b border-[#262e24]">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 font-mono text-[10px] tracking-[0.12em] text-[#8d9a87]">
              <span>{isRoot ? (selectedLoop.isOrigin ? 'Origin root' : 'Root loop') : `Level ${depth} branch`}</span>
              {parentLoop && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>div {(selectedLoop.parentPointIndex ?? 0) + 1}/{parentLoop.numPoints}</span>
                </>
              )}
              {isWaiting && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-[#f0c96d]">waiting pt {(waitingPointIndex ?? 0) + 1}</span>
                </>
              )}
            </div>
            <div className="flex items-center gap-2 mt-1">
              <span
                className="w-2.5 h-2.5 rounded-full shrink-0"
                style={{ backgroundColor: selectedLoop.color }}
                aria-hidden="true"
              />
              <input
                type="text"
                aria-label="Loop name"
                value={selectedLoop.name}
                onChange={(e) => onUpdateLoop(selectedLoop.id, { name: e.target.value })}
                className="w-full bg-transparent font-['Manrope',sans-serif] font-bold text-lg text-[#edf2e8] focus:outline-none focus:border-b focus:border-[#b7ef70] truncate"
              />
            </div>
          </div>

          {onCloseMobile && (
            <button
              type="button"
              onClick={onCloseMobile}
              aria-label="Close inspector"
              className="lg:hidden w-8 h-8 rounded-md flex items-center justify-center text-[#96a390] hover:text-white hover:bg-[#232b21] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Play / Zoom row */}
        <div className="mt-3 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => (isRoot ? onToggleRootPlay(selectedLoop.id) : onToggleAudition(selectedLoop.id))}
            className={`flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
              isRoot
                ? isRootPlaying
                  ? 'bg-[#b7ef70] text-[#141c10]'
                  : 'bg-[#253220] text-[#b7ef70] border border-[#4c663d] hover:bg-[#2f3f28]'
                : isAuditioning
                  ? 'bg-[#f0c96d] text-[#1b1810]'
                  : 'bg-[#222820] text-[#e4eadc] border border-[#364133] hover:border-[#62745a]'
            }`}
          >
            {isRoot ? (
              isRootPlaying ? (
                <>
                  <Square className="w-3.5 h-3.5 fill-current" />
                  Stop root
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5 fill-current" />
                  Play root
                </>
              )
            ) : isAuditioning ? (
              <>
                <Pause className="w-3.5 h-3.5 fill-current" />
                Stop preview
              </>
            ) : (
              <>
                <Play className="w-3.5 h-3.5 fill-current" />
                Audition
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => onFocusLoop(selectedLoop.id)}
            className="flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg text-xs font-medium bg-[#1d231c] border border-[#2f382d] text-[#c7d1bf] hover:border-[#53664a] hover:text-[#edf2e8] transition-colors cursor-pointer whitespace-nowrap"
          >
            <Crosshair className="w-3.5 h-3.5" />
            Zoom here
          </button>
        </div>
      </div>

      {/* Loop Behavior Mode (Non-waiting vs Waiting) */}
      <div className="p-3.5 border-b border-[#262e24]">
        <span className="block font-mono text-[10px] tracking-[0.12em] text-[#8d9a87] mb-2">
          Loop mode
        </span>
        <div className="grid grid-cols-2 gap-1.5 bg-[#1a2019] p-1 rounded-lg border border-[#2a3328]">
          <button
            type="button"
            data-testid="mode-continuous-btn"
            aria-pressed={selectedLoop.mode === 'continuous'}
            onClick={() => onUpdateLoop(selectedLoop.id, { mode: 'continuous' })}
            className={`flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-md text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
              selectedLoop.mode === 'continuous'
                ? 'bg-[#263520] text-[#b7ef70]'
                : 'text-[#9aa694] hover:text-[#eaf0e5]'
            }`}
          >
            <Repeat className="w-3 h-3" />
            Non-waiting
          </button>
          <button
            type="button"
            data-testid="mode-waiting-btn"
            aria-pressed={selectedLoop.mode === 'waiting'}
            onClick={() => onUpdateLoop(selectedLoop.id, { mode: 'waiting' })}
            className={`flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-md text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
              selectedLoop.mode === 'waiting'
                ? 'bg-[#362d1a] text-[#f0c96d]'
                : 'text-[#9aa694] hover:text-[#eaf0e5]'
            }`}
          >
            <Hourglass className="w-3 h-3" />
            Waiting
          </button>
        </div>
        <p className="mt-2 text-[11px] leading-relaxed text-[#8d9a87]">
          {selectedLoop.mode === 'waiting'
            ? 'Pauses at each point with children until every nested child loop finishes its cycle (e.g., Show → Song → Section).'
            : 'Fires connected child loops in passing and keeps sweeping without pausing.'}
        </p>
      </div>

      {/* Arbitrary Loop Length & 128-Division Resolution */}
      <div className="p-3.5 border-b border-[#262e24] space-y-3">
        {/* Arbitrary Duration */}
        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label htmlFor="duration-input" className="font-mono text-[10px] tracking-[0.12em] text-[#8d9a87]">
              Loop length
            </label>
            <span className="font-mono text-[11px] tabular-nums text-[#cfd8c7]">
              {formatDurationCompact(selectedLoop.durationBeats)}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <input
              id="duration-input"
              data-testid="duration-input"
              type="number"
              step="any"
              min="0.0625"
              max="1024"
              value={durationDraft}
              onChange={(e) => setDurationDraft(e.target.value)}
              onBlur={(e) => commitDuration(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitDuration((e.target as HTMLInputElement).value);
              }}
              className="flex-1 min-w-0 bg-[#1b221a] border border-[#2f392d] rounded-md px-2.5 py-1.5 text-xs font-mono tabular-nums text-[#e6ede0] focus:outline-none focus:border-[#b7ef70]"
            />
            <div className="flex bg-[#1a2019] border border-[#2d362b] rounded-md p-0.5 shrink-0">
              <button
                type="button"
                onClick={() => setDurationUnit('beats')}
                className={`px-2 py-1 rounded text-[10px] font-mono cursor-pointer transition-colors ${
                  durationUnit === 'beats' ? 'bg-[#283522] text-[#b7ef70]' : 'text-[#8e9b88] hover:text-white'
                }`}
              >
                beats
              </button>
              <button
                type="button"
                onClick={() => setDurationUnit('bars')}
                className={`px-2 py-1 rounded text-[10px] font-mono cursor-pointer transition-colors ${
                  durationUnit === 'bars' ? 'bg-[#283522] text-[#b7ef70]' : 'text-[#8e9b88] hover:text-white'
                }`}
              >
                bars
              </button>
            </div>
          </div>
        </div>

        {/* Subdivisions up to 128 */}
        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label htmlFor="divisions-input" className="font-mono text-[10px] tracking-[0.12em] text-[#8d9a87]">
              Divisions (max 128)
            </label>
            <div className="flex items-center gap-1">
              <button
                type="button"
                aria-label="Decrease divisions"
                disabled={selectedLoop.numPoints <= 1}
                onClick={() => onResizePoints(selectedLoop.id, selectedLoop.numPoints - 1)}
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
                className="w-12 bg-[#1b221a] border border-[#2f392d] rounded-md px-1.5 py-0.5 text-center font-mono text-xs tabular-nums text-[#e8efe2] focus:outline-none focus:border-[#b7ef70]"
              />
              <button
                type="button"
                aria-label="Increase divisions"
                disabled={selectedLoop.numPoints >= MAX_DIVISIONS}
                onClick={() => onResizePoints(selectedLoop.id, selectedLoop.numPoints + 1)}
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
                className={`py-1 rounded text-[10px] font-mono tabular-nums transition-colors cursor-pointer border ${
                  selectedLoop.numPoints === res
                    ? 'bg-[#283522] text-[#b7ef70] border-[#567443]'
                    : 'bg-[#1a2019] text-[#98a492] border-[#293227] hover:text-white'
                }`}
              >
                {res}
              </button>
            ))}
          </div>

          {/* Step toggles grid: compact scrollable grid for high resolutions */}
          <div className="mt-2.5">
            <div className="flex items-center justify-between text-[10px] font-mono text-[#7c8976] mb-1">
              <span>{activeCount} active steps</span>
              {selectedLoop.numPoints > 16 && <span>drag rim to snap all {selectedLoop.numPoints}</span>}
            </div>
            <div className="grid grid-cols-8 gap-1 max-h-32 overflow-y-auto pr-0.5">
              {selectedLoop.activePoints.map((isActive, idx) => {
                const hasChild = directChildren.some((c) => c.parentPointIndex === idx);
                return (
                  <button
                    key={idx}
                    type="button"
                    aria-label={`Step ${idx + 1} ${isActive ? 'active' : 'inactive'}`}
                    aria-pressed={isActive}
                    onClick={() => onTogglePoint(selectedLoop.id, idx)}
                    className={`relative h-6 rounded font-mono text-[9px] tabular-nums transition-colors cursor-pointer border ${
                      isActive
                        ? 'text-[#141c10] font-semibold border-transparent'
                        : 'bg-[#1a2019] text-[#8d9987] border-[#2b3429] hover:border-[#4c5e44]'
                    }`}
                    style={isActive ? { backgroundColor: selectedLoop.color } : undefined}
                    title={hasChild ? `Div ${idx + 1} (triggers branch)` : `Div ${idx + 1}`}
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
          </div>
        </div>
      </div>

      {/* Sound Voice & Mute */}
      <div className="p-3.5">
        <div className="flex items-center justify-between mb-2.5">
          <span className="font-mono text-[10px] tracking-[0.12em] text-[#8d9a87]">Voice</span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => onUpdateLoop(selectedLoop.id, { muteSound: !selectedLoop.muteSound })}
              aria-label={selectedLoop.muteSound ? 'Unmute loop voice' : 'Mute loop voice'}
              title={selectedLoop.muteSound ? 'Unmute own sound' : 'Mute own sound (trigger container only)'}
              className={`w-7 h-7 rounded-md border flex items-center justify-center cursor-pointer transition-colors ${
                selectedLoop.muteSound
                  ? 'border-[#5a4337] bg-[#291e1a] text-[#e09d88]'
                  : 'border-[#2f392d] bg-[#1c221b] text-[#9aa894] hover:text-[#b7ef70]'
              }`}
            >
              {selectedLoop.muteSound ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
            </button>
            <select
              aria-label="Pitch note"
              value={selectedLoop.note}
              onChange={(e) => onUpdateLoop(selectedLoop.id, { note: e.target.value })}
              className="bg-[#1c221b] border border-[#313b2f] rounded-md px-2 py-1 text-xs font-mono text-[#dce6d3] focus:outline-none focus:border-[#b7ef70] cursor-pointer"
            >
              {SCALE_NOTES.map((note) => (
                <option key={note} value={note}>
                  {note}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-4 gap-1.5">
          {VOICE_OPTIONS.map((voice) => {
            const active = selectedLoop.voice === voice.id;
            return (
              <button
                key={voice.id}
                type="button"
                onClick={() =>
                  onUpdateLoop(selectedLoop.id, {
                    voice: voice.id as VoiceType,
                    decay: voice.defaultDecay,
                    cutoff: voice.defaultCutoff,
                    muteSound: false,
                  })
                }
                className={`py-1.5 px-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-[#283522] text-[#b7ef70] border border-[#567443]'
                    : 'bg-[#1a2019] text-[#9ea997] border border-[#2a3328] hover:text-[#e6ede0]'
                }`}
              >
                {voice.label}
              </button>
            );
          })}
        </div>

        <div className="mt-3.5 space-y-3">
          <div>
            <div className="flex justify-between text-[11px] mb-1">
              <label htmlFor="loop-volume" className="font-mono text-[10px] tracking-[0.12em] text-[#8d9a87]">Level</label>
              <span className="font-mono tabular-nums text-[#d8e2cf]">{Math.round(selectedLoop.volume * 100)}%</span>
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

          <div>
            <div className="flex justify-between text-[11px] mb-1">
              <label htmlFor="loop-decay" className="font-mono text-[10px] tracking-[0.12em] text-[#8d9a87]">Decay</label>
              <span className="font-mono tabular-nums text-[#d8e2cf]">{Math.round(selectedLoop.decay * 1000)} ms</span>
            </div>
            <input
              id="loop-decay"
              type="range"
              min="0.05"
              max="1.4"
              step="0.01"
              value={selectedLoop.decay}
              onChange={(e) => onUpdateLoop(selectedLoop.id, { decay: Number(e.target.value) })}
              className="loop-slider w-full"
            />
          </div>
        </div>
      </div>

      </div>

      {/* Pinned Branch Actions */}
      <div className="shrink-0 p-3.5 border-t border-[#262e24] bg-[#151a14] space-y-2">
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => onAddChild(selectedLoop.id, 'continuous')}
            className="flex items-center justify-center gap-1.5 py-2 px-2 rounded-lg bg-[#b7ef70] text-[#151f10] text-[11px] font-bold hover:bg-[#c8f78b] transition-colors cursor-pointer whitespace-nowrap"
          >
            <GitBranch className="w-3.5 h-3.5" />
            Add child
          </button>
          <button
            type="button"
            onClick={() => onAddChild(selectedLoop.id, 'waiting')}
            className="flex items-center justify-center gap-1.5 py-2 px-2 rounded-lg bg-[#332a17] border border-[#725f31] text-[#f0c96d] text-[11px] font-bold hover:bg-[#3f341d] transition-colors cursor-pointer whitespace-nowrap"
          >
            <Hourglass className="w-3.5 h-3.5" />
            Add waiting
          </button>
        </div>

        {canDeleteLoop && (
          <button
            type="button"
            onClick={() => onDeleteBranch(selectedLoop.id)}
            className="w-full flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg border border-[#493631] text-[#d59684] text-xs font-medium hover:bg-[#2c1f1c] transition-colors cursor-pointer whitespace-nowrap"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Delete {isRoot ? 'root' : 'branch'}{directChildren.length > 0 ? ' & children' : ''}
          </button>
        )}
      </div>
    </aside>
  );
};
