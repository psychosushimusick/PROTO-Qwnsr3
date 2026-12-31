import type { CurvePoint, MidiNoteEvent } from '../types/loop';
import { clamp01, normalizeCurvePoints } from '../utils/loopMath';

/**
 * Circular PCM audio ring buffer for retrospective capture.
 * Capacity equals the loop's duration (in seconds) * sampleRate.
 * Incoming audio continuously overwrites oldest samples; on input end,
 * `extractLatest()` returns the exact trailing buffer window in chronological order.
 */
export class RetrospectiveAudioBuffer {
  public readonly sampleRate: number;
  public readonly capacitySamples: number;
  private buffer: Float32Array;
  private writeIndex = 0;
  private filled = 0;
  private totalWritten = 0;

  constructor(sampleRate: number, durationSec: number) {
    this.sampleRate = Math.max(8000, Math.round(sampleRate));
    const safeDur = Math.max(0.05, durationSec);
    this.capacitySamples = Math.max(1, Math.round(this.sampleRate * safeDur));
    this.buffer = new Float32Array(this.capacitySamples);
  }

  public get totalSamplesWritten(): number {
    return this.totalWritten;
  }

  public get storedSamples(): number {
    return this.filled;
  }

  public clear() {
    this.buffer.fill(0);
    this.writeIndex = 0;
    this.filled = 0;
    this.totalWritten = 0;
  }

  public write(chunk: Float32Array) {
    const len = chunk.length;
    if (len === 0) return;

    if (len >= this.capacitySamples) {
      // Only the trailing `capacitySamples` survive
      this.buffer.set(chunk.subarray(len - this.capacitySamples), 0);
      this.writeIndex = 0;
      this.filled = this.capacitySamples;
      this.totalWritten += len;
      return;
    }

    const firstPart = Math.min(len, this.capacitySamples - this.writeIndex);
    this.buffer.set(chunk.subarray(0, firstPart), this.writeIndex);
    const remaining = len - firstPart;
    if (remaining > 0) {
      this.buffer.set(chunk.subarray(firstPart), 0);
    }

    this.writeIndex = (this.writeIndex + len) % this.capacitySamples;
    this.filled = Math.min(this.capacitySamples, this.filled + len);
    this.totalWritten += len;
  }

  public extractLatest(): Float32Array {
    if (this.filled === 0) return new Float32Array(0);
    const out = new Float32Array(this.filled);
    if (this.filled < this.capacitySamples) {
      out.set(this.buffer.subarray(0, this.filled), 0);
      return out;
    }
    const tailLen = this.capacitySamples - this.writeIndex;
    out.set(this.buffer.subarray(this.writeIndex), 0);
    if (this.writeIndex > 0) {
      out.set(this.buffer.subarray(0, this.writeIndex), tailLen);
    }
    return out;
  }
}

interface TimestampedMidiEvent {
  id: string;
  pitch: number;
  startBeat: number;
  durationBeats: number;
  velocity: number;
}

/**
 * Rolling MIDI retrospective capture buffer.
 * Collects incoming note events stamped on an advancing beat clock;
 * when input stops, `extractWindow()` slices the trailing `windowBeats`
 * and shifts them into [0, windowBeats).
 */
export class RetrospectiveMidiBuffer {
  private events: TimestampedMidiEvent[] = [];
  private seq = 1;

  public get size(): number {
    return this.events.length;
  }

  public clear() {
    this.events = [];
  }

  public recordNote(note: Omit<MidiNoteEvent, 'id'>, absStartBeat: number, maxRetainBeats?: number) {
    this.events.push({
      id: `rm-${this.seq++}`,
      pitch: Math.max(0, Math.min(127, Math.round(note.pitch))),
      startBeat: absStartBeat,
      durationBeats: Math.max(0.0625, note.durationBeats),
      velocity: Math.max(0.05, Math.min(1, note.velocity)),
    });

    if (typeof maxRetainBeats === 'number' && maxRetainBeats > 0) {
      const cutoff = absStartBeat - maxRetainBeats * 2;
      if (this.events.length > 512) {
        this.events = this.events.filter((ev) => ev.startBeat + ev.durationBeats >= cutoff);
      }
    }
  }

  public extractWindow(endBeat: number, windowBeats: number): MidiNoteEvent[] {
    const safeWindow = Math.max(0.0625, windowBeats);
    const windowStart = endBeat - safeWindow;
    const out: MidiNoteEvent[] = [];

    for (const ev of this.events) {
      const evEnd = ev.startBeat + ev.durationBeats;
      if (evEnd <= windowStart || ev.startBeat >= endBeat) continue;

      const clippedStart = Math.max(ev.startBeat, windowStart);
      const clippedEnd = Math.min(evEnd, endBeat);
      const dur = Math.max(0.0625, clippedEnd - clippedStart);

      out.push({
        id: ev.id,
        pitch: ev.pitch,
        startBeat: Number((clippedStart - windowStart).toFixed(4)),
        durationBeats: Number(dur.toFixed(4)),
        velocity: Number(ev.velocity.toFixed(3)),
      });
    }

    return out.sort((a, b) => a.startBeat - b.startBeat || a.pitch - b.pitch);
  }
}

