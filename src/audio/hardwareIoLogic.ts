import type {
  AudioBus,
  EnumeratedMidiPort,
  HardwareIoState,
  MidiDeviceConfig,
} from '../types/hardware';

const VALID_SAMPLE_RATES = new Set<44100 | 48000 | 88200 | 96000>([44100, 48000, 88200, 96000]);
const VALID_BUFFER_SIZES = new Set<64 | 128 | 256 | 512 | 1024>([64, 128, 256, 512, 1024]);

export function computeLatencyMs(sampleRate: number, bufferSize: number): number {
  const safeRate = Math.max(8000, Number(sampleRate) || 48000);
  const safeBuf = Math.max(32, Number(bufferSize) || 256);
  return Number(((safeBuf / safeRate) * 1000).toFixed(2));
}

export function buildAudioBusChannelLabel(bus: Pick<AudioBus, 'channels' | 'channelStart'>): string {
  const start = Math.max(1, Math.round(bus.channelStart || 1));
  if (bus.channels === 'mono') return `Ch ${start}`;
  return `Ch ${start} / ${start + 1}`;
}

export function createDefaultHardwareIoState(): HardwareIoState {
  const singleLatency = computeLatencyMs(48000, 256);
  return {
    audioDriver: {
      inputDeviceId: 'default',
      outputDeviceId: 'default',
      sampleRate: 48000,
      bufferSize: 256,
      inputLatencyMs: singleLatency,
      outputLatencyMs: singleLatency,
      monitoringEnabled: false,
    },
    audioInputs: [
      {
        id: 'bus-in-stereo-1',
        name: 'Stereo In',
        direction: 'in',
        channels: 'stereo',
        channelStart: 1,
        deviceId: 'default',
        enabled: true,
      },
    ],
    audioOutputs: [
      {
        id: 'bus-out-stereo-main',
        name: 'Stereo Out',
        direction: 'out',
        channels: 'stereo',
        channelStart: 1,
        deviceId: 'default',
        enabled: true,
        isMain: true,
      },
    ],
    midiDevices: [],
  };
}

function normalizeBus(raw: Partial<AudioBus>, direction: 'in' | 'out', idx: number): AudioBus {
  const channels = raw.channels === 'mono' ? 'mono' : 'stereo';
  return {
    id: typeof raw.id === 'string' && raw.id.trim() ? raw.id : `bus-${direction}-${idx}`,
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : direction === 'in' ? `Input ${idx + 1}` : `Output ${idx + 1}`,
    direction,
    channels,
    channelStart: Math.max(1, Math.min(64, Math.round(Number(raw.channelStart) || 1))),
    deviceId: typeof raw.deviceId === 'string' && raw.deviceId.trim() ? raw.deviceId : 'default',
    enabled: raw.enabled !== false,
    ...(direction === 'out' && raw.isMain ? { isMain: true } : {}),
  };
}

function normalizeMidiDevice(raw: Partial<MidiDeviceConfig>, idx: number): MidiDeviceConfig {
  const direction = raw.direction === 'out' ? 'out' : 'in';
  const cf = raw.channelFilter;
  const channelFilter: number | 'all' =
    typeof cf === 'number' && cf >= 1 && cf <= 16 ? Math.round(cf) : 'all';
  return {
    id: typeof raw.id === 'string' && raw.id.trim() ? raw.id : `midi-${direction}-${idx}`,
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : `MIDI ${direction.toUpperCase()} ${idx + 1}`,
    manufacturer: typeof raw.manufacturer === 'string' ? raw.manufacturer : 'Generic',
    direction,
    enabled: raw.enabled !== false,
    sendClock: Boolean(raw.sendClock),
    sendTransport: Boolean(raw.sendTransport),
    mpeEnabled: Boolean(raw.mpeEnabled),
    channelFilter,
    midiThru: Boolean(raw.midiThru),
    ...(raw.isVirtual ? { isVirtual: true } : {}),
  };
}

