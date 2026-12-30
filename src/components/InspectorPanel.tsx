import React from 'react';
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
} from 'lucide-react';
import type { LoopNode, PresetId, VoiceType } from '../types/loop';
import {
  DURATION_OPTIONS,
  SCALE_NOTES,
  VOICE_OPTIONS,
  getLoopDepth,
} from '../utils/loopMath';

interface InspectorPanelProps {
  loops: LoopNode[];
  selectedLoop: LoopNode;
  isGlobalPlaying: boolean;
  isAuditioning: boolean;
  activePreset: PresetId;
  onSelectPreset: (preset: PresetId) => void;
  onCloseMobile?: () => void;
  onUpdateLoop: (loopId: string, patch: Partial<LoopNode>) => void;
  onResizePoints: (loopId: string, nextCount: number) => void;
  onTogglePoint: (loopId: string, pointIndex: number) => void;
  onAddChild: (parentId: string) => void;
  onFocusLoop: (loopId: string) => void;
  onDeleteBranch: (loopId: string) => void;
  onToggleGlobalPlay: () => void;
  onToggleAudition: (loopId: string) => void;
}

export const InspectorPanel: React.FC<InspectorPanelProps> = ({
  loops,
  selectedLoop,
  isGlobalPlaying,
  isAuditioning,
  activePreset,
  onSelectPreset,
  onCloseMobile,
  onUpdateLoop,
  onResizePoints,
  onTogglePoint,
  onAddChild,
  onFocusLoop,
  onDeleteBranch,
  onToggleGlobalPlay,
  onToggleAudition,
}) => {
  const isRoot = selectedLoop.parentId === null;
  const depth = getLoopDepth(loops, selectedLoop.id);
  const directChildren = loops.filter((l) => l.parentId === selectedLoop.id);
  const parentLoop = selectedLoop.parentId ? loops.find((l) => l.id === selectedLoop.parentId) : null;

  return (
    <aside
      aria-label="Loop inspector"
      className="w-full lg:w-[292px] shrink-0 bg-[#151a14] border-l border-[#272f26] flex flex-col h-full overflow-y-auto"
    >
      {/* Selected Loop Header */}
      <div className="p-4 border-b border-[#262e24]">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2 font-mono text-[10px] tracking-[0.12em] text-[#8d9a87]">
              <span>{isRoot ? 'Root transport' : `Level ${depth} branch`}</span>
              {parentLoop && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>pt {(selectedLoop.parentPointIndex ?? 0) + 1}</span>
                </>
              )}
            </div>
            <div className="flex items-center gap-2 mt-1">
              <span
                className="w-2.5 h-2.5 rounded-full shrink-0"
                style={{ backgroundColor: selectedLoop.color }}
                aria-hidden="true"
              />
              <h2 className="font-['Manrope',sans-serif] font-bold text-lg text-[#edf2e8] truncate">
                {selectedLoop.name}
              </h2>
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

        <p className="mt-2 text-xs leading-relaxed text-[#929e8c]">
          {isRoot
            ? 'Center play controls global transport. Drag any point on the rim to branch a child loop.'
            : 'Triggered whenever its parent crosses the tether point. Center play auditions this sound only.'}
        </p>

        {/* Primary Action Row */}
        <div className="mt-3.5 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => (isRoot ? onToggleGlobalPlay() : onToggleAudition(selectedLoop.id))}
            className={`flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
              isRoot
                ? isGlobalPlaying
                  ? 'bg-[#b7ef70] text-[#141c10]'
                  : 'bg-[#253220] text-[#b7ef70] border border-[#4c663d] hover:bg-[#2f3f28]'
                : isAuditioning
                  ? 'bg-[#f0c96d] text-[#1b1810]'
                  : 'bg-[#222820] text-[#e4eadc] border border-[#364133] hover:border-[#62745a]'
            }`}
          >
            {isRoot ? (
              isGlobalPlaying ? (
                <>
                  <Square className="w-3.5 h-3.5 fill-current" />
                  Stop all
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5 fill-current" />
                  Play all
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

      {/* Sound Voice & Pitch */}
      <div className="p-4 border-b border-[#262e24]">
        <div className="flex items-center justify-between mb-2.5">
          <span className="font-mono text-[10px] tracking-[0.12em] text-[#8d9a87]">Voice</span>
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
      </div>

      {/* Time Points & Pattern */}
      <div className="p-4 border-b border-[#262e24]">
        <div className="flex items-center justify-between">
          <span className="font-mono text-[10px] tracking-[0.12em] text-[#8d9a87]">Circumference points</span>
          <div className="flex items-center gap-1.5 bg-[#1b221a] border border-[#2d362b] rounded-md p-0.5">
            <button
              type="button"
              aria-label="Remove step"
              disabled={selectedLoop.numPoints <= 2}
              onClick={() => onResizePoints(selectedLoop.id, selectedLoop.numPoints - 1)}
              className="w-6 h-6 rounded flex items-center justify-center text-[#b7ef70] hover:bg-[#2a3525] disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed"
            >
              <Minus className="w-3 h-3" />
            </button>
            <span className="w-6 text-center font-mono text-xs tabular-nums text-[#e8efe2]">
              {selectedLoop.numPoints}
            </span>
            <button
              type="button"
              aria-label="Add step"
              disabled={selectedLoop.numPoints >= 16}
              onClick={() => onResizePoints(selectedLoop.id, selectedLoop.numPoints + 1)}
              className="w-6 h-6 rounded flex items-center justify-center text-[#b7ef70] hover:bg-[#2a3525] disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed"
            >
              <Plus className="w-3 h-3" />
            </button>
          </div>
        </div>

        <div className="mt-3 grid grid-cols-8 gap-1">
          {selectedLoop.activePoints.map((isActive, idx) => {
            const hasChild = directChildren.some((c) => c.parentPointIndex === idx);
            return (
              <button
                key={idx}
                type="button"
                aria-label={`Step ${idx + 1} ${isActive ? 'active' : 'inactive'}`}
                aria-pressed={isActive}
                onClick={() => onTogglePoint(selectedLoop.id, idx)}
                className={`relative h-7 rounded font-mono text-[10px] tabular-nums transition-colors cursor-pointer border ${
                  isActive
                    ? 'text-[#141c10] font-semibold border-transparent'
                    : 'bg-[#1a2019] text-[#8d9987] border-[#2b3429] hover:border-[#4c5e44]'
                }`}
                style={isActive ? { backgroundColor: selectedLoop.color } : undefined}
                title={hasChild ? `Step ${idx + 1} (triggers branch)` : `Step ${idx + 1}`}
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

        <div className="mt-3.5">
          <div className="flex items-center justify-between mb-1.5">
            <label htmlFor="duration-select" className="font-mono text-[10px] tracking-[0.12em] text-[#8d9a87]">
              Cycle length
            </label>
            <span className="font-mono text-[11px] tabular-nums text-[#cfd8c7]">
              {selectedLoop.durationBeats} {selectedLoop.durationBeats === 1 ? 'beat' : 'beats'}
            </span>
          </div>
          <select
            id="duration-select"
            value={selectedLoop.durationBeats}
            onChange={(e) => onUpdateLoop(selectedLoop.id, { durationBeats: Number(e.target.value) })}
            className="w-full bg-[#1b221a] border border-[#2f392d] rounded-md px-2.5 py-1.5 text-xs font-mono text-[#e2eadc] focus:outline-none focus:border-[#b7ef70] cursor-pointer"
          >
            {DURATION_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Tone Shaping Sliders */}
      <div className="p-4 border-b border-[#262e24] space-y-3.5">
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

        <div>
          <div className="flex justify-between text-[11px] mb-1">
            <label htmlFor="loop-cutoff" className="font-mono text-[10px] tracking-[0.12em] text-[#8d9a87]">Tone filter</label>
            <span className="font-mono tabular-nums text-[#d8e2cf]">{Math.round(selectedLoop.cutoff)} Hz</span>
          </div>
          <input
            id="loop-cutoff"
            type="range"
            min="200"
            max="10000"
            step="50"
            value={selectedLoop.cutoff}
            onChange={(e) => onUpdateLoop(selectedLoop.id, { cutoff: Number(e.target.value) })}
            className="loop-slider w-full"
          />
        </div>
      </div>

      {/* Mobile preset switcher */}
      <div className="sm:hidden p-4 border-b border-[#262e24]">
        <span className="block font-mono text-[10px] tracking-[0.12em] text-[#8d9a87] mb-2">Presets</span>
        <div className="grid grid-cols-3 gap-1.5">
          {([
            { id: 'starter', label: 'Starter' },
            { id: 'poly-garden', label: 'Garden' },
            { id: 'blank', label: 'Blank' },
          ] as { id: PresetId; label: string }[]).map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => onSelectPreset(p.id)}
              className={`py-1.5 rounded-md text-xs font-medium cursor-pointer ${
                activePreset === p.id
                  ? 'bg-[#263222] text-[#b7ef70] border border-[#4e6b3f]'
                  : 'bg-[#1a2019] text-[#9aa694] border border-[#2a3328]'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      {/* Branch Actions */}
      <div className="p-4 mt-auto space-y-2">
        <button
          type="button"
          onClick={() => onAddChild(selectedLoop.id)}
          className="w-full flex items-center justify-center gap-2 py-2.5 px-3 rounded-lg bg-[#b7ef70] text-[#151f10] text-xs font-bold hover:bg-[#c8f78b] transition-colors cursor-pointer whitespace-nowrap"
        >
          <GitBranch className="w-3.5 h-3.5" />
          Branch child loop
        </button>

        {!isRoot && (
          <button
            type="button"
            onClick={() => onDeleteBranch(selectedLoop.id)}
            className="w-full flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg border border-[#493631] text-[#d59684] text-xs font-medium hover:bg-[#2c1f1c] transition-colors cursor-pointer whitespace-nowrap"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Delete branch{directChildren.length > 0 ? ' & children' : ''}
          </button>
        )}
      </div>
    </aside>
  );
};
