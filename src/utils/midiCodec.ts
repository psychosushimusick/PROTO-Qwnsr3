import type { MidiNoteEvent } from '../types/loop';

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

// Precomputed 128-entry LUTs for zero-alloc O(1) pitch-to-name and pitch-to-frequency
const MIDI_FREQ_LUT = new Float64Array(128);
const MIDI_NAME_LUT = new Array<string>(128);
for (let p = 0; p < 128; p++) {
  MIDI_FREQ_LUT[p] = 440 * Math.pow(2, (p - 69) / 12);
  MIDI_NAME_LUT[p] = `${NOTE_NAMES[p % 12]}${Math.floor(p / 12) - 1}`;
}

function round3(n: number): number {
  return Math.round(n * 1000) * 0.001;
}

function round4(n: number): number {
  return Math.round(n * 10000) * 0.0001;
}

export function midiPitchToName(pitch: number): string {
  const clamped = Math.max(0, Math.min(127, Math.round(pitch)));
  return MIDI_NAME_LUT[clamped];
}

export function midiPitchToFrequency(pitch: number): number {
  const idx = pitch | 0;
  if (idx === pitch && idx >= 0 && idx < 128) {
    return MIDI_FREQ_LUT[idx];
  }
  return 440 * Math.pow(2, (pitch - 69) / 12);
}

export interface ParsedMidiFile {
  ppq: number;
  bpm: number | null;
  lengthBeats: number;
  notes: MidiNoteEvent[];
}

function readVarLen(data: Uint8Array, offset: number): { value: number; nextOffset: number } {
  let value = 0;
  let idx = offset;
  const len = data.length;
  while (idx < len) {
    const byte = data[idx++];
    value = (value << 7) | (byte & 0x7f);
    if ((byte & 0x80) === 0) break;
  }
  return { value, nextOffset: idx };
}

function writeVarLenInto(out: number[], value: number): void {
  let v = value > 0 ? Math.round(value) : 0;
  if (v < 0x80) {
    out.push(v);
    return;
  }
  if (v < 0x4000) {
    out.push(((v >> 7) & 0x7f) | 0x80, v & 0x7f);
    return;
  }
  if (v < 0x200000) {
    out.push(((v >> 14) & 0x7f) | 0x80, ((v >> 7) & 0x7f) | 0x80, v & 0x7f);
    return;
  }
  out.push(
    ((v >> 21) & 0x7f) | 0x80,
    ((v >> 14) & 0x7f) | 0x80,
    ((v >> 7) & 0x7f) | 0x80,
    v & 0x7f,
  );
}

/**
 * Parses a Standard MIDI File (SMF Format 0 or 1) into MidiNoteEvent[].
 */