export function normalizeHardwareIoState(raw: Partial<HardwareIoState> | null | undefined): HardwareIoState {
  const defaults = createDefaultHardwareIoState();
  if (!raw || typeof raw !== 'object') return defaults;

  const d = raw.audioDriver ?? defaults.audioDriver;
  const sampleRate = VALID_SAMPLE_RATES.has(d.sampleRate as 44100 | 48000 | 88200 | 96000)
    ? (d.sampleRate as 44100 | 48000 | 88200 | 96000)
    : 48000;
  const bufferSize = VALID_BUFFER_SIZES.has(d.bufferSize as 64 | 128 | 256 | 512 | 1024)
    ? (d.bufferSize as 64 | 128 | 256 | 512 | 1024)
    : 256;
  const latency = computeLatencyMs(sampleRate, bufferSize);

  const audioInputs = Array.isArray(raw.audioInputs)
    ? raw.audioInputs.map((b, i) => normalizeBus(b, 'in', i))
    : defaults.audioInputs;

  const audioOutputs = Array.isArray(raw.audioOutputs) && raw.audioOutputs.length > 0
    ? raw.audioOutputs.map((b, i) => normalizeBus(b, 'out', i))
    : defaults.audioOutputs;

  if (!audioOutputs.some((b) => b.isMain)) {
    audioOutputs[0] = { ...audioOutputs[0], isMain: true };
  }

  const midiDevices = Array.isArray(raw.midiDevices)
    ? raw.midiDevices.map((m, i) => normalizeMidiDevice(m, i))
    : [];

  return {
    audioDriver: {
      inputDeviceId: typeof d.inputDeviceId === 'string' && d.inputDeviceId ? d.inputDeviceId : 'default',
      outputDeviceId: typeof d.outputDeviceId === 'string' && d.outputDeviceId ? d.outputDeviceId : 'default',
      sampleRate,
      bufferSize,
      inputLatencyMs: latency,
      outputLatencyMs: latency,
      monitoringEnabled: Boolean(d.monitoringEnabled),
    },
    audioInputs,
    audioOutputs,
    midiDevices,
  };
}

export interface ParsedMidiMessage {
  type: 'noteon' | 'noteoff' | 'cc' | 'clock' | 'start' | 'stop' | 'other';
  channel: number; // 1..16 (0 for system realtime)
  data1: number;
  data2: number;
}

export function parseRawMidiMessage(data: Uint8Array): ParsedMidiMessage {
  if (!data || data.length === 0) {
    return { type: 'other', channel: 0, data1: 0, data2: 0 };
  }
  const status = data[0];
  if (status === 0xf8) return { type: 'clock', channel: 0, data1: 0, data2: 0 };
  if (status === 0xfa) return { type: 'start', channel: 0, data1: 0, data2: 0 };
  if (status === 0xfc) return { type: 'stop', channel: 0, data1: 0, data2: 0 };

  const command = status & 0xf0;
  const channel = (status & 0x0f) + 1;
  const data1 = data.length > 1 ? data[1] & 0x7f : 0;
  const data2 = data.length > 2 ? data[2] & 0x7f : 0;

  if (command === 0x90) {
    return { type: data2 > 0 ? 'noteon' : 'noteoff', channel, data1, data2 };
  }
  if (command === 0x80) {
    return { type: 'noteoff', channel, data1, data2 };
  }
  if (command === 0xb0) {
    return { type: 'cc', channel, data1, data2 };
  }
  return { type: 'other', channel, data1, data2 };
}

/**
 * Merges newly enumerated Web MIDI ports into saved device configs while preserving
 * user-configured toggles (enabled, clock, transport, MPE, channel filter, thru).
 */
export function mergeEnumeratedMidiPorts(
  existing: MidiDeviceConfig[],
  ports: EnumeratedMidiPort[],
): MidiDeviceConfig[] {
  const byId = new Map<string, MidiDeviceConfig>();
  for (const dev of existing) {
    byId.set(dev.id, dev);
  }

  const next: MidiDeviceConfig[] = [];
  const seen = new Set<string>();

  for (const port of ports) {
    if (seen.has(port.id)) continue;
    seen.add(port.id);
    const prev = byId.get(port.id);
    if (prev) {
      next.push({
        ...prev,
        name: port.name || prev.name,
        manufacturer: port.manufacturer || prev.manufacturer,
        direction: port.direction,
      });
    } else {
      next.push({
        id: port.id,
        name: port.name || `MIDI ${port.direction.toUpperCase()}`,
        manufacturer: port.manufacturer || 'Generic',
        direction: port.direction,
        enabled: true,
        sendClock: false,
        sendTransport: false,
        mpeEnabled: false,
        channelFilter: 'all',
        midiThru: false,
        isVirtual: false,
      });
    }
  }

  // Keep user-created virtual controllers intact
  for (const dev of existing) {
    if (dev.isVirtual && !seen.has(dev.id)) {
      next.push(dev);
    }
  }

  return next;
}
