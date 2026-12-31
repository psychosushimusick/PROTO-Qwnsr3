import type { CurvePoint } from './loop';

export type AudioBusDirection = 'in' | 'out';
export type AudioBusChannels = 'mono' | 'stereo';

export interface AudioDriverConfig {
  inputDeviceId: string;
  outputDeviceId: string;
  sampleRate: 44100 | 48000 | 88200 | 96000;
  bufferSize: 64 | 128 | 256 | 512 | 1024;
  inputLatencyMs: number;
  outputLatencyMs: number;
  monitoringEnabled: boolean;
}

export interface AudioBus {
  id: string;
  name: string;
  direction: AudioBusDirection;
  channels: AudioBusChannels;
  /** 1-based physical channel start (e.g. 1 => Ch 1 or Ch 1/2) */
  channelStart: number;
  deviceId: string;
  enabled: boolean;
  isMain?: boolean;
}

export type MidiPortDirection = 'in' | 'out';

export interface MidiDeviceConfig {
  id: string;
  name: string;
  manufacturer: string;
  direction: MidiPortDirection;
  enabled: boolean;
  sendClock: boolean;
  sendTransport: boolean;
  mpeEnabled: boolean;
  channelFilter: number | 'all';
  midiThru: boolean;
  isVirtual?: boolean;
}

export interface HardwareIoState {
  audioDriver: AudioDriverConfig;
  audioInputs: AudioBus[];
  audioOutputs: AudioBus[];
  midiDevices: MidiDeviceConfig[];
}

export interface EnumeratedAudioDevice {
  deviceId: string;
  label: string;
  kind: 'audioinput' | 'audiooutput';
}

export interface EnumeratedMidiPort {
  id: string;
  name: string;
  manufacturer: string;
  direction: MidiPortDirection;
  state: string;
}

export type LibraryClipKind = 'audio' | 'midi' | 'curve';

export interface LibraryClipEntry {
  assetPath: string;
  fileName: string;
  category: 'audio' | 'midi' | 'curves' | 'recordings';
  kind: LibraryClipKind;
  sizeBytes: number;
  updatedAt: number;
}

export interface CurveClipFile {
  schema: 'qwnsr-curve/1';
  name: string;
  points: CurvePoint[];
}
