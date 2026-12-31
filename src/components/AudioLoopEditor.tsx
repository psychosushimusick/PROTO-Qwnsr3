import React, { useEffect, useRef, useState } from 'react';
import {
  Upload,
  Mic,
  Square,
  Scissors,
  FlipHorizontal2,
  ArrowLeftRight,
  Clock,
} from 'lucide-react';
import type { AudioLoopData, LoopNode } from '../types/loop';
import {
  clampDurationSeconds,
  formatTimeClock,
  getAudioPlayableDurationSec,
  getEffectiveDurationSeconds,
  secondsToBeats,
} from '../utils/loopMath';
import { synthEngine } from '../audio/synthEngine';
import { hardwareIoEngine } from '../audio/hardwareIoEngine';
import { transportEngine } from '../engine/transportEngine';
import { useHoverLabel } from './HoverLabelContext';

interface AudioLoopEditorProps {
  folderName: string;
  loop: LoopNode;
  bpm: number;
  onUpdateLoop: (loopId: string, patch: Partial<LoopNode>) => void;
}

export const AudioLoopEditor: React.FC<AudioLoopEditorProps> = ({
  folderName,
  loop,
  bpm,
  onUpdateLoop,
}) => {
  const { bindHover } = useHoverLabel();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const waveCanvasRef = useRef<HTMLCanvasElement>(null);
  const playheadRef = useRef<HTMLDivElement>(null);
  const dragHandleRef = useRef<'start' | 'end' | null>(null);
  const audioStreamRef = useRef<MediaStream | null>(null);
  const captureNodeRef = useRef<ScriptProcessorNode | null>(null);
  const captureSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);

  const [isRecording, setIsRecording] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const audio: AudioLoopData = loop.audio ?? {
    assetPath: null,
    fileName: null,
    originalDurationSec: 0,
    trimStart: 0,
    trimEnd: 1,
    reverse: false,
    stretchRatio: 1,
    pitchSemitones: 0,
    fadeInSec: 0.01,
    fadeOutSec: 0.02,
    waveformPeaks: [],
  };

  const patchAudio = (patch: Partial<AudioLoopData>) => {
    onUpdateLoop(loop.id, {
      audio: {
        ...audio,
        ...patch,
      },
    });
  };

  // Preload & decode audio asset on selection so playback & waveform stay ready
  useEffect(() => {
    if (!audio.assetPath) return;
    let active = true;
    void synthEngine.loadAudioAsset(folderName, audio.assetPath).then((buf) => {
      if (!active || !buf) return;
      if (audio.originalDurationSec <= 0 || !audio.waveformPeaks || audio.waveformPeaks.length === 0) {
        const data = buf.getChannelData(0);
        const bins = 96;
        const step = data.length / bins;
        const peaks: number[] = [];
        let maxV = 0.0001;
        for (let i = 0; i < bins; i++) {
          const s = Math.floor(i * step);
          const e = Math.min(data.length, Math.max(s + 1, Math.floor((i + 1) * step)));
          let m = 0;
          for (let j = s; j < e; j++) {
            const v = Math.abs(data[j]);
            if (v > m) m = v;
          }
          if (m > maxV) maxV = m;
          peaks.push(m);
        }
        onUpdateLoop(loop.id, {
          audio: {
            ...audio,
            originalDurationSec: Number(buf.duration.toFixed(4)),
            waveformPeaks: peaks.map((p) => Number((p / maxV).toFixed(3))),
          },
        });
      }
    });
    return () => {
      active = false;
    };
  }, [folderName, audio.assetPath, loop.id]);

  // Draw waveform canvas
  useEffect(() => {
    const canvas = waveCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    // Background
    ctx.fillStyle = '#111611';
    ctx.fillRect(0, 0, w, h);

    const peaks = audio.waveformPeaks ?? [];
    if (peaks.length === 0) {
      ctx.strokeStyle = '#2b3629';
      ctx.beginPath();
      ctx.moveTo(0, h / 2);
      ctx.lineTo(w, h / 2);
      ctx.stroke();
      return;
    }

    const trimStartX = audio.trimStart * w;
    const trimEndX = audio.trimEnd * w;

    // Selected region tint
    ctx.fillStyle = 'rgba(123, 211, 232, 0.08)';
    ctx.fillRect(trimStartX, 0, Math.max(2, trimEndX - trimStartX), h);

    // Draw bars (flipped when reversed!)
    const barW = w / peaks.length;
    for (let i = 0; i < peaks.length; i++) {
      const sampleIdx = audio.reverse ? peaks.length - 1 - i : i;
      const amp = peaks[sampleIdx] ?? 0;
      const x = i * barW;
      const barH = Math.max(2, amp * (h - 10));
      const inSelection = x + barW >= trimStartX && x <= trimEndX;
      ctx.fillStyle = inSelection ? '#7bd3e8' : '#394649';
      ctx.fillRect(x + 0.5, (h - barH) / 2, Math.max(1, barW - 1), barH);
    }

    // Dim excluded regions outside trim handles
    ctx.fillStyle = 'rgba(12, 16, 12, 0.62)';
    ctx.fillRect(0, 0, trimStartX, h);
    ctx.fillRect(trimEndX, 0, Math.max(0, w - trimEndX), h);

    // Trim handle lines
    ctx.fillStyle = '#e4f6fa';
    ctx.fillRect(Math.max(0, trimStartX - 1), 0, 2, h);
    ctx.fillRect(Math.min(w - 2, trimEndX - 1), 0, 2, h);
  }, [audio.waveformPeaks, audio.trimStart, audio.trimEnd, audio.reverse]);

  // Smooth 60fps live playhead line synced with transportEngine
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const el = playheadRef.current;
      if (el) {
        const rt = transportEngine.getRuntime(loop.id);
        const active = (rt.isRootPlaying || rt.isTriggeredRunning || rt.isAuditioning) && !rt.isReceivingInput;
        if (active) {
          const p = rt.isAuditioning ? rt.auditionPhase : rt.phase;
          const pos = audio.trimStart + p * (audio.trimEnd - audio.trimStart);
          el.style.opacity = '1';
          el.style.left = `${(pos * 100).toFixed(2)}%`;
        } else {
          el.style.opacity = '0';
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [loop.id, audio.trimStart, audio.trimEnd]);

  // Cleanup any live mic stream if unmounted while listening
  useEffect(() => {
    return () => {
      if (captureNodeRef.current) {
        captureNodeRef.current.disconnect();
        captureNodeRef.current = null;
      }
      if (captureSourceRef.current) {
        captureSourceRef.current.disconnect();
        captureSourceRef.current = null;
      }
      if (audioStreamRef.current) {
        audioStreamRef.current.getTracks().forEach((t) => t.stop());
        audioStreamRef.current = null;
        transportEngine.endExternalInput(loop.id);
      }
    };
  }, [loop.id]);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const imported = await synthEngine.importAudioBlob(folderName, 'audio', file.name, file);
      const durSec = clampDurationSeconds(imported.originalDurationSec);
      onUpdateLoop(loop.id, {
        durationMode: 'time',
        durationSeconds: durSec,
        durationBeats: Number(secondsToBeats(durSec, bpm).toFixed(4)),
        muteSound: false,
        audio: {
          ...audio,
          assetPath: imported.assetPath,
          fileName: imported.fileName,
          originalDurationSec: imported.originalDurationSec,
          trimStart: 0,
          trimEnd: 1,
          reverse: false,
          stretchRatio: 1,
          waveformPeaks: imported.waveformPeaks,
        },
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Audio import failed');
    } finally {
      setBusy(false);
    }
  };

  /**
   * Retrospective audio input capture:
   * Keeps accepting audio into a rolling ring buffer sized to this loop's duration.
   * When stopped, the exact trailing loop-duration segment is saved & committed.
   */
  const handleToggleRecord = async () => {
    if (isRecording) {
      if (captureNodeRef.current) {
        captureNodeRef.current.disconnect();
        captureNodeRef.current = null;
      }
      if (captureSourceRef.current) {
        captureSourceRef.current.disconnect();
        captureSourceRef.current = null;
      }
      if (audioStreamRef.current) {
        audioStreamRef.current.getTracks().forEach((t) => t.stop());
        audioStreamRef.current = null;
      }
      setIsRecording(false);
      transportEngine.endExternalInput(loop.id);
      return;
    }

    setErrorMsg(null);
    try {
      const ctx = synthEngine.ensureContext();
      if (!ctx) {
        setErrorMsg('Audio context unavailable');
        return;
      }
      const selectedDeviceId = hardwareIoEngine.resolveInputDeviceId(loop.audioInputBusId);
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: selectedDeviceId ? { deviceId: { exact: selectedDeviceId } } : true,
      });
      const source = ctx.createMediaStreamSource(stream);
      const processor = ctx.createScriptProcessor(2048, 1, 1);

      transportEngine.beginExternalInput(loop.id, ctx.sampleRate);

      processor.onaudioprocess = (ev) => {
        const input = ev.inputBuffer.getChannelData(0);
        // Copy chunk so ring buffer holds immutable samples
        transportEngine.pushExternalAudioChunk(loop.id, new Float32Array(input), ctx.sampleRate);
      };

      source.connect(processor);
      // Connect to destination with silent output so onaudioprocess fires without feedback howl
      const silentGain = ctx.createGain();
      silentGain.gain.value = 0;
      processor.connect(silentGain);
      silentGain.connect(ctx.destination);

      audioStreamRef.current = stream;
      captureSourceRef.current = source;
      captureNodeRef.current = processor;
      setIsRecording(true);
    } catch {
      setErrorMsg('Microphone unavailable');
    }
  };

  const handleCrop = async () => {
    if (!audio.assetPath) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const cropped = await synthEngine.cropAudioAsset(folderName, audio);
      if (cropped) {
        patchAudio({
          assetPath: cropped.assetPath,
          fileName: cropped.fileName,
          originalDurationSec: cropped.originalDurationSec,
          trimStart: 0,
          trimEnd: 1,
          reverse: false,
          waveformPeaks: cropped.waveformPeaks,
        });
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Crop failed');
    } finally {
      setBusy(false);
    }
  };

  const handleFitStretchToLoop = () => {
    if (audio.originalDurationSec <= 0) return;
    const span = Math.max(0.01, audio.trimEnd - audio.trimStart);
    const selectedDur = audio.originalDurationSec * span;
    const targetDur = getEffectiveDurationSeconds(loop, bpm);
    const ratio = Math.max(0.25, Math.min(4, targetDur / Math.max(0.02, selectedDur)));
    patchAudio({ stretchRatio: Number(ratio.toFixed(3)) });
  };

  const handleSetLoopFromAudio = () => {
    if (audio.originalDurationSec <= 0) return;
    const playable = clampDurationSeconds(getAudioPlayableDurationSec(audio));
    onUpdateLoop(loop.id, {
      durationMode: 'time',
      durationSeconds: playable,
      durationBeats: Number(secondsToBeats(playable, bpm).toFixed(4)),
    });
  };

  const onWavePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const norm = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const dStart = Math.abs(norm - audio.trimStart);
    const dEnd = Math.abs(norm - audio.trimEnd);
    dragHandleRef.current = dStart <= dEnd ? 'start' : 'end';
    e.currentTarget.setPointerCapture(e.pointerId);
    if (dragHandleRef.current === 'start') {
      patchAudio({ trimStart: Math.min(audio.trimEnd - 0.02, norm) });
    } else {
      patchAudio({ trimEnd: Math.max(audio.trimStart + 0.02, norm) });
    }
  };

  const onWavePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragHandleRef.current) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const norm = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    if (dragHandleRef.current === 'start') {
      patchAudio({ trimStart: Number(Math.max(0, Math.min(audio.trimEnd - 0.02, norm)).toFixed(4)) });
    } else {
      patchAudio({ trimEnd: Number(Math.min(1, Math.max(audio.trimStart + 0.02, norm)).toFixed(4)) });
    }
  };

  const onWavePointerUp = () => {
    dragHandleRef.current = null;
  };

  const playableSec = audio.originalDurationSec > 0 ? getAudioPlayableDurationSec(audio) : 0;

  return (
    <div className="p-3.5 border-b border-[#262e24] space-y-3" data-testid="audio-loop-editor">
      {/* Asset info & action icons */}
      <div className="flex items-center justify-between gap-2">
        <span className="font-mono text-[10px] text-[#7bd3e8] truncate">
          {audio.fileName || 'No audio'}
        </span>
        <div className="flex items-center gap-1 shrink-0">
          <input
            ref={fileInputRef}
            type="file"
            accept="audio/*"
            onChange={(e) => void handleFileChange(e)}
            className="hidden"
          />
          <button
            type="button"
            aria-label="Import audio file"
            disabled={busy}
            onClick={() => fileInputRef.current?.click()}
            {...bindHover('Import audio')}
            className="w-7 h-7 rounded border border-[#2d3b3e] bg-[#172123] text-[#7bd3e8] hover:bg-[#203034] flex items-center justify-center cursor-pointer disabled:opacity-40"
          >
            <Upload className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            aria-label={isRecording ? 'Stop recording' : 'Record audio'}
            disabled={busy}
            onClick={() => void handleToggleRecord()}
            {...bindHover(isRecording ? 'Stop recording' : 'Record audio')}
            className={`w-7 h-7 rounded border flex items-center justify-center cursor-pointer disabled:opacity-40 ${
              isRecording
                ? 'border-[#b95a4b] bg-[#3b201c] text-[#f59c8b]'
                : 'border-[#2d3b3e] bg-[#172123] text-[#c7d5d8] hover:text-[#f59c8b]'
            }`}
          >
            {isRecording ? <Square className="w-3 h-3 fill-current" /> : <Mic className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {/* Waveform with draggable trim handles & live playhead */}
      <div
        className="relative h-20 rounded-lg overflow-hidden border border-[#2a3638] cursor-ew-resize select-none"
        onPointerDown={onWavePointerDown}
        onPointerMove={onWavePointerMove}
        onPointerUp={onWavePointerUp}
        onPointerCancel={onWavePointerUp}
        {...bindHover('Drag waveform to cut selection')}
      >
        <canvas ref={waveCanvasRef} width={270} height={80} className="w-full h-full block" />
        <div
          ref={playheadRef}
          className="pointer-events-none absolute top-0 bottom-0 w-[2px] bg-[#f4f8f0] shadow-[0_0_8px_rgba(255,255,255,0.65)]"
          style={{ left: '0%', opacity: 0 }}
        />
      </div>

      {/* Cut / Reverse / Fit / Sync duration icon strip */}
      <div className="flex items-center justify-between gap-1.5">
        <div className="flex items-center gap-1">
          <button
            type="button"
            data-testid="audio-crop-btn"
            aria-label="Cut selection"
            disabled={!audio.assetPath || busy}
            onClick={() => void handleCrop()}
            {...bindHover('Cut & save selection')}
            className="w-7 h-7 rounded border border-[#2e3a3c] bg-[#1a2223] text-[#cde5ea] hover:text-[#7bd3e8] hover:border-[#49727b] flex items-center justify-center cursor-pointer disabled:opacity-35"
          >
            <Scissors className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            data-testid="audio-reverse-btn"
            aria-label="Reverse audio"
            aria-pressed={audio.reverse}
            disabled={!audio.assetPath}
            onClick={() => patchAudio({ reverse: !audio.reverse })}
            {...bindHover(audio.reverse ? 'Reverse on' : 'Reverse')}
            className={`w-7 h-7 rounded border flex items-center justify-center cursor-pointer disabled:opacity-35 ${
              audio.reverse
                ? 'border-[#7bd3e8] bg-[#1f343a] text-[#7bd3e8]'
                : 'border-[#2e3a3c] bg-[#1a2223] text-[#cde5ea] hover:text-[#7bd3e8]'
            }`}
          >
            <FlipHorizontal2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            aria-label="Stretch audio to match loop duration"
            disabled={!audio.assetPath}
            onClick={handleFitStretchToLoop}
            {...bindHover('Elongate to loop length')}
            className="w-7 h-7 rounded border border-[#2e3a3c] bg-[#1a2223] text-[#cde5ea] hover:text-[#7bd3e8] flex items-center justify-center cursor-pointer disabled:opacity-35"
          >
            <ArrowLeftRight className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            aria-label="Set loop length from audio"
            disabled={!audio.assetPath}
            onClick={handleSetLoopFromAudio}
            {...bindHover('Set loop length from audio')}
            className="w-7 h-7 rounded border border-[#2e3a3c] bg-[#1a2223] text-[#cde5ea] hover:text-[#7bd3e8] flex items-center justify-center cursor-pointer disabled:opacity-35"
          >
            <Clock className="w-3.5 h-3.5" />
          </button>
        </div>

        <span className="font-mono text-[10px] tabular-nums text-[#95aab0]">
          {formatTimeClock(playableSec)}
        </span>
      </div>

      {/* Trim range numeric sliders */}
      <div className="grid grid-cols-2 gap-2.5">
        <div>
          <div className="flex justify-between font-mono text-[10px] text-[#8d9a87] mb-1">
            <span>Start</span>
            <span className="tabular-nums text-[#cde5ea]">{Math.round(audio.trimStart * 100)}%</span>
          </div>
          <input
            type="range"
            aria-label="Audio trim start"
            min="0"
            max="0.98"
            step="0.01"
            value={audio.trimStart}
            onChange={(e) => {
              const v = Math.min(audio.trimEnd - 0.02, Number(e.target.value));
              patchAudio({ trimStart: Number(Math.max(0, v).toFixed(3)) });
            }}
            className="loop-slider w-full"
          />
        </div>
        <div>
          <div className="flex justify-between font-mono text-[10px] text-[#8d9a87] mb-1">
            <span>End</span>
            <span className="tabular-nums text-[#cde5ea]">{Math.round(audio.trimEnd * 100)}%</span>
          </div>
          <input
            type="range"
            aria-label="Audio trim end"
            min="0.02"
            max="1"
            step="0.01"
            value={audio.trimEnd}
            onChange={(e) => {
              const v = Math.max(audio.trimStart + 0.02, Number(e.target.value));
              patchAudio({ trimEnd: Number(Math.min(1, v).toFixed(3)) });
            }}
            className="loop-slider w-full"
          />
        </div>
      </div>

      {/* Elongate (Stretch) & Pitch */}
      <div className="space-y-2.5">
        <div>
          <div className="flex justify-between font-mono text-[10px] text-[#8d9a87] mb-1">
            <label htmlFor="audio-stretch">Elongate</label>
            <span className="tabular-nums text-[#cde5ea]">{audio.stretchRatio.toFixed(2)}×</span>
          </div>
          <input
            id="audio-stretch"
            data-testid="audio-stretch-slider"
            type="range"
            min="0.25"
            max="4"
            step="0.05"
            value={audio.stretchRatio}
            onChange={(e) => patchAudio({ stretchRatio: Number(e.target.value) })}
            className="loop-slider w-full"
          />
        </div>

        <div>
          <div className="flex justify-between font-mono text-[10px] text-[#8d9a87] mb-1">
            <label htmlFor="audio-pitch">Pitch</label>
            <span className="tabular-nums text-[#cde5ea]">
              {audio.pitchSemitones > 0 ? `+${audio.pitchSemitones}` : audio.pitchSemitones} st
            </span>
          </div>
          <input
            id="audio-pitch"
            type="range"
            min="-24"
            max="24"
            step="1"
            value={audio.pitchSemitones}
            onChange={(e) => patchAudio({ pitchSemitones: Number(e.target.value) })}
            className="loop-slider w-full"
          />
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <div>
            <div className="flex justify-between font-mono text-[10px] text-[#8d9a87] mb-1">
              <span>Fade in</span>
              <span className="tabular-nums text-[#cde5ea]">{audio.fadeInSec.toFixed(2)}s</span>
            </div>
            <input
              type="range"
              aria-label="Audio fade in"
              min="0"
              max="1"
              step="0.01"
              value={audio.fadeInSec}
              onChange={(e) => patchAudio({ fadeInSec: Number(e.target.value) })}
              className="loop-slider w-full"
            />
          </div>
          <div>
            <div className="flex justify-between font-mono text-[10px] text-[#8d9a87] mb-1">
              <span>Fade out</span>
              <span className="tabular-nums text-[#cde5ea]">{audio.fadeOutSec.toFixed(2)}s</span>
            </div>
            <input
              type="range"
              aria-label="Audio fade out"
              min="0"
              max="1"
              step="0.01"
              value={audio.fadeOutSec}
              onChange={(e) => patchAudio({ fadeOutSec: Number(e.target.value) })}
              className="loop-slider w-full"
            />
          </div>
        </div>
      </div>

      {errorMsg && (
        <div className="font-mono text-[10px] text-[#f0a594]">{errorMsg}</div>
      )}
    </div>
  );
};
