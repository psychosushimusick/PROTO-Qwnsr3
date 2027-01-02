import React, { useEffect, useRef, useState } from 'react';
import { Play, Pause, Square, Volume2, VolumeX, Minus, Plus } from 'lucide-react';
import type { TimeSignature, TransportStatus } from '../types/loop';
import { formatTimeClock } from '../utils/loopMath';
import {
  MAX_BPM,
  MIN_BPM,
  clampBpm,
  computeTapTempo,
  formatBarBeatSub,
} from '../utils/dawMath';
import { useHoverLabelActions, useHoverLabelValue } from './HoverLabelContext';
import type { ViewportLayoutMode } from '../utils/useViewportLayout';

const HoverLabelReadout: React.FC = React.memo(() => {
  const label = useHoverLabelValue();
  const [displayedLabel, setDisplayedLabel] = useState<string>('');
  const [visible, setVisible] = useState<boolean>(false);

  useEffect(() => {
    if (label && label.trim().length > 0) {
      setDisplayedLabel(label);
      setVisible(true);
    } else {
      setVisible(false);
    }
  }, [label]);

  return (
    <div
      className="hidden lg:flex items-center justify-center min-w-[140px] max-w-[38vw] px-2 pointer-events-none select-none"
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
  );
});
HoverLabelReadout.displayName = 'HoverLabelReadout';

interface BottomBarProps {
  mode: 'lobby' | 'canvas';
  layoutMode?: ViewportLayoutMode;
  // Lobby info
  workspaceName?: string;
  canvasCount?: number;
  lastSavedAt?: number | null;
  // Canvas transport
  transportStatus?: TransportStatus;
  bpm?: number;
  timeSignature?: TimeSignature;
  metronomeEnabled?: boolean;
  metronomeFlash?: 'accent' | 'beat' | null;
  countInBeatsRemaining?: number;
  masterVolume?: number;
  beatPosition?: number;
  elapsedSeconds?: number;
  onPlay?: () => void;
  onPause?: () => void;
  onStop?: () => void;
  onChangeBpm?: (bpm: number, commitImmediate?: boolean) => void;
  onToggleMetronome?: () => void;
  onChangeVolume?: (vol: number) => void;
}

function formatSavedClock(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
}

