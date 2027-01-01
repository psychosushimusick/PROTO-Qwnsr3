import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Upload,
  Save,
  Trash2,
  AlignJustify,
  Clock,
  ChevronUp,
  ChevronDown,
} from 'lucide-react';
import type { LoopNode, MidiLoopData, MidiNoteEvent, MidiWaveType } from '../types/loop';
import {
  encodeMidiFile,
  midiPitchToName,
  parseMidiFile,
  quantizeMidiNotes,
} from '../utils/midiCodec';
import { uploadCanvasAssetBytes } from '../utils/workspaceApi';
import { transportEngine } from '../engine/transportEngine';
import { synthEngine } from '../audio/synthEngine';
import { beatsToSeconds } from '../utils/loopMath';
import { useHoverLabelActions } from './HoverLabelContext';

interface MidiLoopEditorProps {
  folderName: string;
  loop: LoopNode;
  bpm: number;
  onUpdateLoop: (loopId: string, patch: Partial<LoopNode>) => void;
}

const WAVE_OPTIONS: MidiWaveType[] = ['sine', 'triangle', 'sawtooth', 'square'];
const GRID_STEPS = 16;
const VISIBLE_ROWS = 12;
const STEP_INDICES = Array.from({ length: GRID_STEPS }, (_, i) => i);
const SHARP_PITCH_CLASSES = new Set([1, 3, 6, 8, 10]);

