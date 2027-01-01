export type AudioDriverType = 'webaudio' | 'coreaudio' | 'wasapi' | 'asio' | 'alsa' | 'jack';

export interface AudioBusConfig {
  id: string;
  name: string;
  channelIndices: number[]; // 1-based channel numbers
  stereo: boolean;
  deviceId: string | null;
}

export interface AudioDriverSettings {
  driver: AudioDriverType;
  inputDeviceId: string | null;
  outputDeviceId: string | null;
  sampleRate: 44100 | 48000 | 88200 | 96000;
  bufferSize: 64 | 128 | 256 | 512 | 1024;
  inputBuses: AudioBusConfig[];
  outputBuses: AudioBusConfig[];
}

export type MidiPortDirection = 'input' | 'output';

export interface MidiDeviceRule {
  deviceId: string;
  name: string;
  direction: MidiPortDirection;
  enabled: boolean;
  /** Receive or transmit MIDI Beat Clock (24 PPQN) */
  syncClock: boolean;
  /** Allow MIDI Learn / remote control messages */
  remoteControl: boolean;
  /** Filter channel (0 = Omni/All, 1..16 = specific channel) */
  channel: number;
}

export interface HardwareIoState {
  schema: 'qwnsr-io/1';
  updatedAt: number;
  audioDriver: AudioDriverSettings;
  midiDevices: MidiDeviceRule[];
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
  /** Relative folder path inside the canvas assets directory (e.g. 'audio/drums') */
  folderPath?: string;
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

import type { CurvePoint } from './loop';
