import type { ButtonNodeData } from '../types/loop';

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;

export function createDefaultButtonData(): ButtonNodeData {
  return {
    midiDeviceId: null,
    midiDeviceName: null,
    midiNote: 60, // C4
    midiChannel: 0, // 0 = Any / Omni
  };
}

export function normalizeButtonData(raw?: Partial<ButtonNodeData> | null): ButtonNodeData {
  const def = createDefaultButtonData();
  if (!raw || typeof raw !== 'object') return def;
  const rawNote = typeof raw.midiNote === 'number' && Number.isFinite(raw.midiNote) ? Math.round(raw.midiNote) : def.midiNote;
  const rawCh = typeof raw.midiChannel === 'number' && Number.isFinite(raw.midiChannel) ? Math.round(raw.midiChannel) : def.midiChannel;
  return {
    midiDeviceId: typeof raw.midiDeviceId === 'string' && raw.midiDeviceId.trim() && raw.midiDeviceId !== 'any'
      ? raw.midiDeviceId
      : null,
    midiDeviceName: typeof raw.midiDeviceName === 'string' && raw.midiDeviceName.trim()
      ? raw.midiDeviceName
      : null,
    midiNote: Math.max(0, Math.min(127, rawNote)),
    midiChannel: Math.max(0, Math.min(16, rawCh)),
  };
}

export function formatMidiNoteName(note: number): string {
  const clamped = Math.max(0, Math.min(127, Math.round(note)));
  const name = NOTE_NAMES[clamped % 12];
  const octave = Math.floor(clamped / 12) - 1;
  return `${name}${octave}`;
}

export interface IncomingMidiNoteLike {
  deviceId: string;
  pitch: number;
  velocity: number;
  channel: number;
  type: 'noteon' | 'noteoff';
}

/**
 * Returns true if an incoming MIDI event should fire a Button node's trigger:
 * - Must be a note-on event with velocity > 0
 * - Pitch must match `cfg.midiNote`
 * - If `cfg.midiDeviceId` is set (not null / 'any'), `ev.deviceId` must match
 * - If `cfg.midiChannel > 0`, `ev.channel` must match
 */
export function matchesButtonMidiNote(ev: IncomingMidiNoteLike, cfg: ButtonNodeData): boolean {
  if (ev.type !== 'noteon' || ev.velocity <= 0) return false;
  if (Math.round(ev.pitch) !== Math.round(cfg.midiNote)) return false;
  if (cfg.midiDeviceId && cfg.midiDeviceId !== 'any' && ev.deviceId !== cfg.midiDeviceId) {
    return false;
  }
  if (cfg.midiChannel > 0 && ev.channel !== cfg.midiChannel) {
    return false;
  }
  return true;
}