export const MidiLoopEditor: React.FC<MidiLoopEditorProps> = React.memo(({
  folderName,
  loop,
  bpm,
  onUpdateLoop,
}) => {
  const { bindHover, setLabel } = useHoverLabelActions();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const playheadRef = useRef<HTMLDivElement>(null);

  const [basePitch, setBasePitch] = useState(60); // C4 bottom row
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const midi: MidiLoopData = loop.midi ?? {
    assetPath: null,
    fileName: null,
    wave: 'triangle',
    transpose: 0,
    stretchRatio: 1,
    lengthBeats: 4,
    notes: [],
  };

  const patchMidi = (patch: Partial<MidiLoopData>) => {
    onUpdateLoop(loop.id, {
      midi: {
        ...midi,
        ...patch,
      },
    });
  };

  // Zero-reflow 60fps GPU-composited playhead bar across piano roll.
  // Caches container width via ResizeObserver (eliminates 60fps clientWidth layout thrash)
  // and backs off to low-CPU idle polling when stopped or tab-hidden.
  useEffect(() => {
    let raf = 0;
    let idleTimer: ReturnType<typeof setTimeout> | null = null;
    let stopped = false;
    let wasVisible = false;
    let lastPx = -1;
    let cachedW = playheadRef.current?.parentElement?.clientWidth || 270;

    const container = playheadRef.current?.parentElement ?? null;
    let ro: ResizeObserver | null = null;
    if (container && typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver((entries) => {
        const w = entries[0]?.contentRect?.width;
        if (typeof w === 'number' && w > 0) cachedW = w;
      });
      ro.observe(container);
    }

    const scheduleNext = (active: boolean) => {
      if (stopped) return;
      if (typeof document !== 'undefined' && document.hidden) {
        idleTimer = setTimeout(() => {
          idleTimer = null;
          raf = requestAnimationFrame(tick);
        }, 250);
      } else if (active) {
        raf = requestAnimationFrame(tick);
      } else {
        idleTimer = setTimeout(() => {
          idleTimer = null;
          raf = requestAnimationFrame(tick);
        }, 120);
      }
    };

    const tick = () => {
      if (stopped) return;
      let active = false;
      const el = playheadRef.current;
      if (el) {
        const rt = transportEngine.getRuntime(loop.id);
        active = rt.isRootPlaying || rt.isTriggeredRunning || rt.isAuditioning;
        if (active) {
          const phase = rt.isAuditioning ? rt.auditionPhase : rt.phase;
          const px = Math.round(phase * cachedW * 2) / 2;
          if (!wasVisible) {
            el.style.opacity = '1';
            wasVisible = true;
          }
          if (px !== lastPx) {
            el.style.transform = `translate3d(${px}px, 0, 0)`;
            lastPx = px;
          }
        } else if (wasVisible) {
          el.style.opacity = '0';
          wasVisible = false;
          lastPx = -1;
        }
      }
      scheduleNext(active);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      stopped = true;
      cancelAnimationFrame(raf);
      if (idleTimer !== null) clearTimeout(idleTimer);
      ro?.disconnect();
    };
  }, [loop.id]);

  const stepBeats = Math.max(0.0625, midi.lengthBeats / GRID_STEPS);

  const toggleNoteCell = (pitch: number, stepIndex: number) => {
    const startBeat = stepIndex * stepBeats;
    const existingIdx = midi.notes.findIndex(
      (n) => n.pitch === pitch && Math.abs(n.startBeat - startBeat) < stepBeats * 0.45,
    );
    if (existingIdx >= 0) {
      const next = midi.notes.filter((_, i) => i !== existingIdx);
      patchMidi({ notes: next });
    } else {
      const nextNote: MidiNoteEvent = {
        id: `n-${Date.now().toString(36)}-${Math.floor(Math.random() * 1000)}`,
        pitch,
        startBeat: Number(startBeat.toFixed(4)),
        durationBeats: Number(stepBeats.toFixed(4)),
        velocity: 0.82,
      };
      patchMidi({ notes: [...midi.notes, nextNote] });
      synthEngine.triggerMidiNote(
        Math.max(0, Math.min(127, pitch + midi.transpose)),
        0.22,
        0.82,
        midi.wave,
        loop.volume,
      );
    }
  };

  const handleImportMidi = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const parsed = parseMidiFile(bytes);
      const uploaded = await uploadCanvasAssetBytes(folderName, 'midi', file.name, bytes);
      onUpdateLoop(loop.id, {
        muteSound: false,
        midi: {
          ...midi,
          assetPath: uploaded.assetPath,
          fileName: uploaded.fileName,
          lengthBeats: parsed.lengthBeats,
          notes: parsed.notes,
        },
      });
      if (parsed.notes.length > 0) {
        const minPitch = Math.min(...parsed.notes.map((n) => n.pitch));
        setBasePitch(Math.max(24, Math.min(96, Math.floor(minPitch / 12) * 12)));
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'MIDI import failed');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveMidiFile = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const bytes = encodeMidiFile(midi.notes, bpm, 480);
      const fileName = midi.fileName || `${loop.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'pattern'}.mid`;
      const finalName = fileName.toLowerCase().endsWith('.mid') ? fileName : `${fileName}.mid`;
      const uploaded = await uploadCanvasAssetBytes(folderName, 'midi', finalName, bytes);
      patchMidi({
        assetPath: uploaded.assetPath,
        fileName: uploaded.fileName,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'MIDI save failed');
    } finally {
      setBusy(false);
    }
  };

  const handleSetLoopFromMidi = () => {
    const beats = Math.max(0.25, midi.lengthBeats * midi.stretchRatio);
    onUpdateLoop(loop.id, {
      durationMode: 'musical',
      durationBeats: Number(beats.toFixed(4)),
    });
  };

  const pitches = useMemo(
    () => Array.from({ length: VISIBLE_ROWS }, (_, i) => basePitch + (VISIBLE_ROWS - 1 - i)),
    [basePitch],
  );

  const activeNoteCells = useMemo(() => {
    const set = new Set<number>();
    const tol = stepBeats * 0.45;
    for (let i = 0; i < midi.notes.length; i++) {
      const n = midi.notes[i];
      const stepIdx = Math.round(n.startBeat / stepBeats);
      if (stepIdx >= 0 && stepIdx < GRID_STEPS && Math.abs(n.startBeat - stepIdx * stepBeats) < tol) {
        set.add(n.pitch * 32 + stepIdx);
      }
    }
    return set;
  }, [midi.notes, stepBeats]);

  return (
    <div className="p-3.5 border-b border-[#262e24] space-y-3" data-testid="midi-loop-editor">
      {/* Header & file actions */}
      <div className="flex items-center justify-between gap-2">
        <span className="font-mono text-[10px] text-[#c9a6f7] truncate">
          {midi.fileName || `${midi.notes.length} notes`}
        </span>
        <div className="flex items-center gap-1 shrink-0">
          <input
            ref={fileInputRef}
            type="file"
            accept=".mid,.midi,audio/midi"
            onChange={(e) => void handleImportMidi(e)}
            className="hidden"
          />
          <button
            type="button"
            aria-label="Import MIDI file"
            disabled={busy}
            onClick={() => fileInputRef.current?.click()}
            {...bindHover('Import .mid')}
            className="w-7 h-7 rounded border border-[#3a3146] bg-[#1e1925] text-[#c9a6f7] hover:bg-[#2a2234] flex items-center justify-center cursor-pointer disabled:opacity-40"
          >
            <Upload className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            data-testid="midi-save-btn"
            aria-label="Save MIDI file to workspace"
            disabled={busy}
            onClick={() => void handleSaveMidiFile()}
            {...bindHover('Save .mid to workspace')}
            className="w-7 h-7 rounded border border-[#3a3146] bg-[#1e1925] text-[#c9a6f7] hover:bg-[#2a2234] flex items-center justify-center cursor-pointer disabled:opacity-40"
          >
            <Save className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            aria-label="Quantize MIDI notes"
            onClick={() => patchMidi({ notes: quantizeMidiNotes(midi.notes, stepBeats) })}
            {...bindHover('Quantize notes')}
            className="w-7 h-7 rounded border border-[#3a3146] bg-[#1e1925] text-[#d0c3e4] hover:text-[#c9a6f7] flex items-center justify-center cursor-pointer"
          >
            <AlignJustify className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            aria-label="Set loop length from MIDI"
            onClick={handleSetLoopFromMidi}
            {...bindHover('Set loop length from MIDI')}
            className="w-7 h-7 rounded border border-[#3a3146] bg-[#1e1925] text-[#d0c3e4] hover:text-[#c9a6f7] flex items-center justify-center cursor-pointer"
          >
            <Clock className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            aria-label="Clear MIDI notes"
            onClick={() => patchMidi({ notes: [] })}
            {...bindHover('Clear MIDI notes')}
            className="w-7 h-7 rounded border border-[#423236] bg-[#22191c] text-[#dca093] hover:bg-[#2d2023] flex items-center justify-center cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Interactive Piano Roll with Octave Shift & Live Playhead */}
      <div className="space-y-1">
        <div className="flex items-center justify-between">
          <span className="font-mono text-[10px] text-[#8d9a87] tabular-nums">
            {midiPitchToName(basePitch)}–{midiPitchToName(basePitch + VISIBLE_ROWS - 1)}
          </span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              aria-label="Octave down"
              onClick={() => setBasePitch((p) => Math.max(12, p - 12))}
              {...bindHover('Octave down')}
              className="w-5 h-5 rounded border border-[#2d362b] bg-[#1a2019] text-[#aebba6] hover:text-[#c9a6f7] flex items-center justify-center cursor-pointer"
            >
              <ChevronDown className="w-3 h-3" />
            </button>
            <button
              type="button"
              aria-label="Octave up"
              onClick={() => setBasePitch((p) => Math.min(96, p + 12))}
              {...bindHover('Octave up')}
              className="w-5 h-5 rounded border border-[#2d362b] bg-[#1a2019] text-[#aebba6] hover:text-[#c9a6f7] flex items-center justify-center cursor-pointer"
            >
              <ChevronUp className="w-3 h-3" />
            </button>
          </div>
        </div>

        <div className="relative rounded-lg overflow-hidden border border-[#2f2938] bg-[#121016]">
          <div
            className="grid"
            style={{ gridTemplateColumns: `repeat(${GRID_STEPS}, minmax(0, 1fr))` }}
            onClick={(e) => {
              const btn = (e.target as HTMLElement).closest('button[data-pitch]');
              if (!btn) return;
              const p = Number(btn.getAttribute('data-pitch'));
              const s = Number(btn.getAttribute('data-step'));
              if (Number.isFinite(p) && Number.isFinite(s)) toggleNoteCell(p, s);
            }}
            onMouseOver={(e) => {
              const btn = (e.target as HTMLElement).closest('button[data-pitch]');
              if (!btn) return;
              const p = Number(btn.getAttribute('data-pitch'));
              const s = Number(btn.getAttribute('data-step'));
              if (Number.isFinite(p) && Number.isFinite(s)) {
                setLabel(`${midiPitchToName(p)} · step ${s + 1}`);
              }
            }}
            onMouseLeave={() => setLabel(null)}
            onFocus={(e) => {
              const btn = (e.target as HTMLElement).closest('button[data-pitch]');
              if (!btn) return;
              const p = Number(btn.getAttribute('data-pitch'));
              const s = Number(btn.getAttribute('data-step'));
              if (Number.isFinite(p) && Number.isFinite(s)) {
                setLabel(`${midiPitchToName(p)} · step ${s + 1}`);
              }
            }}
            onBlur={() => setLabel(null)}
          >
            {pitches.map((pitch) =>
              STEP_INDICES.map((stepIdx) => {
                const hasNote = activeNoteCells.has(pitch * 32 + stepIdx);
                const isBeatStart = stepIdx % 4 === 0;
                const isSharp = SHARP_PITCH_CLASSES.has(pitch % 12);
                return (
                  <button
                    key={`${pitch}-${stepIdx}`}
                    type="button"
                    data-pitch={pitch}
                    data-step={stepIdx}
                    data-testid={`midi-cell-${pitch}-${stepIdx}`}
                    aria-label={`${midiPitchToName(pitch)} step ${stepIdx + 1} ${hasNote ? 'on' : 'off'}`}
                    aria-pressed={hasNote}
                    className={`h-3 border-r border-b cursor-pointer transition-colors ${
                      isBeatStart ? 'border-l border-l-[#3d3449]' : ''
                    } border-[#1e1a24] ${
                      hasNote
                        ? 'bg-[#c9a6f7] hover:bg-[#dac1fa]'
                        : isSharp
                          ? 'bg-[#17141d] hover:bg-[#2a2334]'
                          : 'bg-[#1d1924] hover:bg-[#2f273b]'
                    }`}
                  />
                );
              }),
            )}
          </div>
          <div
            ref={playheadRef}
            className="pointer-events-none absolute top-0 bottom-0 left-0 w-[2px] bg-[#f4f8f0] shadow-[0_0_8px_rgba(255,255,255,0.65)] will-change-transform"
            style={{ transform: 'translate3d(0px, 0, 0)', opacity: 0 }}
          />
        </div>
      </div>

      {/* Wave shape selector (neutral synth waveforms, no kick/snare/hat) */}
      <div className="grid grid-cols-4 gap-1 bg-[#18151d] p-0.5 rounded-md border border-[#2d2635]">
        {WAVE_OPTIONS.map((w) => (
          <button
            key={w}
            type="button"
            aria-label={`Waveform ${w}`}
            aria-pressed={midi.wave === w}
            onClick={() => patchMidi({ wave: w })}
            {...bindHover(`Wave: ${w}`)}
            className={`py-1 rounded text-[10px] font-mono cursor-pointer transition-colors ${
              midi.wave === w ? 'bg-[#362b46] text-[#d9c0fa]' : 'text-[#978ca6] hover:text-white'
            }`}
          >
            {w.slice(0, 3)}
          </button>
        ))}
      </div>

      {/* Transpose & Stretch */}
      <div className="space-y-2.5">
        <div>
          <div className="flex justify-between font-mono text-[10px] text-[#8d9a87] mb-1">
            <label htmlFor="midi-transpose">Transpose</label>
            <span className="tabular-nums text-[#ddd0ee]">
              {midi.transpose > 0 ? `+${midi.transpose}` : midi.transpose} st
            </span>
          </div>
          <input
            id="midi-transpose"
            type="range"
            min="-24"
            max="24"
            step="1"
            value={midi.transpose}
            onChange={(e) => patchMidi({ transpose: Number(e.target.value) })}
            className="loop-slider w-full"
          />
        </div>
        <div>
          <div className="flex justify-between font-mono text-[10px] text-[#8d9a87] mb-1">
            <label htmlFor="midi-stretch">Stretch / Compress</label>
            <span className="tabular-nums text-[#ddd0ee]">
              {midi.stretchRatio > 1 ? `+${Math.round((midi.stretchRatio - 1) * 100)}%` : midi.stretchRatio < 1 ? `-${Math.round((1 - midi.stretchRatio) * 100)}%` : '0%'} ({midi.stretchRatio.toFixed(2)}×)
            </span>
          </div>
          <input
            id="midi-stretch"
            type="range"
            min="-1.5"
            max="1.5"
            step="0.05"
            value={Math.log2(Math.max(0.125, Math.min(8, midi.stretchRatio)))}
            onChange={(e) => {
              const val = Number(e.target.value);
              const nextStretch = Math.max(0.125, Math.min(8, Math.pow(2, val)));
              const nextBeats = Math.max(0.25, midi.lengthBeats * nextStretch);
              const updatedMidi = { ...midi, stretchRatio: nextStretch };
              onUpdateLoop(loop.id, {
                durationMode: 'musical',
                durationBeats: Number(nextBeats.toFixed(4)),
                durationSeconds: Number(beatsToSeconds(nextBeats, bpm).toFixed(4)),
                midi: updatedMidi,
              });
            }}
            className="loop-slider w-full"
          />
        </div>
      </div>

      {errorMsg && (
        <div className="font-mono text-[10px] text-[#f0a594]">{errorMsg}</div>
      )}
    </div>
  );
});
MidiLoopEditor.displayName = 'MidiLoopEditor';
