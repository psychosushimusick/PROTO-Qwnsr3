import type { MidiNoteEvent } from '../types/loop';

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export function midiPitchToName(pitch: number): string {
  const clamped = Math.max(0, Math.min(127, Math.round(pitch)));
  const octave = Math.floor(clamped / 12) - 1;
  return `${NOTE_NAMES[clamped % 12]}${octave}`;
}

export function midiPitchToFrequency(pitch: number): number {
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
  while (idx < data.length) {
    const byte = data[idx++];
    value = (value << 7) | (byte & 0x7f);
    if ((byte & 0x80) === 0) break;
  }
  return { value, nextOffset: idx };
}

function writeVarLen(value: number): number[] {
  let v = Math.max(0, Math.round(value));
  const bytes = [v & 0x7f];
  v >>= 7;
  while (v > 0) {
    bytes.unshift((v & 0x7f) | 0x80);
    v >>= 7;
  }
  return bytes;
}

/**
 * Parses a Standard MIDI File (SMF Format 0 or 1) into MidiNoteEvent[].
 */
export function parseMidiFile(bytes: Uint8Array): ParsedMidiFile {
  if (bytes.length < 14) {
    throw new Error('MIDI file is too short.');
  }
  const magic = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  if (magic !== 'MThd') {
    throw new Error('Invalid MIDI header (expected MThd).');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const headerLen = view.getUint32(4, false);
  const numTracks = view.getUint16(10, false);
  const division = view.getUint16(12, false);
  const ppq = (division & 0x8000) === 0 ? Math.max(1, division) : 480;

  let offset = 8 + headerLen;
  let detectedBpm: number | null = null;
  const notes: MidiNoteEvent[] = [];
  let maxEndBeat = 4;
  let seq = 1;

  for (let t = 0; t < numTracks && offset + 8 <= bytes.length; t++) {
    const trackMagic = String.fromCharCode(
      bytes[offset],
      bytes[offset + 1],
      bytes[offset + 2],
      bytes[offset + 3],
    );
    const trackLen = view.getUint32(offset + 4, false);
    const trackStart = offset + 8;
    const trackEnd = Math.min(bytes.length, trackStart + trackLen);
    offset = trackEnd;

    if (trackMagic !== 'MTrk') continue;

    let pos = trackStart;
    let absTicks = 0;
    let runningStatus = 0;
    const openNotes = new Map<string, { pitch: number; startTick: number; velocity: number }[]>();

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
        // Meta event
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
        // SysEx
        const syxLenVl = readVarLen(bytes, pos);
        pos = syxLenVl.nextOffset + syxLenVl.value;
      } else if (eventType === 0x90 && pos + 2 <= trackEnd) {
        // Note On
        const pitch = bytes[pos++];
        const vel = bytes[pos++];
        const key = `${channel}:${pitch}`;
        if (vel > 0) {
          const stack = openNotes.get(key) ?? [];
          stack.push({ pitch, startTick: absTicks, velocity: vel / 127 });
          openNotes.set(key, stack);
        } else {
          const stack = openNotes.get(key);
          const started = stack?.shift();
          if (started) {
            const startBeat = started.startTick / ppq;
            const durBeats = Math.max(0.0625, (absTicks - started.startTick) / ppq);
            maxEndBeat = Math.max(maxEndBeat, startBeat + durBeats);
            notes.push({
              id: `m-${seq++}`,
              pitch: started.pitch,
              startBeat: Number(startBeat.toFixed(4)),
              durationBeats: Number(durBeats.toFixed(4)),
              velocity: Number(started.velocity.toFixed(3)),
            });
          }
        }
      } else if (eventType === 0x80 && pos + 2 <= trackEnd) {
        // Note Off
        const pitch = bytes[pos++];
        pos += 1;
        const key = `${channel}:${pitch}`;
        const stack = openNotes.get(key);
        const started = stack?.shift();
        if (started) {
          const startBeat = started.startTick / ppq;
          const durBeats = Math.max(0.0625, (absTicks - started.startTick) / ppq);
          maxEndBeat = Math.max(maxEndBeat, startBeat + durBeats);
          notes.push({
            id: `m-${seq++}`,
            pitch: started.pitch,
            startBeat: Number(startBeat.toFixed(4)),
            durationBeats: Number(durBeats.toFixed(4)),
            velocity: Number(started.velocity.toFixed(3)),
          });
        }
      } else if (eventType === 0xa0 || eventType === 0xb0 || eventType === 0xe0) {
        pos += 2;
      } else if (eventType === 0xc0 || eventType === 0xd0) {
        pos += 1;
      }
    }

    // Close any dangling note-ons cleanly
    for (const stack of openNotes.values()) {
      for (const started of stack) {
        const startBeat = started.startTick / ppq;
        const durBeats = Math.max(0.25, (absTicks - started.startTick) / ppq);
        maxEndBeat = Math.max(maxEndBeat, startBeat + durBeats);
        notes.push({
          id: `m-${seq++}`,
          pitch: started.pitch,
          startBeat: Number(startBeat.toFixed(4)),
          durationBeats: Number(durBeats.toFixed(4)),
          velocity: Number(started.velocity.toFixed(3)),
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
    bytes: number[];
  }

  const events: RawEvent[] = [
    {
      tick: 0,
      order: 0,
      bytes: [
        0xff,
        0x51,
        0x03,
        (microSecPerBeat >> 16) & 0xff,
        (microSecPerBeat >> 8) & 0xff,
        microSecPerBeat & 0xff,
      ],
    },
  ];

  for (const n of notes) {
    const startTick = Math.max(0, Math.round(n.startBeat * ppq));
    const endTick = Math.max(startTick + 1, Math.round((n.startBeat + n.durationBeats) * ppq));
    const pitch = Math.max(0, Math.min(127, Math.round(n.pitch)));
    const vel = Math.max(1, Math.min(127, Math.round(n.velocity * 127)));
    events.push({ tick: startTick, order: 2, bytes: [0x90, pitch, vel] });
    events.push({ tick: endTick, order: 1, bytes: [0x80, pitch, 0x00] });
  }

  events.sort((a, b) => a.tick - b.tick || a.order - b.order);

  const trackData: number[] = [];
  let prevTick = 0;
  for (const ev of events) {
    const delta = Math.max(0, ev.tick - prevTick);
    prevTick = ev.tick;
    trackData.push(...writeVarLen(delta), ...ev.bytes);
  }
  // End of track
  trackData.push(0x00, 0xff, 0x2f, 0x00);

  const header = [
    0x4d, 0x54, 0x68, 0x64, // MThd
    0x00, 0x00, 0x00, 0x06, // header length 6
    0x00, 0x00,             // format 0
    0x00, 0x01,             // 1 track
    (ppq >> 8) & 0xff, ppq & 0xff,
  ];

  const len = trackData.length;
  const trackHeader = [
    0x4d, 0x54, 0x72, 0x6b, // MTrk
    (len >> 24) & 0xff,
    (len >> 16) & 0xff,
    (len >> 8) & 0xff,
    len & 0xff,
  ];

  return new Uint8Array([...header, ...trackHeader, ...trackData]);
}

export function quantizeMidiNotes(notes: MidiNoteEvent[], gridBeats: number): MidiNoteEvent[] {
  const step = Math.max(0.0625, gridBeats);
  return notes.map((n) => ({
    ...n,
    startBeat: Math.max(0, Number((Math.round(n.startBeat / step) * step).toFixed(4))),
  }));
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}
