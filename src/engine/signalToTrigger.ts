/**
 * Pure DSP & MIDI detection engine for the first-class Signal-to-Trigger node.
 * Zero allocations in hot detection paths; reusable in both browser audio/transport
 * runtime and headless unit tests.
 */

import type {
  MidiNoteFilterMode,
  SignalEqBand,
  SignalToTriggerData,
  TriggerCrossingMode,
} from '../types/loop';

export function createDefaultSignalToTriggerData(): SignalToTriggerData {
  return {
    thresholdDb: -18,
    crossingMode: 'rising',
    eqBand: 'full',
    eqFrequencyHz: 1000,
    eqQ: 1.2,
    hysteresisDb: 3,
    debounceMs: 60,
    midiNoteMode: 'all',
    midiNote: 60,
    midiNoteMin: 36,
    midiNoteMax: 84,
    midiVelocityMin: 1,
    midiVelocityMax: 127,
  };
}

export function normalizeSignalToTriggerData(
  raw?: Partial<SignalToTriggerData> | null,
): SignalToTriggerData {
  const def = createDefaultSignalToTriggerData();
  if (!raw || typeof raw !== 'object') return def;

  const crossingMode: TriggerCrossingMode =
    raw.crossingMode === 'rising' || raw.crossingMode === 'falling' || raw.crossingMode === 'both'
      ? raw.crossingMode
      : def.crossingMode;

  const eqBand: SignalEqBand =
    raw.eqBand === 'full' ||
    raw.eqBand === 'low' ||
    raw.eqBand === 'mid' ||
    raw.eqBand === 'high' ||
    raw.eqBand === 'bandpass'
      ? raw.eqBand
      : def.eqBand;

  const midiNoteMode: MidiNoteFilterMode =
    raw.midiNoteMode === 'all' || raw.midiNoteMode === 'note' || raw.midiNoteMode === 'range'
      ? raw.midiNoteMode
      : def.midiNoteMode;

  const clampNum = (v: unknown, min: number, max: number, fb: number) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : fb;

  const minNote = Math.round(clampNum(raw.midiNoteMin, 0, 127, def.midiNoteMin));
  const maxNote = Math.round(clampNum(raw.midiNoteMax, 0, 127, def.midiNoteMax));
  const minVel = Math.round(clampNum(raw.midiVelocityMin, 1, 127, def.midiVelocityMin));
  const maxVel = Math.round(clampNum(raw.midiVelocityMax, 1, 127, def.midiVelocityMax));

  return {
    thresholdDb: clampNum(raw.thresholdDb, -72, 0, def.thresholdDb),
    crossingMode,
    eqBand,
    eqFrequencyHz: clampNum(raw.eqFrequencyHz, 40, 16000, def.eqFrequencyHz),
    eqQ: clampNum(raw.eqQ, 0.3, 12, def.eqQ),
    hysteresisDb: clampNum(raw.hysteresisDb, 0.5, 18, def.hysteresisDb),
    debounceMs: clampNum(raw.debounceMs, 0, 2000, def.debounceMs),
    midiNoteMode,
    midiNote: Math.round(clampNum(raw.midiNote, 0, 127, def.midiNote)),
    midiNoteMin: Math.min(minNote, maxNote),
    midiNoteMax: Math.max(minNote, maxNote),
    midiVelocityMin: Math.min(minVel, maxVel),
    midiVelocityMax: Math.max(minVel, maxVel),
  };
}

export interface AudioEdgeDetectorState {
  initialized: boolean;
  isAbove: boolean;
  lastTriggerMs: number;
  lastDb: number;
}

export function createAudioEdgeDetectorState(): AudioEdgeDetectorState {
  return {
    initialized: false,
    isAbove: false,
    lastTriggerMs: -Infinity,
    lastDb: -100,
  };
}

/**
 * Evaluates a dBFS level sample against threshold + hysteresis + debounce.
 * Fires ONLY on threshold crossings (never continuously while held above/below).
 */