export const BottomBar: React.FC<BottomBarProps> = React.memo(({
  mode,
  layoutMode = 'desktop',
  workspaceName,
  canvasCount = 0,
  lastSavedAt = null,
  transportStatus = 'stopped',
  bpm = 112,
  timeSignature = '4/4',
  metronomeEnabled = false,
  metronomeFlash = null,
  countInBeatsRemaining = 0,
  masterVolume = 0.72,
  beatPosition = 0,
  elapsedSeconds = 0,
  onPlay,
  onPause,
  onStop,
  onChangeBpm,
  onToggleMetronome,
  onChangeVolume,
}) => {
  const { bindHover } = useHoverLabelActions();
  const [bpmDraft, setBpmDraft] = useState<string>(String(bpm));
  const [bpmFocused, setBpmFocused] = useState(false);
  const tapTimesRef = useRef<number[]>([]);

  const isPhoneLandscape = layoutMode === 'phone-landscape';
  const isPhonePortrait = layoutMode === 'phone-portrait';
  const transportBtnSize = isPhoneLandscape ? 'w-7 h-7' : 'w-8 h-8';

  useEffect(() => {
    if (!bpmFocused) {
      setBpmDraft(String(bpm));
    }
  }, [bpm, bpmFocused]);

  const commitBpmDraft = (raw: string) => {
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) {
      setBpmDraft(String(bpm));
      return;
    }
    const next = clampBpm(parsed);
    setBpmDraft(String(next));
    onChangeBpm?.(next, true);
  };

  const handleTapTempo = () => {
    const now = performance.now();
    const prev = tapTimesRef.current.filter((t) => now - t < 2500);
    prev.push(now);
    tapTimesRef.current = prev.slice(-8);
    const tapped = computeTapTempo(tapTimesRef.current);
    if (tapped !== null) {
      const next = clampBpm(tapped);
      setBpmDraft(String(next));
      onChangeBpm?.(next, true);
    }
  };

  const readout = formatBarBeatSub(beatPosition, timeSignature);

  return (
    <footer
      data-testid="bottom-bar"
      className={`relative shrink-0 border-t border-[#272f26] bg-[#121611] safe-x safe-bottom flex items-center justify-between lg:grid lg:grid-cols-[1fr_auto_1fr] gap-2 sm:gap-3 z-40 ${
        isPhoneLandscape ? 'min-h-10 py-1' : 'min-h-12 py-1.5'
      }`}
    >
      {/* Left zone */}
      <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
        {mode === 'canvas' ? (
          <>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                data-testid="transport-play-button"
                aria-label="Play"
                aria-pressed={transportStatus === 'playing'}
                onClick={onPlay}
                {...bindHover('Play (Space)')}
                className={`${transportBtnSize} rounded-md border flex items-center justify-center transition-colors cursor-pointer ${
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
                className={`${transportBtnSize} rounded-md border flex items-center justify-center transition-colors cursor-pointer ${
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
                className={`${transportBtnSize} rounded-md border border-[#313d2e] bg-[#1c231a] text-[#cdd7c6] hover:text-[#f0a594] hover:border-[#5b3d35] flex items-center justify-center transition-colors cursor-pointer`}
              >
                <Square className="w-3 h-3 fill-current" />
              </button>
            </div>

            <div className="hidden sm:flex items-center gap-2 pl-2 border-l border-[#262f25] font-mono text-[11px] tabular-nums text-[#cfd8c8] whitespace-nowrap">
              {countInBeatsRemaining > 0 ? (
                <span data-testid="transport-countin-readout" className="text-[#f0c96d] font-semibold">
                  IN {Math.ceil(countInBeatsRemaining)}
                </span>
              ) : (
                <span data-testid="transport-bar-readout">
                  {readout}
                </span>
              )}
              <span className="text-[#788573] text-[10px]" data-testid="transport-timesig-readout">
                {timeSignature}
              </span>
              <span className="text-[#5d6958] hidden md:inline" aria-hidden="true">/</span>
              <span data-testid="transport-time-readout" className="text-[#95a28f] hidden md:inline">
                {formatTimeClock(elapsedSeconds)}
              </span>
            </div>
          </>
        ) : (
          <div className="flex items-center gap-2 font-mono text-[11px] text-[#7f8c79] tabular-nums whitespace-nowrap truncate">
            <span>{workspaceName || 'default'}</span>
            <span aria-hidden="true">·</span>
            <span>{canvasCount}</span>
            {lastSavedAt && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-[#7da365]">Saved {formatSavedClock(lastSavedAt)}</span>
              </>
            )}
          </div>
        )}
      </div>

      {/* Center zone: Isolated fading hover label (desktop only so phones never get crushed) */}
      <HoverLabelReadout />

      {/* Right zone */}
      <div className="flex items-center justify-end gap-1.5 sm:gap-2 min-w-0">
        {mode === 'canvas' ? (
          <>
            {onToggleMetronome && (
              <button
                type="button"
                data-testid="bottom-metronome-btn"
                aria-label={metronomeEnabled ? 'Disable metronome' : 'Enable metronome'}
                aria-pressed={metronomeEnabled}
                onClick={onToggleMetronome}
                {...bindHover(metronomeEnabled ? 'Metronome ON' : 'Metronome OFF')}
                className={`h-7 px-2 rounded border font-mono text-[10px] flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors ${
                  metronomeEnabled
                    ? 'border-[#506a3f] bg-[#212c1d] text-[#b7ef70]'
                    : 'border-[#2c362a] bg-[#1b2119] text-[#98a492] hover:text-white'
                }`}
              >
                <span
                  data-testid="metronome-flash-led"
                  className={`w-2 h-2 rounded-full transition-transform duration-75 ${
                    metronomeFlash === 'accent'
                      ? 'bg-[#f0c96d] scale-125 shadow-[0_0_8px_#f0c96d]'
                      : metronomeFlash === 'beat'
                        ? 'bg-[#b7ef70] scale-110 shadow-[0_0_6px_#b7ef70]'
                        : metronomeEnabled
                          ? 'bg-[#4f6d3d]'
                          : 'bg-[#364036]'
                  }`}
                  aria-hidden="true"
                />
                <span className={isPhonePortrait ? 'hidden min-[380px]:inline' : 'inline'}>Click</span>
              </button>
            )}

            <button
              type="button"
              data-testid="tap-tempo-btn"
              aria-label="Tap tempo"
              onClick={handleTapTempo}
              {...bindHover('Tap repeatedly to set tempo')}
              className="hidden sm:flex h-6 px-1.5 rounded border border-[#2c362a] bg-[#1b2119] text-[#aebba6] hover:text-[#b7ef70] hover:border-[#4d683e] font-mono text-[10px] items-center cursor-pointer shrink-0"
            >
              Tap
            </button>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                aria-label="Decrease BPM"
                onClick={() => onChangeBpm?.(clampBpm(bpm - 1), true)}
                {...bindHover('Decrease BPM')}
                className="w-6 h-6 rounded bg-[#1b2119] border border-[#2c362a] flex items-center justify-center text-[#aebba6] hover:text-[#b7ef70] cursor-pointer"
              >
                <Minus className="w-3 h-3" />
              </button>
              {(() => {
                const hoverProps = bindHover(`Tempo (${MIN_BPM}–${MAX_BPM} BPM) · Enter to commit`);
                return (
                  <input
                    type="number"
                    inputMode="numeric"
                    data-testid="bpm-input"
                    aria-label="Tempo BPM"
                    min={MIN_BPM}
                    max={MAX_BPM}
                    value={bpmDraft}
                    onMouseEnter={hoverProps.onMouseEnter}
                    onMouseLeave={hoverProps.onMouseLeave}
                    onFocus={() => {
                      hoverProps.onFocus();
                      setBpmFocused(true);
                      setBpmDraft(String(bpm));
                    }}
                    onChange={(e) => setBpmDraft(e.target.value)}
                    onBlur={() => {
                      hoverProps.onBlur();
                      setBpmFocused(false);
                      commitBpmDraft(bpmDraft);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        commitBpmDraft((e.target as HTMLInputElement).value);
                        (e.target as HTMLInputElement).blur();
                      } else if (e.key === 'Escape') {
                        setBpmDraft(String(bpm));
                        (e.target as HTMLInputElement).blur();
                      }
                    }}
                    className="w-11 bg-[#171d16] border border-[#2c362a] rounded px-1 py-0.5 text-center font-mono font-semibold text-xs tabular-nums text-[#edf2e8] focus:outline-none focus:border-[#b7ef70] focus:text-[#b7ef70]"
                  />
                );
              })()}
              <button
                type="button"
                aria-label="Increase BPM"
                onClick={() => onChangeBpm?.(clampBpm(bpm + 1), true)}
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
});
BottomBar.displayName = 'BottomBar';
