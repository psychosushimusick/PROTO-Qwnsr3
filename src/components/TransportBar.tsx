import React from 'react';
import { Play, Square, Volume2, VolumeX, Minus, Plus } from 'lucide-react';

interface TransportBarProps {
  isPlaying: boolean;
  bpm: number;
  masterVolume: number;
  beatPosition: number;
  auditionCount: number;
  onTogglePlay: () => void;
  onChangeBpm: (bpm: number) => void;
  onChangeVolume: (vol: number) => void;
}

export const TransportBar: React.FC<TransportBarProps> = ({
  isPlaying,
  bpm,
  masterVolume,
  beatPosition,
  auditionCount,
  onTogglePlay,
  onChangeBpm,
  onChangeVolume,
}) => {
  const bar = Math.floor(beatPosition / 4) + 1;
  const beat = (Math.floor(beatPosition) % 4) + 1;
  const sub = Math.floor((beatPosition % 1) * 4) + 1;

  return (
    <footer className="h-[60px] shrink-0 border-t border-[#272f26] bg-[#131712] px-4 sm:px-6 flex items-center justify-between gap-4 z-40">
      {/* Global Transport */}
      <div className="flex items-center gap-3">
        <button
          type="button"
          data-testid="transport-play-button"
          onClick={onTogglePlay}
          aria-label={isPlaying ? 'Stop global transport' : 'Play global transport'}
          className={`w-9 h-9 rounded-full border flex items-center justify-center transition-colors cursor-pointer shrink-0 ${
            isPlaying
              ? 'bg-[#b7ef70] border-[#b7ef70] text-[#141c10]'
              : 'bg-[#222d1e] border-[#4e683e] text-[#b7ef70] hover:bg-[#2c3b27]'
          }`}
        >
          {isPlaying ? (
            <Square className="w-3.5 h-3.5 fill-current" />
          ) : (
            <Play className="w-3.5 h-3.5 fill-current translate-x-[1px]" />
          )}
        </button>

        <div className="flex flex-col leading-tight">
          <span className="font-mono text-[10px] tracking-[0.12em] text-[#8d9a87]">
            {isPlaying ? 'Playing' : 'Stopped'}
            {auditionCount > 0 && ` · ${auditionCount} auditioning`}
          </span>
          <span className="font-mono text-xs tabular-nums text-[#e5ece0]">
            {String(bar).padStart(2, '0')}.{beat}.{sub}
          </span>
        </div>
      </div>

      {/* BPM Control */}
      <div className="flex items-center gap-2">
        <button
          type="button"
          aria-label="Decrease BPM"
          onClick={() => onChangeBpm(Math.max(40, bpm - 2))}
          className="w-7 h-7 rounded-md bg-[#1d231c] border border-[#2d362b] flex items-center justify-center text-[#b7ef70] hover:bg-[#273125] cursor-pointer"
        >
          <Minus className="w-3 h-3" />
        </button>
        <div className="flex items-baseline gap-1 min-w-[66px] justify-center">
          <input
            type="number"
            aria-label="Tempo BPM"
            min={40}
            max={240}
            value={bpm}
            onChange={(e) => {
              const val = Number(e.target.value);
              if (Number.isFinite(val)) onChangeBpm(Math.max(40, Math.min(240, Math.round(val))));
            }}
            className="w-11 bg-transparent text-center font-['Manrope',sans-serif] font-bold text-lg tabular-nums text-[#edf2e8] focus:outline-none focus:text-[#b7ef70]"
          />
          <span className="font-mono text-[10px] text-[#83907d]">bpm</span>
        </div>
        <button
          type="button"
          aria-label="Increase BPM"
          onClick={() => onChangeBpm(Math.min(240, bpm + 2))}
          className="w-7 h-7 rounded-md bg-[#1d231c] border border-[#2d362b] flex items-center justify-center text-[#b7ef70] hover:bg-[#273125] cursor-pointer"
        >
          <Plus className="w-3 h-3" />
        </button>
      </div>

      {/* Master Volume */}
      <div className="hidden sm:flex items-center gap-2.5">
        <button
          type="button"
          aria-label={masterVolume > 0 ? 'Mute output' : 'Unmute output'}
          onClick={() => onChangeVolume(masterVolume > 0 ? 0 : 0.72)}
          className="text-[#98a492] hover:text-[#b7ef70] cursor-pointer"
        >
          {masterVolume > 0 ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4 text-[#d59684]" />}
        </button>
        <input
          type="range"
          aria-label="Master volume"
          min="0"
          max="1"
          step="0.02"
          value={masterVolume}
          onChange={(e) => onChangeVolume(Number(e.target.value))}
          className="loop-slider w-24"
        />
      </div>
    </footer>
  );
};
