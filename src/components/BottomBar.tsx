import React, { useEffect, useState } from 'react';
import { Play, Pause, Square, Volume2, VolumeX, Minus, Plus } from 'lucide-react';
import type { TransportStatus } from '../types/loop';
import { formatTimeClock } from '../utils/loopMath';
import { useHoverLabel } from './HoverLabelContext';

interface BottomBarProps {
  mode: 'lobby' | 'canvas';
  // Lobby info
  workspaceName?: string;
  canvasCount?: number;
  // Canvas transport
  transportStatus?: TransportStatus;
  bpm?: number;
  masterVolume?: number;
  beatPosition?: number;
  elapsedSeconds?: number;
  onPlay?: () => void;
  onPause?: () => void;
  onStop?: () => void;
  onChangeBpm?: (bpm: number) => void;
  onChangeVolume?: (vol: number) => void;
}

export const BottomBar: React.FC<BottomBarProps> = ({
  mode,
  workspaceName,
  canvasCount = 0,
  transportStatus = 'stopped',
  bpm = 112,
  masterVolume = 0.72,
  beatPosition = 0,
  elapsedSeconds = 0,
  onPlay,
  onPause,
  onStop,
  onChangeBpm,
  onChangeVolume,
}) => {
  const { label, bindHover } = useHoverLabel();
  const [displayedLabel, setDisplayedLabel] = useState<string>('');
  const [visible, setVisible] = useState<boolean>(false);

  // Smooth fade-in and fade-out while retaining last text during fade-out
  useEffect(() => {
    if (label && label.trim().length > 0) {
      setDisplayedLabel(label);
      setVisible(true);
    } else {
      setVisible(false);
    }
  }, [label]);

  const bar = Math.floor(beatPosition / 4) + 1;
  const beat = (Math.floor(beatPosition) % 4) + 1;
  const sub = Math.floor((beatPosition % 1) * 4) + 1;

  return (
    <footer
      data-testid="bottom-bar"
      className="relative h-12 shrink-0 border-t border-[#272f26] bg-[#121611] px-4 sm:px-5 grid grid-cols-[1fr_auto_1fr] items-center gap-3 z-40"
    >
      {/* Left zone */}
      <div className="flex items-center gap-2 min-w-0">
        {mode === 'canvas' ? (
          <>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                data-testid="transport-play-button"
                aria-label="Play"
                aria-pressed={transportStatus === 'playing'}
                onClick={onPlay}
                {...bindHover('Play')}
                className={`w-8 h-8 rounded-md border flex items-center justify-center transition-colors cursor-pointer ${
                  transportStatus === 'playing'
                    ? 'bg-[#b7ef70] border-[#b7ef70] text-[#141c10]'
                    : 'bg-[#1c231a] border-[#313d2e] text-[#b7ef70] hover:bg-[#263122]'
                }`}
              >
                <Play className="w-3.5 h-3.5 fill-current translate-x-[0.5px]" />
              </button>

              <button
                type="button"
                data-testid="transport-pause-button"
                aria-label="Pause"
                aria-pressed={transportStatus === 'paused'}
                onClick={onPause}
                {...bindHover('Pause')}
                className={`w-8 h-8 rounded-md border flex items-center justify-center transition-colors cursor-pointer ${
                  transportStatus === 'paused'
                    ? 'bg-[#f0c96d] border-[#f0c96d] text-[#1a160c]'
                    : 'bg-[#1c231a] border-[#313d2e] text-[#cdd7c6] hover:text-[#f0c96d] hover:border-[#6a5b32]'
                }`}
              >
                <Pause className="w-3.5 h-3.5 fill-current" />
              </button>

              <button
                type="button"
                data-testid="transport-stop-button"
                aria-label="Stop"
                onClick={onStop}
                {...bindHover('Stop')}
                className="w-8 h-8 rounded-md border border-[#313d2e] bg-[#1c231a] text-[#cdd7c6] hover:text-[#f0a594] hover:border-[#5b3d35] flex items-center justify-center transition-colors cursor-pointer"
              >
                <Square className="w-3 h-3 fill-current" />
              </button>
            </div>

            <div className="hidden sm:flex items-center gap-2 pl-2 border-l border-[#262f25] font-mono text-[11px] tabular-nums text-[#cfd8c8] whitespace-nowrap">
              <span data-testid="transport-bar-readout">
                {String(bar).padStart(2, '0')}.{beat}.{sub}
              </span>
              <span className="text-[#5d6958]" aria-hidden="true">/</span>
              <span data-testid="transport-time-readout" className="text-[#95a28f]">
                {formatTimeClock(elapsedSeconds)}
              </span>
            </div>
          </>
        ) : (
          <div className="flex items-center gap-2 font-mono text-[11px] text-[#7f8c79] tabular-nums whitespace-nowrap truncate">
            <span>{workspaceName || 'default'}</span>
            <span aria-hidden="true">·</span>
            <span>{canvasCount}</span>
          </div>
        )}
      </div>

      {/* Center zone: Fading hover label */}
      <div
        className="flex items-center justify-center min-w-[160px] max-w-[42vw] px-2 pointer-events-none select-none"
        aria-live="polite"
      >
        <span
          data-testid="bottom-hover-label"
          className={`font-mono text-xs tracking-[0.04em] text-[#e6efe0] whitespace-nowrap truncate transition-opacity duration-200 ease-out ${
            visible ? 'opacity-100' : 'opacity-0'
          }`}
        >
          {displayedLabel}
        </span>
      </div>

      {/* Right zone */}
      <div className="flex items-center justify-end gap-2.5 min-w-0">
        {mode === 'canvas' ? (
          <>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                aria-label="Decrease BPM"
                onClick={() => onChangeBpm?.(Math.max(40, bpm - 1))}
                {...bindHover('Decrease BPM')}
                className="w-6 h-6 rounded bg-[#1b2119] border border-[#2c362a] flex items-center justify-center text-[#aebba6] hover:text-[#b7ef70] cursor-pointer"
              >
                <Minus className="w-3 h-3" />
              </button>
              <input
                type="number"
                aria-label="Tempo BPM"
                min={40}
                max={240}
                value={bpm}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (Number.isFinite(val)) onChangeBpm?.(Math.max(40, Math.min(240, Math.round(val))));
                }}
                {...bindHover('Tempo (BPM)')}
                className="w-10 bg-transparent text-center font-mono font-semibold text-xs tabular-nums text-[#edf2e8] focus:outline-none focus:text-[#b7ef70]"
              />
              <button
                type="button"
                aria-label="Increase BPM"
                onClick={() => onChangeBpm?.(Math.min(240, bpm + 1))}
                {...bindHover('Increase BPM')}
                className="w-6 h-6 rounded bg-[#1b2119] border border-[#2c362a] flex items-center justify-center text-[#aebba6] hover:text-[#b7ef70] cursor-pointer"
              >
                <Plus className="w-3 h-3" />
              </button>
            </div>

            <div className="hidden md:flex items-center gap-2 pl-2 border-l border-[#262f25] shrink-0">
              <button
                type="button"
                aria-label={masterVolume > 0 ? 'Mute output' : 'Unmute output'}
                onClick={() => onChangeVolume?.(masterVolume > 0 ? 0 : 0.72)}
                {...bindHover(masterVolume > 0 ? 'Mute output' : 'Unmute output')}
                className="text-[#98a492] hover:text-[#b7ef70] cursor-pointer"
              >
                {masterVolume > 0 ? (
                  <Volume2 className="w-3.5 h-3.5" />
                ) : (
                  <VolumeX className="w-3.5 h-3.5 text-[#d59684]" />
                )}
              </button>
              <input
                type="range"
                aria-label="Master volume"
                min="0"
                max="1"
                step="0.02"
                value={masterVolume}
                onChange={(e) => onChangeVolume?.(Number(e.target.value))}
                {...bindHover(`Master volume ${Math.round(masterVolume * 100)}%`)}
                className="loop-slider w-20"
              />
            </div>
          </>
        ) : (
          <div className="w-4" aria-hidden="true" />
        )}
      </div>
    </footer>
  );
};
