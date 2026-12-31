import type {
  AudioBus,
  AudioDriverConfig,
  EnumeratedAudioDevice,
  EnumeratedMidiPort,
  HardwareIoState,
  MidiDeviceConfig,
} from '../types/hardware';
import {
  computeLatencyMs,
  createDefaultHardwareIoState,
  mergeEnumeratedMidiPorts,
  normalizeHardwareIoState,
  parseRawMidiMessage,
} from './hardwareIoLogic';
import { fetchHardwareIoConfig, saveHardwareIoConfig } from '../utils/workspaceApi';
import { synthEngine } from './synthEngine';

const STORAGE_KEY = 'qwnsr-hardware-io-v1';

export type MidiNoteInEvent = {
  deviceId: string;
  pitch: number;
  velocity: number;
  channel: number;
  type: 'noteon' | 'noteoff';
};

export type MidiControlInEvent = {
  deviceId: string;
  channel: number;
  messageType: 'cc' | 'note';
  number: number;
  value: number; // normalized 0..1
};

export type MidiSupportStatus = 'idle' | 'ready' | 'unsupported' | 'denied';

interface InputMeterHandle {
  stream: MediaStream;
  source: MediaStreamAudioSourceNode;
  analyser: AnalyserNode;
  data: Float32Array<ArrayBuffer>;
}

class HardwareIoEngine {
  private state: HardwareIoState = createDefaultHardwareIoState();
  private audioDevices: EnumeratedAudioDevice[] = [];
  private midiPorts: EnumeratedMidiPort[] = [];
  private midiStatus: MidiSupportStatus = 'idle';
  private audioPermissionGranted = false;

  private midiAccess: MIDIAccess | null = null;
  private listeners = new Set<() => void>();
  private midiNoteInListeners = new Set<(ev: MidiNoteInEvent) => void>();
  private midiControlListeners = new Set<(ev: MidiControlInEvent) => void>();
  private midiActivityTimestamps = new Map<string, number>();
  private inputMeters = new Map<string, InputMeterHandle>();
  private monitoredBusIds = new Set<string>();
  private saveTimer: number | null = null;
  private initialized = false;

  public getState(): HardwareIoState {
    return this.state;
  }

  public getAudioDevices(): EnumeratedAudioDevice[] {
    return this.audioDevices;
  }

  public getMidiPorts(): EnumeratedMidiPort[] {
    return this.midiPorts;
  }

  public getMidiStatus(): MidiSupportStatus {
    return this.midiStatus;
  }

  public isAudioAuthorized(): boolean {
    return this.audioPermissionGranted;
  }

  public getLastMidiActivity(deviceId: string): number {
    return this.midiActivityTimestamps.get(deviceId) ?? 0;
  }

  public subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public onMidiNoteIn(listener: (ev: MidiNoteInEvent) => void): () => void {
    this.midiNoteInListeners.add(listener);
    return () => {
      this.midiNoteInListeners.delete(listener);
    };
  }

  public onMidiControlMessage(listener: (ev: MidiControlInEvent) => void): () => void {
    this.midiControlListeners.add(listener);
    return () => {
      this.midiControlListeners.delete(listener);
    };
  }

  private emit() {
    for (const l of this.listeners) {
      l();
    }
  }