export function evaluateAudioThresholdCrossing(
  state: AudioEdgeDetectorState,
  levelDb: number,
  config: SignalToTriggerData,
  nowMs: number,
): boolean {
  const safeDb = Number.isFinite(levelDb) ? levelDb : -100;
  state.lastDb = safeDb;

  const threshold = config.thresholdDb;
  const hyst = Math.max(0.5, config.hysteresisDb);

  if (!state.initialized) {
    state.initialized = true;
    state.isAbove = safeDb >= threshold;
    return false;
  }

  let crossedRising = false;
  let crossedFalling = false;

  if (!state.isAbove && safeDb >= threshold) {
    state.isAbove = true;
    crossedRising = true;
  } else if (state.isAbove && safeDb <= threshold - hyst) {
    state.isAbove = false;
    crossedFalling = true;
  }

  const wantsFire =
    (crossedRising && (config.crossingMode === 'rising' || config.crossingMode === 'both')) ||
    (crossedFalling && (config.crossingMode === 'falling' || config.crossingMode === 'both'));

  if (!wantsFire) return false;

  if (nowMs - state.lastTriggerMs < config.debounceMs) {
    return false;
  }

  state.lastTriggerMs = nowMs;
  return true;
}

/**
 * Computes RMS level in dBFS from a PCM float buffer.
 */
export function computeRmsDb(samples: Float32Array): number {
  if (samples.length === 0) return -100;
  let sumSq = 0;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    sumSq += s * s;
  }
  const rms = Math.sqrt(sumSq / samples.length);
  if (rms <= 1e-6) return -100;
  return Math.max(-100, 20 * Math.log10(rms));
}

/**
 * Maps SignalEqBand to Web Audio BiquadFilterNode parameters.
 */
export function getEqBandFilterSpec(config: SignalToTriggerData): {
  bypass: boolean;
  type: BiquadFilterType;
  frequency: number;
  Q: number;
} {
  switch (config.eqBand) {
    case 'low':
      return { bypass: false, type: 'lowpass', frequency: 250, Q: 0.707 };
    case 'mid':
      return { bypass: false, type: 'bandpass', frequency: 1000, Q: 1.0 };
    case 'high':
      return { bypass: false, type: 'highpass', frequency: 2500, Q: 0.707 };
    case 'bandpass':
      return {
        bypass: false,
        type: 'bandpass',
        frequency: config.eqFrequencyHz,
        Q: config.eqQ,
      };
    case 'full':
    default:
      return { bypass: true, type: 'allpass', frequency: 1000, Q: 0.707 };
  }
}

/**
 * Pure RBJ biquad filter for offline/unit-test band-limited RMS detection matching Web Audio BiquadFilterNode.
 */
export function filterAudioBufferByEqBand(
  samples: Float32Array,
  sampleRate: number,
  config: SignalToTriggerData,
): Float32Array {
  const spec = getEqBandFilterSpec(config);
  if (spec.bypass) return samples;

  const w0 = (2 * Math.PI * Math.min(spec.frequency, sampleRate * 0.45)) / sampleRate;
  const cosW0 = Math.cos(w0);
  const sinW0 = Math.sin(w0);
  const alpha = sinW0 / (2 * Math.max(0.1, spec.Q));

  let b0 = 1;
  let b1 = 0;
  let b2 = 0;
  const a0 = 1 + alpha;
  const a1 = -2 * cosW0;
  const a2 = 1 - alpha;

  if (spec.type === 'lowpass') {
    b0 = (1 - cosW0) / 2;
    b1 = 1 - cosW0;
    b2 = (1 - cosW0) / 2;
  } else if (spec.type === 'highpass') {
    b0 = (1 + cosW0) / 2;
    b1 = -(1 + cosW0);
    b2 = (1 + cosW0) / 2;
  } else if (spec.type === 'bandpass') {
    b0 = alpha;
    b1 = 0;
    b2 = -alpha;
  }

  const nb0 = b0 / a0;
  const nb1 = b1 / a0;
  const nb2 = b2 / a0;
  const na1 = a1 / a0;
  const na2 = a2 / a0;

  const out = new Float32Array(samples.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;

  for (let i = 0; i < samples.length; i++) {
    const x0 = samples[i];
    const y0 = nb0 * x0 + nb1 * x1 + nb2 * x2 - na1 * y1 - na2 * y2;
    out[i] = y0;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
  }
  return out;
}

/**
 * Evaluates whether an incoming MIDI note-on event should generate a trigger.
 * Note: the original MIDI stream is ALWAYS passed through unmodified regardless of this filter.
 */
export function matchesMidiTriggerFilter(
  note: number,
  velocity: number,
  config: SignalToTriggerData,
): boolean {
  if (velocity <= 0) return false;
  if (velocity < config.midiVelocityMin || velocity > config.midiVelocityMax) {
    return false;
  }
  if (config.midiNoteMode === 'note') {
    return note === config.midiNote;
  }
  if (config.midiNoteMode === 'range') {
    return note >= config.midiNoteMin && note <= config.midiNoteMax;
  }
  return true;
}
