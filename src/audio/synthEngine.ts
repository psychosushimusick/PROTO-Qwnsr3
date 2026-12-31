import type { AudioLoopData, LoopNode, MidiWaveType } from '../types/loop';
import { midiPitchToFrequency } from '../utils/midiCodec';
import {
  encodeWavPcm16,
  extractWaveformPeaks,
  reverseSamples,
  trimSamples,
} from '../utils/wavCodec';
import { getCanvasAssetUrl, uploadCanvasAssetBytes } from '../utils/workspaceApi';

interface ActiveAudioHandle {
  source: AudioBufferSourceNode;
  gain: GainNode;
}

class SynthEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private masterVolume = 0.72;
  private bufferCache = new Map<string, AudioBuffer>();
  private reversedCache = new Map<string, AudioBuffer>();
  private pendingLoads = new Map<string, Promise<AudioBuffer | null>>();
  private activeSources = new Map<string, ActiveAudioHandle>();
  private activeMidiOscs = new Set<OscillatorNode>();

  public ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    try {
      if (!this.ctx) {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return null;
        this.ctx = new AudioCtx();
        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.value = this.masterVolume;

        const comp = this.ctx.createDynamicsCompressor();
        comp.threshold.value = -10;
        comp.knee.value = 18;
        comp.ratio.value = 6;
        comp.attack.value = 0.004;
        comp.release.value = 0.14;

        this.masterGain.connect(comp);
        comp.connect(this.ctx.destination);
      }
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return this.ctx;
    } catch {
      return null;
    }
  }

  public setMasterVolume(volume: number) {
    this.masterVolume = Math.max(0, Math.min(1, volume));
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.masterVolume, this.ctx.currentTime, 0.015);
    }
  }

  /** Soft neutral click/pulse when a generic loop node has an active unmuted step. */
  public triggerLoopPulse(loop: LoopNode, accent = 1) {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    const level = Math.max(0.01, Math.min(1, loop.volume * accent));

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(520, now);
    osc.frequency.exponentialRampToValueAtTime(280, now + 0.045);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(level * 0.22, now + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.085);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.095);
  }

  /** Polyphonic neutral MIDI note synth playback. */
  public triggerMidiNote(
    pitch: number,
    durationSec: number,
    velocity: number,
    wave: MidiWaveType,
    volume: number,
  ) {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    const freq = midiPitchToFrequency(Math.max(0, Math.min(127, pitch)));
    const dur = Math.max(0.05, Math.min(8, durationSec));
    const level = Math.max(0.01, Math.min(1, velocity * volume * 0.32));

    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    osc.type = wave;
    osc.frequency.setValueAtTime(freq, now);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(wave === 'sawtooth' || wave === 'square' ? Math.min(6000, freq * 6) : 9000, now);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(level, now + 0.008);
    gain.gain.setValueAtTime(level * 0.85, now + Math.max(0.012, dur * 0.72));
    gain.gain.exponentialRampToValueAtTime(0.0001, now + dur + 0.04);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);

    this.activeMidiOscs.add(osc);
    osc.onended = () => {
      this.activeMidiOscs.delete(osc);
    };

    osc.start(now);
    osc.stop(now + dur + 0.06);
  }

  public stopAllMidiNotes() {
    for (const osc of this.activeMidiOscs) {
      try {
        osc.stop();
      } catch {
        // Already stopped
      }
    }
    this.activeMidiOscs.clear();
  }

  private getAssetKey(folderName: string, assetPath: string): string {
    return `${folderName}::${assetPath}`;
  }

  public getCachedBuffer(folderName: string, assetPath: string): AudioBuffer | null {
    return this.bufferCache.get(this.getAssetKey(folderName, assetPath)) ?? null;
  }

  public async loadAudioAsset(folderName: string, assetPath: string): Promise<AudioBuffer | null> {
    const key = this.getAssetKey(folderName, assetPath);
    const cached = this.bufferCache.get(key);
    if (cached) return cached;

    const existing = this.pendingLoads.get(key);
    if (existing) return existing;

    const promise = (async () => {
      const ctx = this.ensureContext();
      if (!ctx) return null;
      try {
        const url = getCanvasAssetUrl(folderName, assetPath);
        const res = await fetch(url);
        if (!res.ok) return null;
        const arrayBuf = await res.arrayBuffer();
        const decoded = await ctx.decodeAudioData(arrayBuf);
        this.bufferCache.set(key, decoded);
        return decoded;
      } catch (err) {
        console.warn('Failed to decode audio asset:', assetPath, err);
        return null;
      } finally {
        this.pendingLoads.delete(key);
      }
    })();

    this.pendingLoads.set(key, promise);
    return promise;
  }

  public cacheDecodedBuffer(folderName: string, assetPath: string, buffer: AudioBuffer) {
    const key = this.getAssetKey(folderName, assetPath);
    this.bufferCache.set(key, buffer);
    this.reversedCache.delete(key);
  }

  public invalidateAudioCache(folderName: string, assetPath: string) {
    const key = this.getAssetKey(folderName, assetPath);
    this.bufferCache.delete(key);
    this.reversedCache.delete(key);
    this.pendingLoads.delete(key);
  }

  public async setOutputSinkId(deviceId: string): Promise<boolean> {
    const ctx = this.ensureContext();
    if (!ctx) return false;
    const sinkable = ctx as unknown as { setSinkId?: (id: string) => Promise<void> };
    if (typeof sinkable.setSinkId !== 'function') return false;
    try {
      await sinkable.setSinkId(deviceId === 'default' ? '' : deviceId);
      return true;
    } catch {
      return false;
    }
  }

  public playTestTone(durationSec = 0.45) {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(440, now);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.18, now + 0.02);
    gain.gain.setValueAtTime(0.18, now + Math.max(0.05, durationSec - 0.08));
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + durationSec + 0.02);
  }

  public async fetchFreshAudioBuffer(folderName: string, assetPath: string): Promise<AudioBuffer | null> {
    this.invalidateAudioCache(folderName, assetPath);
    const ctx = this.ensureContext();
    if (!ctx) return null;
    try {
      const url = getCanvasAssetUrl(folderName, assetPath);
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) return null;
      const arrayBuf = await res.arrayBuffer();
      const decoded = await ctx.decodeAudioData(arrayBuf);
      this.cacheDecodedBuffer(folderName, assetPath, decoded);
      return decoded;
    } catch {
      return null;
    }
  }

  /**
   * Renders an audio asset with trim/reverse/fade baked in and saves either to the
   * existing source file or to a new file in the requested category.
   */
  public async saveEditedAudioAsset(
    folderName: string,
    sourceAssetPath: string,
    targetCategory: 'audio' | 'recordings',
    targetFileName: string,
    options: { trimStart: number; trimEnd: number; reverse: boolean; fadeInSec: number; fadeOutSec: number },
  ): Promise<{
    assetPath: string;
    fileName: string;
    originalDurationSec: number;
    waveformPeaks: number[];
  } | null> {
    const buffer = await this.loadAudioAsset(folderName, sourceAssetPath);
    const ctx = this.ensureContext();
    if (!buffer || !ctx) return null;

    const channels: Float32Array[] = [];
    const sr = buffer.sampleRate;
    const fadeInSamples = Math.max(0, Math.round(options.fadeInSec * sr));
    const fadeOutSamples = Math.max(0, Math.round(options.fadeOutSec * sr));

    for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
      let sliced = trimSamples(buffer.getChannelData(ch), options.trimStart, options.trimEnd);
      if (options.reverse) {
        sliced = reverseSamples(sliced);
      } else {
        sliced = new Float32Array(sliced);
      }
      const inLen = Math.min(fadeInSamples, Math.floor(sliced.length * 0.45));
      for (let i = 0; i < inLen; i++) {
        sliced[i] *= i / Math.max(1, inLen);
      }
      const outLen = Math.min(fadeOutSamples, Math.floor(sliced.length * 0.45));
      for (let i = 0; i < outLen; i++) {
        sliced[sliced.length - 1 - i] *= i / Math.max(1, outLen);
      }
      channels.push(sliced);
    }

    const wavBytes = encodeWavPcm16(channels, sr);
    const safeName = targetFileName.toLowerCase().endsWith('.wav')
      ? targetFileName
      : `${targetFileName.replace(/\.[^.]+$/, '')}.wav`;
    const upload = await uploadCanvasAssetBytes(folderName, targetCategory, safeName, wavBytes);

    const newBuf = ctx.createBuffer(channels.length, channels[0].length, sr);
    channels.forEach((data, ch) => newBuf.getChannelData(ch).set(data));
    this.cacheDecodedBuffer(folderName, upload.assetPath, newBuf);

    return {
      assetPath: upload.assetPath,
      fileName: upload.fileName,
      originalDurationSec: Number(newBuf.duration.toFixed(4)),
      waveformPeaks: extractWaveformPeaks(channels[0], 96),
    };
  }

  private getReversedBuffer(key: string, buffer: AudioBuffer): AudioBuffer {
    const cached = this.reversedCache.get(key);
    if (cached) return cached;
    const ctx = this.ensureContext();
    if (!ctx) return buffer;
    const rev = ctx.createBuffer(buffer.numberOfChannels, buffer.length, buffer.sampleRate);
    for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
      rev.getChannelData(ch).set(reverseSamples(buffer.getChannelData(ch)));
    }
    this.reversedCache.set(key, rev);
    return rev;
  }

  public stopAudioLoop(loopId: string) {
    const active = this.activeSources.get(loopId);
    if (!active) return;
    try {
      active.source.stop();
      active.source.disconnect();
      active.gain.disconnect();
    } catch {
      // Ignore already stopped
    }
    this.activeSources.delete(loopId);
  }

  public stopAllAudioLoops() {
    for (const id of [...this.activeSources.keys()]) {
      this.stopAudioLoop(id);
    }
    this.stopAllMidiNotes();
  }

  /**
   * Starts playback of an audio loop's selected section starting from `offsetPhase` (0..1),
   * respecting reverse, stretchRatio (elongate), pitchSemitones, and fadeIn/fadeOut.
   */
  public startAudioLoop(
    loopId: string,
    folderName: string,
    audio: AudioLoopData,
    volume: number,
    offsetPhase = 0,
  ) {
    if (!audio.assetPath) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;

    const key = this.getAssetKey(folderName, audio.assetPath);
    const rawBuffer = this.bufferCache.get(key);
    if (!rawBuffer) {
      // Kick off async decode so subsequent cycles play immediately
      void this.loadAudioAsset(folderName, audio.assetPath);
      return;
    }

    this.stopAudioLoop(loopId);

    const playBuffer = audio.reverse ? this.getReversedBuffer(key, rawBuffer) : rawBuffer;
    const totalDur = playBuffer.duration;
    const tStart = Math.max(0, Math.min(0.99, audio.trimStart));
    const tEnd = Math.max(tStart + 0.01, Math.min(1, audio.trimEnd));

    // When reversed, map the selected [trimStart, trimEnd] region symmetrically
    const regionStartSec = audio.reverse ? (1 - tEnd) * totalDur : tStart * totalDur;
    const regionDurSec = Math.max(0.02, (tEnd - tStart) * totalDur);
    const safeOffset = Math.max(0, Math.min(0.98, offsetPhase));
    const startSec = regionStartSec + safeOffset * regionDurSec;
    const remainingBufSec = Math.max(0.01, regionDurSec * (1 - safeOffset));

    const stretch = Math.max(0.25, Math.min(8, audio.stretchRatio || 1));
    const pitchMul = Math.pow(2, (audio.pitchSemitones || 0) / 12);
    const playbackRate = Math.max(0.125, Math.min(8, pitchMul / stretch));
    const realRemainingSec = remainingBufSec / playbackRate;

    const source = ctx.createBufferSource();
    source.buffer = playBuffer;
    source.playbackRate.setValueAtTime(playbackRate, ctx.currentTime);

    const gain = ctx.createGain();
    const now = ctx.currentTime;
    const level = Math.max(0.001, Math.min(1, volume));
    const fadeIn = safeOffset < 0.02 ? Math.min(realRemainingSec * 0.45, Math.max(0.004, audio.fadeInSec || 0.008)) : 0.008;
    const fadeOut = Math.min(realRemainingSec * 0.45, Math.max(0.008, audio.fadeOutSec || 0.015));

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(level, now + fadeIn);
    if (realRemainingSec > fadeIn + fadeOut + 0.01) {
      gain.gain.setValueAtTime(level, now + realRemainingSec - fadeOut);
    }
    gain.gain.exponentialRampToValueAtTime(0.0001, now + realRemainingSec);

    source.connect(gain);
    gain.connect(this.masterGain);

    this.activeSources.set(loopId, { source, gain });
    source.onended = () => {
      if (this.activeSources.get(loopId)?.source === source) {
        this.activeSources.delete(loopId);
      }
    };

    try {
      source.start(now, startSec, remainingBufSec);
    } catch {
      this.activeSources.delete(loopId);
    }
  }

  /**
   * Decodes any audio File/Blob uploaded or recorded by the user, computes peaks,
   * and uploads the file to the canvas workspace asset folder.
   */
  public async importAudioBlob(
    folderName: string,
    category: 'audio' | 'recordings',
    fileName: string,
    blob: Blob,
  ): Promise<{
    assetPath: string;
    fileName: string;
    originalDurationSec: number;
    waveformPeaks: number[];
  }> {
    const arrayBuf = await blob.arrayBuffer();
    const bytes = new Uint8Array(arrayBuf);
    const upload = await uploadCanvasAssetBytes(folderName, category, fileName, bytes);

    const ctx = this.ensureContext();
    let duration = 2;
    let peaks: number[] = [];
    if (ctx) {
      try {
        const decoded = await ctx.decodeAudioData(arrayBuf.slice(0));
        duration = Number(decoded.duration.toFixed(4));
        peaks = extractWaveformPeaks(decoded.getChannelData(0), 96);
        this.cacheDecodedBuffer(folderName, upload.assetPath, decoded);
      } catch (err) {
        console.warn('Could not decode uploaded audio for waveform:', err);
      }
    }

    return {
      assetPath: upload.assetPath,
      fileName: upload.fileName,
      originalDurationSec: duration,
      waveformPeaks: peaks,
    };
  }

  /**
   * Destructively cuts/crops an audio asset to its current [trimStart, trimEnd] selection
   * (and bakes reverse if active), saves a new WAV file inside `assets/audio/`, and caches it.
   */
  public async cropAudioAsset(
    folderName: string,
    audio: AudioLoopData,
  ): Promise<{
    assetPath: string;
    fileName: string;
    originalDurationSec: number;
    waveformPeaks: number[];
  } | null> {
    if (!audio.assetPath) return null;
    const buffer = await this.loadAudioAsset(folderName, audio.assetPath);
    const ctx = this.ensureContext();
    if (!buffer || !ctx) return null;

    const channels: Float32Array[] = [];
    for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
      let sliced = trimSamples(buffer.getChannelData(ch), audio.trimStart, audio.trimEnd);
      if (audio.reverse) {
        sliced = reverseSamples(sliced);
      }
      channels.push(sliced);
    }

    const wavBytes = encodeWavPcm16(channels, buffer.sampleRate);
    const baseName = (audio.fileName || 'sample').replace(/\.[^.]+$/, '').slice(0, 32);
    const newName = `${baseName}-cut-${Date.now().toString(36)}.wav`;
    const upload = await uploadCanvasAssetBytes(folderName, 'audio', newName, wavBytes);

    const newBuf = ctx.createBuffer(channels.length, channels[0].length, buffer.sampleRate);
    channels.forEach((data, ch) => newBuf.getChannelData(ch).set(data));
    this.cacheDecodedBuffer(folderName, upload.assetPath, newBuf);

    return {
      assetPath: upload.assetPath,
      fileName: upload.fileName,
      originalDurationSec: Number(newBuf.duration.toFixed(4)),
      waveformPeaks: extractWaveformPeaks(channels[0], 96),
    };
  }
}

export const synthEngine = new SynthEngine();