  private scheduleSave() {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(this.state));
    } catch {
      // Ignore storage quota error
    }
    if (this.saveTimer !== null) {
      window.clearTimeout(this.saveTimer);
    }
    this.saveTimer = window.setTimeout(() => {
      void saveHardwareIoConfig(this.state).catch(() => {
        // Keep localStorage copy silently if offline
      });
    }, 220);
  }

  public async initialize(): Promise<void> {
    if (this.initialized) return;
    this.initialized = true;

    try {
      const serverState = await fetchHardwareIoConfig();
      if (serverState) {
        this.state = normalizeHardwareIoState(serverState);
      } else if (typeof window !== 'undefined') {
        const raw = window.localStorage.getItem(STORAGE_KEY);
        if (raw) {
          this.state = normalizeHardwareIoState(JSON.parse(raw) as Partial<HardwareIoState>);
        }
      }
    } catch {
      // Keep default state
    }

    await this.scanAudioDevices();
    await this.requestMidiAccess(false);
    this.emit();
  }

  public async scanAudioDevices(): Promise<EnumeratedAudioDevice[]> {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) {
      this.audioDevices = [];
      this.emit();
      return [];
    }
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const filtered: EnumeratedAudioDevice[] = [];
      let inIdx = 1;
      let outIdx = 1;
      for (const d of devices) {
        if (d.kind !== 'audioinput' && d.kind !== 'audiooutput') continue;
        if (d.label) this.audioPermissionGranted = true;
        filtered.push({
          deviceId: d.deviceId || 'default',
          label:
            d.label ||
            (d.kind === 'audioinput' ? `Audio Input ${inIdx++}` : `Audio Output ${outIdx++}`),
          kind: d.kind,
        });
      }
      this.audioDevices = filtered;
      this.emit();
      return filtered;
    } catch {
      this.audioDevices = [];
      this.emit();
      return [];
    }
  }

  public async authorizeAudioDevices(): Promise<boolean> {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      return false;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((t) => t.stop());
      this.audioPermissionGranted = true;
      await this.scanAudioDevices();
      return true;
    } catch {
      return false;
    }
  }

  public async requestMidiAccess(force = true): Promise<MidiSupportStatus> {
    if (typeof navigator === 'undefined' || typeof navigator.requestMIDIAccess !== 'function') {
      this.midiStatus = 'unsupported';
      this.emit();
      return this.midiStatus;
    }
    if (this.midiAccess && !force) {
      this.syncMidiPortsFromAccess();
      return this.midiStatus;
    }
    try {
      const access = await navigator.requestMIDIAccess({ sysex: false });
      this.midiAccess = access;
      this.midiStatus = 'ready';
      access.onstatechange = () => {
        this.syncMidiPortsFromAccess();
      };
      this.syncMidiPortsFromAccess();
      return this.midiStatus;
    } catch {
      this.midiStatus = 'denied';
      this.emit();
      return this.midiStatus;
    }
  }

  private syncMidiPortsFromAccess() {
    if (!this.midiAccess) return;
    const ports: EnumeratedMidiPort[] = [];

    this.midiAccess.inputs.forEach((input) => {
      ports.push({
        id: input.id,
        name: input.name || 'MIDI Input',
        manufacturer: input.manufacturer || 'Hardware',
        direction: 'in',
        state: input.state,
      });
      input.onmidimessage = (event) => {
        this.handleIncomingMidi(input.id, event.data);
      };
    });

    this.midiAccess.outputs.forEach((output) => {
      ports.push({
        id: output.id,
        name: output.name || 'MIDI Output',
        manufacturer: output.manufacturer || 'Hardware',
        direction: 'out',
        state: output.state,
      });
    });

    this.midiPorts = ports;
    this.state = {
      ...this.state,
      midiDevices: mergeEnumeratedMidiPorts(this.state.midiDevices, ports),
    };
    this.scheduleSave();
    this.emit();
  }

  private handleIncomingMidi(deviceId: string, data: Uint8Array | null) {
    if (!data || data.length === 0) return;
    const dev = this.state.midiDevices.find((d) => d.id === deviceId && d.direction === 'in');
    if (dev && !dev.enabled) return;

    const msg = parseRawMidiMessage(data);
    if (dev && dev.channelFilter !== 'all' && msg.channel > 0 && msg.channel !== dev.channelFilter) {
      return;
    }

    this.midiActivityTimestamps.set(deviceId, performance.now());

    // MIDI Thru forwarding to enabled MIDI outputs with midiThru
    if (dev?.midiThru && this.midiAccess) {
      this.midiAccess.outputs.forEach((out) => {
        const outCfg = this.state.midiDevices.find((d) => d.id === out.id && d.direction === 'out');
        if (!outCfg || outCfg.enabled) {
          try {
            out.send(Array.from(data));
          } catch {
            // Ignore send error
          }
        }
      });
    }

    if (msg.type === 'noteon' || msg.type === 'noteoff') {
      const ev: MidiNoteInEvent = {
        deviceId,
        pitch: msg.data1,
        velocity: msg.type === 'noteon' ? Math.max(0.05, msg.data2 / 127) : 0,
        channel: msg.channel,
        type: msg.type,
      };
      for (const listener of this.midiNoteInListeners) {
        listener(ev);
      }
      if (msg.type === 'noteon') {
        const ctrl: MidiControlInEvent = {
          deviceId,
          channel: msg.channel,
          messageType: 'note',
          number: msg.data1,
          value: msg.data2 / 127,
        };
        for (const listener of this.midiControlListeners) {
          listener(ctrl);
        }
      }
    } else if (msg.type === 'cc') {
      const ctrl: MidiControlInEvent = {
        deviceId,
        channel: msg.channel,
        messageType: 'cc',
        number: msg.data1,
        value: msg.data2 / 127,
      };
      for (const listener of this.midiControlListeners) {
        listener(ctrl);
      }
    }
  }

  public sendMidiNote(
    deviceId: string | null | undefined,
    pitch: number,
    durationSec: number,
    velocity = 0.82,
    channel = 1,
  ) {
    if (!deviceId || !this.midiAccess) return;
    const dev = this.state.midiDevices.find((d) => d.id === deviceId && d.direction === 'out');
    if (!dev || !dev.enabled || dev.isVirtual) return;

    const output = this.midiAccess.outputs.get(deviceId);
    if (!output) return;

    const ch = Math.max(0, Math.min(15, (dev.channelFilter === 'all' ? channel : dev.channelFilter) - 1));
    const safePitch = Math.max(0, Math.min(127, Math.round(pitch)));
    const safeVel = Math.max(1, Math.min(127, Math.round(velocity * 127)));
    try {
      output.send([0x90 | ch, safePitch, safeVel]);
      this.midiActivityTimestamps.set(deviceId, performance.now());
      window.setTimeout(() => {
        try {
          output.send([0x80 | ch, safePitch, 0]);
        } catch {
          // Ignore disconnected output
        }
      }, Math.max(40, Math.round(durationSec * 1000)));
    } catch {
      // Ignore send error
    }
  }

  public updateAudioDriver(patch: Partial<AudioDriverConfig>) {
    const nextDriver: AudioDriverConfig = {
      ...this.state.audioDriver,
      ...patch,
    };
    const lat = computeLatencyMs(nextDriver.sampleRate, nextDriver.bufferSize);
    nextDriver.inputLatencyMs = lat;
    nextDriver.outputLatencyMs = lat;

    this.state = {
      ...this.state,
      audioDriver: nextDriver,
    };

    if (patch.outputDeviceId !== undefined) {
      void synthEngine.setOutputSinkId(nextDriver.outputDeviceId);
    }

    this.scheduleSave();
    this.emit();
  }

  public addAudioBus(direction: 'in' | 'out', channels: 'mono' | 'stereo') {
    const list = direction === 'in' ? this.state.audioInputs : this.state.audioOutputs;
    const maxEnd = list.reduce((m, b) => Math.max(m, b.channelStart + (b.channels === 'stereo' ? 2 : 1)), 1);
    const channelStart = Math.min(63, maxEnd);
    const nextBus: AudioBus = {
      id: `bus-${direction}-${Date.now().toString(36)}-${Math.floor(Math.random() * 1000)}`,
      name: `${channels === 'stereo' ? 'Stereo' : 'Mono'} ${direction === 'in' ? 'In' : 'Out'} ${list.length + 1}`,
      direction,
      channels,
      channelStart,
      deviceId: direction === 'in' ? this.state.audioDriver.inputDeviceId : this.state.audioDriver.outputDeviceId,
      enabled: true,
      ...(direction === 'out' && list.length === 0 ? { isMain: true } : {}),
    };

    this.state = {
      ...this.state,
      audioInputs: direction === 'in' ? [...this.state.audioInputs, nextBus] : this.state.audioInputs,
      audioOutputs: direction === 'out' ? [...this.state.audioOutputs, nextBus] : this.state.audioOutputs,
    };
    this.scheduleSave();
    this.emit();
  }

  public updateAudioBus(busId: string, patch: Partial<AudioBus>) {
    const updateList = (list: AudioBus[]) =>
      list.map((b) => {
        if (b.id === busId) return { ...b, ...patch };
        if (patch.isMain && b.direction === 'out') return { ...b, isMain: false };
        return b;
      });

    this.state = {
      ...this.state,
      audioInputs: updateList(this.state.audioInputs),
      audioOutputs: updateList(this.state.audioOutputs),
    };
    this.scheduleSave();
    this.emit();
  }

  public removeAudioBus(busId: string) {
    this.stopInputMeter(busId);
    const nextIn = this.state.audioInputs.filter((b) => b.id !== busId);
    const nextOut = this.state.audioOutputs.filter((b) => b.id !== busId);
    if (nextOut.length > 0 && !nextOut.some((b) => b.isMain)) {
      nextOut[0] = { ...nextOut[0], isMain: true };
    }
    this.state = {
      ...this.state,
      audioInputs: nextIn,
      audioOutputs: nextOut,
    };
    this.scheduleSave();
    this.emit();
  }

  public addVirtualMidiDevice(direction: 'in' | 'out', name?: string) {
    const count = this.state.midiDevices.filter((d) => d.isVirtual).length + 1;
    const dev: MidiDeviceConfig = {
      id: `virtual-midi-${direction}-${Date.now().toString(36)}`,
      name: name?.trim() || `Virtual ${direction === 'in' ? 'Controller' : 'Synth'} ${count}`,
      manufacturer: 'Virtual',
      direction,
      enabled: true,
      sendClock: false,
      sendTransport: false,
      mpeEnabled: false,
      channelFilter: 'all',
      midiThru: false,
      isVirtual: true,
    };
    this.state = {
      ...this.state,
      midiDevices: [...this.state.midiDevices, dev],
    };
    this.scheduleSave();
    this.emit();
  }

  public updateMidiDevice(deviceId: string, patch: Partial<MidiDeviceConfig>) {
    this.state = {
      ...this.state,
      midiDevices: this.state.midiDevices.map((d) => (d.id === deviceId ? { ...d, ...patch } : d)),
    };
    this.scheduleSave();
    this.emit();
  }

  public removeMidiDevice(deviceId: string) {
    this.state = {
      ...this.state,
      midiDevices: this.state.midiDevices.filter((d) => d.id !== deviceId),
    };
    this.scheduleSave();
    this.emit();
  }

  public resolveInputDeviceId(busId: string | null | undefined): string | null {
    if (!busId) {
      const id = this.state.audioDriver.inputDeviceId;
      return id && id !== 'default' ? id : null;
    }
    const bus = this.state.audioInputs.find((b) => b.id === busId);
    const id = bus?.deviceId || this.state.audioDriver.inputDeviceId;
    return id && id !== 'default' ? id : null;
  }

  public async startInputMeter(busId: string, deviceId?: string): Promise<boolean> {
    if (this.inputMeters.has(busId)) return true;
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) return false;
    const ctx = synthEngine.ensureContext();
    if (!ctx) return false;
    try {
      const targetId = deviceId && deviceId !== 'default' ? deviceId : undefined;
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: targetId ? { deviceId: { exact: targetId } } : true,
      });
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      this.inputMeters.set(busId, {
        stream,
        source,
        analyser,
        data: new Float32Array(analyser.fftSize),
      });
      this.audioPermissionGranted = true;
      return true;
    } catch {
      return false;
    }
  }

  public stopInputMeter(busId: string) {
    const handle = this.inputMeters.get(busId);
    if (!handle) return;
    handle.source.disconnect();
    handle.stream.getTracks().forEach((t) => t.stop());
    this.inputMeters.delete(busId);
  }

  public stopAllInputMeters() {
    for (const id of [...this.inputMeters.keys()]) {
      this.stopInputMeter(id);
    }
  }

  public getInputLevel(busId: string): number {
    const handle = this.inputMeters.get(busId);
    if (!handle) return 0;
    handle.analyser.getFloatTimeDomainData(handle.data);
    let sum = 0;
    for (let i = 0; i < handle.data.length; i++) {
      const v = handle.data[i];
      sum += v * v;
    }
    const rms = Math.sqrt(sum / handle.data.length);
    return Math.min(1, rms * 3.2);
  }

  public getInputSourceNode(busId: string): AudioNode | null {
    return this.inputMeters.get(busId)?.source ?? null;
  }

  public setInputMonitoring(busId: string, enabled: boolean): boolean {
    const handle = this.inputMeters.get(busId);
    const ctx = synthEngine.ensureContext();
    if (!handle || !ctx) {
      if (!enabled) this.monitoredBusIds.delete(busId);
      return false;
    }
    if (enabled && !this.monitoredBusIds.has(busId)) {
      try {
        handle.source.connect(ctx.destination);
        this.monitoredBusIds.add(busId);
      } catch {
        return false;
      }
    } else if (!enabled && this.monitoredBusIds.has(busId)) {
      try {
        handle.source.disconnect(ctx.destination);
      } catch {
        // Ignore already disconnected
      }
      this.monitoredBusIds.delete(busId);
    }
    return this.monitoredBusIds.has(busId);
  }

  /** Returns real low-resolution bipolar waveform samples [-1, 1] from an active hardware audio input analyser. */
  public getInputWaveformBins(busId: string | null | undefined, binCount = 16): number[] {
    if (!busId) return [];
    const handle = this.inputMeters.get(busId);
    if (!handle) return [];
    handle.analyser.getFloatTimeDomainData(handle.data);
    const count = Math.max(4, Math.min(32, binCount));
    const step = Math.max(1, Math.floor(handle.data.length / count));
    const bins: number[] = new Array(count);
    for (let b = 0; b < count; b++) {
      let peak = 0;
      const start = b * step;
      const end = Math.min(handle.data.length, start + step);
      for (let i = start; i < end; i++) {
        const s = handle.data[i];
        if (Math.abs(s) > Math.abs(peak)) peak = s;
      }
      bins[b] = Math.max(-1, Math.min(1, peak * 1.8));
    }
    return bins;
  }
}

export const hardwareIoEngine = new HardwareIoEngine();