interface TimestampedCurveSample {
  beat: number;
  value: number; // normalized [0, 1]
}

/**
 * Rolling normalized XY curve retrospective capture buffer.
 * Collects (beat, y∈[0,1]) samples as incoming curve signal arrives;
 * when input stops, `extractWindow()` slices the trailing `windowBeats`
 * and normalizes X into [0, 1] while keeping Y in [0, 1].
 */
export class RetrospectiveCurveBuffer {
  private samples: TimestampedCurveSample[] = [];

  public get size(): number {
    return this.samples.length;
  }

  public clear() {
    this.samples = [];
  }

  public recordSample(beat: number, value: number, maxRetainBeats?: number) {
    const clampedVal = clamp01(value);
    const last = this.samples[this.samples.length - 1];
    // Avoid redundant duplicate timestamps
    if (last && Math.abs(last.beat - beat) < 1e-5) {
      last.value = clampedVal;
    } else {
      this.samples.push({ beat, value: clampedVal });
    }

    if (typeof maxRetainBeats === 'number' && maxRetainBeats > 0 && this.samples.length > 2048) {
      const cutoff = beat - maxRetainBeats * 2;
      // Keep one sample before cutoff for accurate boundary interpolation
      let keepFrom = 0;
      for (let i = 0; i < this.samples.length; i++) {
        if (this.samples[i].beat >= cutoff) {
          keepFrom = Math.max(0, i - 1);
          break;
        }
      }
      if (keepFrom > 0) {
        this.samples = this.samples.slice(keepFrom);
      }
    }
  }

  public extractWindow(endBeat: number, windowBeats: number, maxPoints = 64): CurvePoint[] {
    if (this.samples.length === 0) return [];
    const safeWindow = Math.max(0.0625, windowBeats);
    const windowStart = endBeat - safeWindow;

    const inWindow: TimestampedCurveSample[] = [];
    let beforeStart: TimestampedCurveSample | null = null;
    let firstAfterStart: TimestampedCurveSample | null = null;

    for (const s of this.samples) {
      if (s.beat < windowStart) {
        beforeStart = s;
      } else if (s.beat <= endBeat) {
        if (!firstAfterStart) firstAfterStart = s;
        inWindow.push(s);
      }
    }

    const combined: TimestampedCurveSample[] = [];
    if (beforeStart && firstAfterStart && firstAfterStart.beat > windowStart) {
      const span = firstAfterStart.beat - beforeStart.beat;
      const frac = span > 1e-6 ? (windowStart - beforeStart.beat) / span : 1;
      combined.push({
        beat: windowStart,
        value: clamp01(beforeStart.value + (firstAfterStart.value - beforeStart.value) * frac),
      });
    }
    combined.push(...inWindow);

    if (combined.length === 0 && beforeStart) {
      return [
        { id: 'rc-0', x: 0, y: Number(beforeStart.value.toFixed(4)) },
        { id: 'rc-1', x: 1, y: Number(beforeStart.value.toFixed(4)) },
      ];
    }

    if (combined.length === 0) return [];

    // Downsample uniformly if very dense while preserving first & last samples
    let selected = combined;
    if (combined.length > maxPoints && maxPoints >= 2) {
      selected = [];
      for (let i = 0; i < maxPoints; i++) {
        const idx = Math.round((i / (maxPoints - 1)) * (combined.length - 1));
        selected.push(combined[idx]);
      }
    }

    const pts: CurvePoint[] = selected.map((s, idx) => ({
      id: `rc-${idx}`,
      x: clamp01((s.beat - windowStart) / safeWindow),
      y: clamp01(s.value),
    }));

    return normalizeCurvePoints(pts);
  }
}

/**
 * Computes simplified waveform peaks [0..1] from raw mono PCM samples for immediate visual display.
 */
export function computePeaksFromSamples(samples: Float32Array, bins = 96): number[] {
  if (samples.length === 0) return [];
  const step = samples.length / bins;
  const raw: number[] = [];
  let maxVal = 0.0001;
  for (let i = 0; i < bins; i++) {
    const start = Math.floor(i * step);
    const end = Math.min(samples.length, Math.max(start + 1, Math.floor((i + 1) * step)));
    let peak = 0;
    for (let j = start; j < end; j++) {
      const a = Math.abs(samples[j]);
      if (a > peak) peak = a;
    }
    raw.push(peak);
    if (peak > maxVal) maxVal = peak;
  }
  return raw.map((v) => Number((v / maxVal).toFixed(3)));
}