export function parseMidiFile(bytes: Uint8Array): ParsedMidiFile {
  if (bytes.length < 14) {
    throw new Error('MIDI file is too short.');
  }
  // Check "MThd" directly via byte comparison
  if (bytes[0] !== 0x4d || bytes[1] !== 0x54 || bytes[2] !== 0x68 || bytes[3] !== 0x64) {
    throw new Error('Invalid MIDI header (expected MThd).');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const headerLen = view.getUint32(4, false);
  const numTracks = view.getUint16(10, false);
  const division = view.getUint16(12, false);
  const ppq = (division & 0x8000) === 0 ? Math.max(1, division) : 480;
  const invPpq = 1 / ppq;

  let offset = 8 + headerLen;
  let detectedBpm: number | null = null;
  const notes: MidiNoteEvent[] = [];
  let maxEndBeat = 4;
  let seq = 1;

  for (let t = 0; t < numTracks && offset + 8 <= bytes.length; t++) {
    const isMTrk =
      bytes[offset] === 0x4d &&
      bytes[offset + 1] === 0x54 &&
      bytes[offset + 2] === 0x72 &&
      bytes[offset + 3] === 0x6b;
    const trackLen = view.getUint32(offset + 4, false);
    const trackStart = offset + 8;
    const trackEnd = Math.min(bytes.length, trackStart + trackLen);
    offset = trackEnd;

    if (!isMTrk) continue;

    let pos = trackStart;
    let absTicks = 0;
    let runningStatus = 0;
    // Numeric key: (channel << 7) | pitch — avoids string allocation per MIDI event
    const openNotes = new Map<number, { pitch: number; startTick: number; velocity: number }[]>();

    while (pos < trackEnd) {
      const vl = readVarLen(bytes, pos);
      absTicks += vl.value;
      pos = vl.nextOffset;
      if (pos >= trackEnd) break;

      let status = bytes[pos];
      if (status < 0x80) {
        status = runningStatus;
      } else {
        pos += 1;
        if (status < 0xf0) {
          runningStatus = status;
        }
      }

      const eventType = status & 0xf0;
      const channel = status & 0x0f;

      if (status === 0xff) {
        if (pos >= trackEnd) break;
        const metaType = bytes[pos++];
        const metaLenVl = readVarLen(bytes, pos);
        pos = metaLenVl.nextOffset;
        if (metaType === 0x51 && metaLenVl.value === 3 && pos + 3 <= trackEnd) {
          const microSecPerBeat =
            (bytes[pos] << 16) | (bytes[pos + 1] << 8) | bytes[pos + 2];
          if (microSecPerBeat > 0) {
            detectedBpm = Math.round(60_000_000 / microSecPerBeat);
          }
        }
        pos += metaLenVl.value;
      } else if (status === 0xf0 || status === 0xf7) {
        const syxLenVl = readVarLen(bytes, pos);
        pos = syxLenVl.nextOffset + syxLenVl.value;
      } else if (eventType === 0x90 && pos + 2 <= trackEnd) {
        const pitch = bytes[pos++];
        const vel = bytes[pos++];
        const key = (channel << 7) | pitch;
        if (vel > 0) {
          let stack = openNotes.get(key);
          if (!stack) {
            stack = [];
            openNotes.set(key, stack);
          }
          stack.push({ pitch, startTick: absTicks, velocity: vel / 127 });
        } else {
          const stack = openNotes.get(key);
          const started = stack?.shift();
          if (started) {
            const startBeat = started.startTick * invPpq;
            const durBeats = Math.max(0.0625, (absTicks - started.startTick) * invPpq);
            if (startBeat + durBeats > maxEndBeat) maxEndBeat = startBeat + durBeats;
            notes.push({
              id: `m-${seq++}`,
              pitch: started.pitch,
              startBeat: round4(startBeat),
              durationBeats: round4(durBeats),
              velocity: round3(started.velocity),
            });
          }
        }
      } else if (eventType === 0x80 && pos + 2 <= trackEnd) {
        const pitch = bytes[pos++];
        pos += 1;
        const key = (channel << 7) | pitch;
        const stack = openNotes.get(key);
        const started = stack?.shift();
        if (started) {
          const startBeat = started.startTick * invPpq;
          const durBeats = Math.max(0.0625, (absTicks - started.startTick) * invPpq);
          if (startBeat + durBeats > maxEndBeat) maxEndBeat = startBeat + durBeats;
          notes.push({
            id: `m-${seq++}`,
            pitch: started.pitch,
            startBeat: round4(startBeat),
            durationBeats: round4(durBeats),
            velocity: round3(started.velocity),
          });
        }
      } else if (eventType === 0xa0 || eventType === 0xb0 || eventType === 0xe0) {
        pos += 2;
      } else if (eventType === 0xc0 || eventType === 0xd0) {
        pos += 1;
      }
    }

    for (const stack of openNotes.values()) {
      for (let i = 0; i < stack.length; i++) {
        const started = stack[i];
        const startBeat = started.startTick * invPpq;
        const durBeats = Math.max(0.25, (absTicks - started.startTick) * invPpq);
        if (startBeat + durBeats > maxEndBeat) maxEndBeat = startBeat + durBeats;
        notes.push({
          id: `m-${seq++}`,
          pitch: started.pitch,
          startBeat: round4(startBeat),
          durationBeats: round4(durBeats),
          velocity: round3(started.velocity),
        });
      }
    }
  }

  notes.sort((a, b) => a.startBeat - b.startBeat || a.pitch - b.pitch);
  const roundedLen = Math.max(1, Math.ceil(maxEndBeat));

  return {
    ppq,
    bpm: detectedBpm,
    lengthBeats: roundedLen,
    notes,
  };
}

/**
 * Encodes MidiNoteEvent[] into a valid SMF Format 0 binary (.mid) file.
 */
export function encodeMidiFile(notes: MidiNoteEvent[], bpm = 120, ppq = 480): Uint8Array {
  const safeBpm = Math.max(20, Math.min(300, Math.round(bpm)));
  const microSecPerBeat = Math.round(60_000_000 / safeBpm);

  interface RawEvent {
    tick: number;
    order: number;
    b0: number;
    b1: number;
    b2: number;
    extra?: number[];
  }

  const events: RawEvent[] = [
    {
      tick: 0,
      order: 0,
      b0: 0xff,
      b1: 0x51,
      b2: 0x03,
      extra: [
        (microSecPerBeat >> 16) & 0xff,
        (microSecPerBeat >> 8) & 0xff,
        microSecPerBeat & 0xff,
      ],
    },
  ];

  for (let i = 0; i < notes.length; i++) {
    const n = notes[i];
    const startTick = Math.max(0, Math.round(n.startBeat * ppq));
    const endTick = Math.max(startTick + 1, Math.round((n.startBeat + n.durationBeats) * ppq));
    const pitch = Math.max(0, Math.min(127, Math.round(n.pitch)));
    const vel = Math.max(1, Math.min(127, Math.round(n.velocity * 127)));
    events.push({ tick: startTick, order: 2, b0: 0x90, b1: pitch, b2: vel });
    events.push({ tick: endTick, order: 1, b0: 0x80, b1: pitch, b2: 0x00 });
  }

  events.sort((a, b) => a.tick - b.tick || a.order - b.order);

  const trackData: number[] = [];
  let prevTick = 0;
  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    const delta = ev.tick > prevTick ? ev.tick - prevTick : 0;
    prevTick = ev.tick;
    writeVarLenInto(trackData, delta);
    trackData.push(ev.b0, ev.b1, ev.b2);
    if (ev.extra) {
      trackData.push(ev.extra[0], ev.extra[1], ev.extra[2]);
    }
  }
  trackData.push(0x00, 0xff, 0x2f, 0x00);

  const len = trackData.length;
  const out = new Uint8Array(22 + len);
  // MThd header (14 bytes)
  out[0] = 0x4d; out[1] = 0x54; out[2] = 0x68; out[3] = 0x64;
  out[4] = 0x00; out[5] = 0x00; out[6] = 0x00; out[7] = 0x06;
  out[8] = 0x00; out[9] = 0x00;
  out[10] = 0x00; out[11] = 0x01;
  out[12] = (ppq >> 8) & 0xff; out[13] = ppq & 0xff;
  // MTrk header (8 bytes)
  out[14] = 0x4d; out[15] = 0x54; out[16] = 0x72; out[17] = 0x6b;
  out[18] = (len >> 24) & 0xff;
  out[19] = (len >> 16) & 0xff;
  out[20] = (len >> 8) & 0xff;
  out[21] = len & 0xff;
  for (let i = 0; i < len; i++) {
    out[22 + i] = trackData[i];
  }
  return out;
}

export function quantizeMidiNotes(notes: MidiNoteEvent[], gridBeats: number): MidiNoteEvent[] {
  const step = gridBeats > 0.0625 ? gridBeats : 0.0625;
  const invStep = 1 / step;
  return notes.map((n) => ({
    ...n,
    startBeat: Math.max(0, round4(Math.round(n.startBeat * invStep) * step)),
  }));
}

export function bytesToBase64(bytes: Uint8Array): string {
  const chunks: string[] = [];
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    chunks.push(String.fromCharCode(...bytes.subarray(i, i + chunk)));
  }
  return btoa(chunks.join(''));
}

export function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const len = binary.length;
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}
