import React from 'react';
import { SlidersHorizontal } from 'lucide-react';
import type { PresetId } from '../types/loop';

interface TopBarProps {
  activePreset: PresetId;
  onSelectPreset: (preset: PresetId) => void;
  loopCount: number;
  maxDepth: number;
  inspectorOpen: boolean;
  onToggleInspector: () => void;
}

const PRESETS: { id: PresetId; label: string }[] = [
  { id: 'starter', label: 'Starter' },
  { id: 'poly-garden', label: 'Poly Garden' },
  { id: 'blank', label: 'Blank Root' },
];

export const TopBar: React.FC<TopBarProps> = ({
  activePreset,
  onSelectPreset,
  loopCount,
  maxDepth,
  inspectorOpen,
  onToggleInspector,
}) => {
  return (
    <header className="h-14 shrink-0 border-b border-[#272f26] bg-[#111511] px-4 sm:px-6 flex items-center justify-between gap-4 z-40">
      {/* Zone 1: Brand mark */}
      <div className="flex items-center gap-2.5 shrink-0">
        <span
          className="w-6 h-6 rounded-full border-[1.5px] border-[#b7ef70] flex items-center justify-center gap-[2px] -rotate-25"
          aria-hidden="true"
        >
          <span className="w-[2px] h-2 rounded-full bg-[#b7ef70]" />
          <span className="w-[2px] h-3 rounded-full bg-[#b7ef70]" />
        </span>
        <span className="font-['Manrope',sans-serif] font-extrabold text-[17px] tracking-[-0.03em] text-[#f0f4ec] whitespace-nowrap">
          Loopform
        </span>
      </div>

      {/* Zone 2: Preset selector */}
      <nav aria-label="Loop presets" className="hidden sm:flex items-center gap-1 bg-[#181d17] border border-[#2a3328] rounded-lg p-1">
        {PRESETS.map((preset) => {
          const active = preset.id === activePreset;
          return (
            <button
              key={preset.id}
              type="button"
              onClick={() => onSelectPreset(preset.id)}
              className={`px-3 py-1 rounded-md text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                active
                  ? 'bg-[#263222] text-[#b7ef70]'
                  : 'text-[#9aa593] hover:text-[#ecf2e6]'
              }`}
            >
              {preset.label}
            </button>
          );
        })}
      </nav>

      {/* Zone 3: Compact metadata + Inspector toggle */}
      <div className="flex items-center gap-3 shrink-0">
        <div className="hidden md:flex items-center gap-2 font-mono text-[11px] text-[#8d9987] tabular-nums whitespace-nowrap">
          <span>{loopCount} {loopCount === 1 ? 'loop' : 'loops'}</span>
          <span aria-hidden="true">·</span>
          <span>depth {maxDepth}</span>
        </div>

        <button
          type="button"
          onClick={onToggleInspector}
          aria-expanded={inspectorOpen}
          aria-label="Toggle loop inspector"
          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
            inspectorOpen
              ? 'border-[#506a3f] bg-[#212c1d] text-[#b7ef70]'
              : 'border-[#2d362b] bg-[#191f18] text-[#b6c0af] hover:border-[#4b5d42]'
          }`}
        >
          <SlidersHorizontal className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Inspector</span>
        </button>
      </div>
    </header>
  );
};
