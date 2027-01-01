import type { AudioLoopData, FxNodeData, LoopNode, MidiWaveType, ProximityBeam, TimeSignature } from '../types/loop';
import { getBeatsPerBar, getEffectiveNodeGain, isNodeEffectivelyMuted } from '../utils/dawMath';
import { canConnectSignalNodes, computeChannelMatrixGains } from '../utils/proximityMath';
import { getEqBandFilterSpec, normalizeSignalToTriggerData } from '../engine/signalToTrigger';
import { getEffectiveDurationSeconds } from '../utils/loopMath';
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

interface FxBusNodes {
  inputSum: GainNode;
  dryGain: GainNode;
  wetGain: GainNode;
  outputGain: GainNode;
  analyser: AnalyserNode;
  analyserData: Float32Array<ArrayBuffer>;
  fxType: FxNodeData['fxType'];
  effectNodes: AudioNode[];
  disposeEffect: () => void;
  convolver?: ConvolverNode;
  delay?: DelayNode;
  feedback?: GainNode;
  filter?: BiquadFilterNode;
  shaper?: WaveShaperNode;
  lastParam1: number;
  lastParam2: number;
  lastDry: number;
  lastWet: number;
  lastOut: number;
  lastDelay: number;
  lastFeedback: number;
  lastFreq: number;
  lastQ: number;
  lastAnalyserMs: number;
  lastMeterLevel: number;
  waveformBins: number[];
}

interface MasterBusNodes {
  inputSum: GainNode;
  outputGain: GainNode;
  compressor: DynamicsCompressorNode;
  analyser: AnalyserNode;
  analyserData: Float32Array<ArrayBuffer>;
  channelCount: number;
  lastOut: number;
  lastAnalyserMs: number;
  lastMeterLevel: number;
  waveformBins: number[];
}

const REVERB_CACHE_MAX = 48;
const REVERB_ENV_LUT_SIZE = 256;
const reverbImpulseCache = new WeakMap<AudioContext, Map<string, AudioBuffer>>();
const distortionCurveCache = new Map<number, Float32Array<ArrayBuffer>>();
const PARAM_EPSILON = 1e-4;
const ANALYSER_FRAME_MS = 8;

function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

function createReverbImpulse(ctx: AudioContext, decaySec: number, damping: number): AudioBuffer {
  const safeDecay = Math.max(0.25, Math.min(6.0, decaySec));
  const safeDamp = Math.max(0, Math.min(1, damping));
  const qDecay = Math.round(safeDecay * 20); // 0.05s quantization
  const qDamp = Math.round(safeDamp * 50); // 0.02 quantization
  const cacheKey = `${qDecay}:${qDamp}`;

  let ctxCache = reverbImpulseCache.get(ctx);
  if (!ctxCache) {
    ctxCache = new Map<string, AudioBuffer>();
    reverbImpulseCache.set(ctx, ctxCache);
  }
  const cached = ctxCache.get(cacheKey);
  if (cached) {
    ctxCache.delete(cacheKey);
    ctxCache.set(cacheKey, cached);
    return cached;
  }

  const length = Math.max(1024, Math.floor(ctx.sampleRate * (qDecay / 20)));
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
  const dampVal = qDamp / 50;
  const dampFactor = 1.4 + dampVal * 2.6;
  const lpA = 0.2 + dampVal * 0.55;
  const lpB = 0.8 - dampVal * 0.55;

  // 256-point envelope LUT eliminates up to 576k Math.pow() calls per stereo impulse
  const envLut = new Float32Array(REVERB_ENV_LUT_SIZE + 1);
  for (let i = 0; i <= REVERB_ENV_LUT_SIZE; i++) {
    envLut[i] = Math.pow(1 - i / REVERB_ENV_LUT_SIZE, dampFactor) * 0.7;
  }
  const lutScale = REVERB_ENV_LUT_SIZE / length;

  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    let lp = 0;
    // Fast XorShift32 PRNG (deterministic per channel, ~10x faster than Math.random)
    let seed = (ch === 0 ? 0x6d2b79f5 : 0x9e3779b9) ^ (qDecay * 2654435761) ^ (qDamp * 2246822519);
    if (seed === 0) seed = 0x12345678;
    for (let i = 0; i < length; i++) {
      const fIdx = i * lutScale;
      const idx = fIdx | 0;
      const frac = fIdx - idx;
      const env = envLut[idx] + (envLut[idx + 1] - envLut[idx]) * frac;
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      const white = (seed >>> 0) * 4.656612873077393e-10 - 1;
      lp = lp * lpA + white * lpB;
      data[i] = lp * env;
    }
  }

  if (ctxCache.size >= REVERB_CACHE_MAX) {
    const oldest = ctxCache.keys().next().value;
    if (oldest !== undefined) ctxCache.delete(oldest);
  }
  ctxCache.set(cacheKey, buffer);
  return buffer;
}

function makeDistortionCurve(drive01: number): Float32Array<ArrayBuffer> {
  const clamped = Math.max(0, Math.min(1, drive01));
  const key = Math.round(clamped * 100);
  const cached = distortionCurveCache.get(key);
  if (cached) return cached;

  const amount = 2 + (key / 100) * 90;
  const samples = 512;
  const curve = new Float32Array(new ArrayBuffer(samples * 4));
  const deg = Math.PI / 180;
  const coeff = (3 + amount) * 20 * deg;
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / samples - 1;
    curve[i] = (coeff * x) / (Math.PI + amount * Math.abs(x));
  }
  distortionCurveCache.set(key, curve);
  return curve;
}

interface SignalToTriggerAudioBus {
  inputSum: GainNode;
  passThroughGain: GainNode;
  eqFilter: BiquadFilterNode;
  analyser: AnalyserNode;
  lastBand: string;
  lastFreq: number;
  lastQ: number;
}

interface StereoBeamEdge {
  splitter: ChannelSplitterNode;
  g11: GainNode;
  g12: GainNode;
  g21: GainNode;
  g22: GainNode;
  merger: ChannelMergerNode;
  fromId: string;
  toId: string;
  lastMatrix: [number, number, number, number];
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

  // Spatial proximity routing graph
  private sourceBuses = new Map<string, GainNode>();
  private sourceBusGains = new Map<string, number>();
  private fxBuses = new Map<string, FxBusNodes>();
  private masterBuses = new Map<string, MasterBusNodes>();
  private s2tBuses = new Map<string, SignalToTriggerAudioBus>();
  private s2tTimeDomainScratch = new Float32Array(512);
  private scratchValidS2tIds = new Set<string>();
  private beamGains = new Map<string, StereoBeamEdge>();
  private hasMasterOutNodes = false;

  // Reusable scratch collections for zero-GC syncProximityGraph calls
  private scratchNodeMap = new Map<string, LoopNode>();
  private scratchValidMasterIds = new Set<string>();
  private scratchValidFxIds = new Set<string>();
  private scratchActiveBeamIds = new Set<string>();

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

  public getMaxHardwareChannels(): number {
    if (!this.ctx) return 8;
    return Math.max(2, this.ctx.destination.maxChannelCount || 2);
  }

  public setMasterVolume(volume: number) {
    this.masterVolume = Math.max(0, Math.min(1, volume));
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.masterVolume, this.ctx.currentTime, 0.015);
    }
  }

  private getOrCreateSourceBus(sourceId: string): GainNode | null {
    if (!this.ctx || !this.masterGain) return null;
    let bus = this.sourceBuses.get(sourceId);
    if (!bus) {
      bus = this.ctx.createGain();
      bus.gain.value = 1;
      // Fallback straight to global masterGain when no Master Out nodes exist on canvas
      if (!this.hasMasterOutNodes) {
        bus.connect(this.masterGain);
      }
      this.sourceBuses.set(sourceId, bus);
    }
    return bus;
  }

  private getOrCreateMasterBus(node: LoopNode): MasterBusNodes | null {
    if (!this.ctx) return null;
    const requestedCh = Math.max(1, Math.min(this.getMaxHardwareChannels(), node.masterOut?.channelCount ?? 2));
    let bus = this.masterBuses.get(node.id);
    if (!bus) {
      const inputSum = this.ctx.createGain();
      inputSum.gain.value = 1;
      const outputGain = this.ctx.createGain();
      outputGain.gain.value = Math.max(0, Math.min(1, node.volume));
      const compressor = this.ctx.createDynamicsCompressor();
      compressor.threshold.value = -8;
      compressor.knee.value = 14;
      compressor.ratio.value = 5;
      const analyser = this.ctx.createAnalyser();
      analyser.fftSize = 256;

      try {
        outputGain.channelCount = requestedCh;
        outputGain.channelCountMode = 'explicit';
        this.ctx.destination.channelCount = Math.max(2, requestedCh);
      } catch {
        // Ignore if host audio device locks channel count
      }

      inputSum.connect(outputGain);
      outputGain.connect(compressor);
      compressor.connect(analyser);
      analyser.connect(this.ctx.destination);

      const initialOut = node.enabled === false || node.muteSound ? 0 : Math.max(0, Math.min(1, node.volume)) * this.masterVolume;
      outputGain.gain.value = initialOut;
      bus = {
        inputSum,
        outputGain,
        compressor,
        analyser,
        analyserData: new Float32Array(new ArrayBuffer(analyser.fftSize * 4)),
        channelCount: requestedCh,
        lastOut: initialOut,
        lastAnalyserMs: -1,
        lastMeterLevel: 0,
        waveformBins: [],
      };
      this.masterBuses.set(node.id, bus);
    } else {
      const nextOut = node.enabled === false || node.muteSound ? 0 : Math.max(0, Math.min(1, node.volume)) * this.masterVolume;
      if (Math.abs(nextOut - bus.lastOut) > PARAM_EPSILON) {
        bus.outputGain.gain.setTargetAtTime(nextOut, this.ctx.currentTime, 0.02);
        bus.lastOut = nextOut;
      }
      if (bus.channelCount !== requestedCh) {
        bus.channelCount = requestedCh;
        try {
          bus.outputGain.channelCount = requestedCh;
          this.ctx.destination.channelCount = Math.max(2, requestedCh);
        } catch {
          // Ignore locked channel count
        }
      }
    }
    return bus;
  }

  private buildFxChain(ctx: AudioContext, fx: FxNodeData, inputSum: GainNode, wetGain: GainNode) {
    const effectNodes: AudioNode[] = [];
    let convolver: ConvolverNode | undefined;
    let delay: DelayNode | undefined;
    let feedback: GainNode | undefined;
    let filter: BiquadFilterNode | undefined;
    let shaper: WaveShaperNode | undefined;

    if (fx.fxType === 'reverb') {
      convolver = ctx.createConvolver();
      convolver.buffer = createReverbImpulse(ctx, 0.6 + fx.param1 * 4.2, fx.param2);
      inputSum.connect(convolver);
      convolver.connect(wetGain);
      effectNodes.push(convolver);
    } else if (fx.fxType === 'delay') {
      delay = ctx.createDelay(2.5);
      delay.delayTime.value = 0.06 + fx.param1 * 0.94;
      feedback = ctx.createGain();
      feedback.gain.value = Math.min(0.86, fx.param2 * 0.85);
      const damp = ctx.createBiquadFilter();
      damp.type = 'lowpass';
      damp.frequency.value = 3200;

      inputSum.connect(delay);
      delay.connect(damp);
      damp.connect(feedback);
      feedback.connect(delay);
      damp.connect(wetGain);
      effectNodes.push(delay, feedback, damp);
    } else if (fx.fxType === 'filter') {
      filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 140 * Math.pow(100, fx.param1);
      filter.Q.value = 0.7 + fx.param2 * 14;
      inputSum.connect(filter);
      filter.connect(wetGain);
      effectNodes.push(filter);
    } else if (fx.fxType === 'distortion') {
      shaper = ctx.createWaveShaper();
      shaper.curve = makeDistortionCurve(fx.param1);
      shaper.oversample = '2x';
      const tone = ctx.createBiquadFilter();
      tone.type = 'lowpass';
      tone.frequency.value = 900 + fx.param2 * 7000;
      inputSum.connect(shaper);
      shaper.connect(tone);
      tone.connect(wetGain);
      effectNodes.push(shaper, tone);
    } else {
      inputSum.connect(wetGain);
    }

    const disposeEffect = () => {
      for (const n of effectNodes) {
        try {
          n.disconnect();
        } catch {
          // Already disconnected
        }
      }
    };

    return { effectNodes, disposeEffect, convolver, delay, feedback, filter, shaper };
  }

  private getOrCreateFxBus(node: LoopNode): FxBusNodes | null {
    if (!this.ctx || !node.fx || node.fx.signalType !== 'audio') return null;
    const fx = node.fx;
    let bus = this.fxBuses.get(node.id);

    if (!bus) {
      const inputSum = this.ctx.createGain();
      inputSum.gain.value = 1;
      const dryGain = this.ctx.createGain();
      const wetGain = this.ctx.createGain();
      const outputGain = this.ctx.createGain();
      const analyser = this.ctx.createAnalyser();
      analyser.fftSize = 256;

      inputSum.connect(dryGain);
      dryGain.connect(outputGain);
      wetGain.connect(outputGain);
      outputGain.connect(analyser);

      const built = this.buildFxChain(this.ctx, fx, inputSum, wetGain);
      bus = {
        inputSum,
        dryGain,
        wetGain,
        outputGain,
        analyser,
        analyserData: new Float32Array(new ArrayBuffer(analyser.fftSize * 4)),
        fxType: fx.fxType,
        ...built,
        lastParam1: fx.param1,
        lastParam2: fx.param2,
        lastDry: -1,
        lastWet: -1,
        lastOut: -1,
        lastDelay: -1,
        lastFeedback: -1,
        lastFreq: -1,
        lastQ: -1,
        lastAnalyserMs: -1,
        lastMeterLevel: 0,
        waveformBins: [],
      };
      this.fxBuses.set(node.id, bus);
    } else if (bus.fxType !== fx.fxType) {
      bus.disposeEffect();
      try {
        bus.inputSum.disconnect();
        bus.inputSum.connect(bus.dryGain);
      } catch {
        // Ignore
      }
      const built = this.buildFxChain(this.ctx, fx, bus.inputSum, bus.wetGain);
      bus.fxType = fx.fxType;
      bus.effectNodes = built.effectNodes;
      bus.disposeEffect = built.disposeEffect;
      bus.convolver = built.convolver;
      bus.delay = built.delay;
      bus.feedback = built.feedback;
      bus.filter = built.filter;
      bus.shaper = built.shaper;
      bus.lastParam1 = fx.param1;
      bus.lastParam2 = fx.param2;
      bus.lastDelay = -1;
      bus.lastFeedback = -1;
      bus.lastFreq = -1;
      bus.lastQ = -1;
    }

    const now = this.ctx.currentTime;
    const mix = Math.max(0, Math.min(1, fx.mix));
    const nextDry = 1 - mix * 0.72;
    const nextOut = node.enabled === false || node.muteSound ? 0 : Math.max(0, Math.min(1, node.volume));
    if (Math.abs(nextDry - bus.lastDry) > PARAM_EPSILON) {
      bus.dryGain.gain.setTargetAtTime(nextDry, now, 0.02);
      bus.lastDry = nextDry;
    }
    if (Math.abs(mix - bus.lastWet) > PARAM_EPSILON) {
      bus.wetGain.gain.setTargetAtTime(mix, now, 0.02);
      bus.lastWet = mix;
    }
    if (Math.abs(nextOut - bus.lastOut) > PARAM_EPSILON) {
      bus.outputGain.gain.setTargetAtTime(nextOut, now, 0.02);
      bus.lastOut = nextOut;
    }

    if (bus.delay) {
      const nextDelay = 0.06 + fx.param1 * 0.94;
      if (Math.abs(nextDelay - bus.lastDelay) > PARAM_EPSILON) {
        bus.delay.delayTime.setTargetAtTime(nextDelay, now, 0.04);
        bus.lastDelay = nextDelay;
      }
      if (bus.feedback) {
        const nextFb = Math.min(0.86, fx.param2 * 0.85);
        if (Math.abs(nextFb - bus.lastFeedback) > PARAM_EPSILON) {
          bus.feedback.gain.setTargetAtTime(nextFb, now, 0.03);
          bus.lastFeedback = nextFb;
        }
      }
    }
    if (bus.filter) {
      const nextFreq = 140 * Math.pow(100, fx.param1);
      const nextQ = 0.7 + fx.param2 * 14;
      if (Math.abs(nextFreq - bus.lastFreq) > 0.5) {
        bus.filter.frequency.setTargetAtTime(nextFreq, now, 0.03);
        bus.lastFreq = nextFreq;
      }
      if (Math.abs(nextQ - bus.lastQ) > PARAM_EPSILON) {
        bus.filter.Q.setTargetAtTime(nextQ, now, 0.03);
        bus.lastQ = nextQ;
      }
    }
    if (bus.shaper && Math.abs(bus.lastParam1 - fx.param1) > 0.02) {
      bus.shaper.curve = makeDistortionCurve(fx.param1);
      bus.lastParam1 = fx.param1;
    }
    if (bus.convolver && (Math.abs(bus.lastParam1 - fx.param1) > 0.05 || Math.abs(bus.lastParam2 - fx.param2) > 0.05)) {
      bus.convolver.buffer = createReverbImpulse(this.ctx, 0.6 + fx.param1 * 4.2, fx.param2);
      bus.lastParam1 = fx.param1;
      bus.lastParam2 = fx.param2;
    }

    return bus;
  }

  /**
   * Synchronizes the live Web Audio graph with the current spatial proximity beams.
   * Multiple audio loops beaming into a single FX node literally sum into that FX's inputSum node.
   */
  private getOrCreateSignalToTriggerBus(node: LoopNode): SignalToTriggerAudioBus | null {
    if (!this.ctx) return null;
    const cfg = normalizeSignalToTriggerData(node.signalToTrigger);
    const spec = getEqBandFilterSpec(cfg);
    let bus = this.s2tBuses.get(node.id);
    if (!bus) {
      const inputSum = this.ctx.createGain();
      inputSum.gain.value = 1;
      const passThroughGain = this.ctx.createGain();
      passThroughGain.gain.value = node.enabled === false ? 0 : 1;
      const eqFilter = this.ctx.createBiquadFilter();
      eqFilter.type = spec.type;
      eqFilter.frequency.value = spec.frequency;
      eqFilter.Q.value = spec.Q;
      const analyser = this.ctx.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.2;
      inputSum.connect(passThroughGain);
      inputSum.connect(eqFilter);
      eqFilter.connect(analyser);
      bus = { inputSum, passThroughGain, eqFilter, analyser, lastBand: cfg.eqBand, lastFreq: spec.frequency, lastQ: spec.Q };
      this.s2tBuses.set(node.id, bus);
    } else {
      const wantPass = node.enabled === false ? 0 : 1;
      if (Math.abs(bus.passThroughGain.gain.value - wantPass) > PARAM_EPSILON) {
        bus.passThroughGain.gain.setTargetAtTime(wantPass, this.ctx.currentTime, 0.015);
      }
      if (
      bus.lastBand !== cfg.eqBand ||
      Math.abs(bus.lastFreq - spec.frequency) > 0.5 ||
      Math.abs(bus.lastQ - spec.Q) > 0.01
    ) {
      const now = this.ctx.currentTime;
      bus.eqFilter.type = spec.type;
      bus.eqFilter.frequency.setTargetAtTime(spec.frequency, now, 0.015);
      bus.eqFilter.Q.setTargetAtTime(spec.Q, now, 0.015);
      bus.lastBand = cfg.eqBand;
      bus.lastFreq = spec.frequency;
      bus.lastQ = spec.Q;
      }
    }
    return bus;
  }

  public getSignalToTriggerDb(nodeId: string): number | null {
    const bus = this.s2tBuses.get(nodeId);
    if (!bus) return null;
    bus.analyser.getFloatTimeDomainData(this.s2tTimeDomainScratch);
    let sumSq = 0;
    const arr = this.s2tTimeDomainScratch;
    for (let i = 0; i < arr.length; i++) {
      const s = arr[i];
      sumSq += s * s;
    }
    const rms = Math.sqrt(sumSq / arr.length);
    if (rms <= 1e-6) return -100;
    return Math.max(-100, 20 * Math.log10(rms));
  }

  public syncProximityGraph(loops: LoopNode[], beams: ProximityBeam[], crossfader = 0.5) {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const nodeMap = this.scratchNodeMap;
    nodeMap.clear();
    let nextHasMaster = false;
    for (let i = 0; i < loops.length; i++) {
      const l = loops[i];
      nodeMap.set(l.id, l);
      if (l.kind === 'masterOut') nextHasMaster = true;
    }
    const masterModeChanged = nextHasMaster !== this.hasMasterOutNodes;
    this.hasMasterOutNodes = nextHasMaster;

    // Update source bus gains for mute/solo/crossfader responsiveness (delta-gated)
    for (let i = 0; i < loops.length; i++) {
      const loop = loops[i];
      if (loop.kind === 'masterOut' || loop.kind === 'fx' || loop.kind === 'signalToTrigger' || loop.kind === 'button') continue;
      const bus = this.sourceBuses.get(loop.id);
      if (bus) {
        const eff = isNodeEffectivelyMuted(loop, loops)
          ? 0
          : getEffectiveNodeGain(loop, loops, crossfader) / Math.max(0.05, loop.volume || 1);
        const clamped = eff > 1 ? 1 : eff < 0 ? 0 : eff;
        const prev = this.sourceBusGains.get(loop.id);
        if (prev === undefined || Math.abs(clamped - prev) > PARAM_EPSILON) {
          bus.gain.setTargetAtTime(clamped, now, 0.02);
          this.sourceBusGains.set(loop.id, clamped);
        }
      }
    }

    if (masterModeChanged) {
      for (const bus of this.sourceBuses.values()) {
        try {
          if (this.hasMasterOutNodes) bus.disconnect(this.masterGain);
          else bus.connect(this.masterGain);
        } catch {
          // Ignore unconnected edge
        }
      }
    }

    // Ensure / update Master Out and FX buses
    const validMasterIds = this.scratchValidMasterIds;
    const validFxIds = this.scratchValidFxIds;
    const validS2tIds = this.scratchValidS2tIds;
    validMasterIds.clear();
    validFxIds.clear();
    validS2tIds.clear();
    for (let i = 0; i < loops.length; i++) {
      const loop = loops[i];
      if (loop.kind === 'masterOut') {
        validMasterIds.add(loop.id);
        this.getOrCreateMasterBus(loop);
      } else if (loop.kind === 'fx' && loop.fx?.signalType === 'audio') {
        validFxIds.add(loop.id);
        this.getOrCreateFxBus(loop);
      } else if (loop.kind === 'signalToTrigger') {
        validS2tIds.add(loop.id);
        this.getOrCreateSignalToTriggerBus(loop);
      }
    }

    // Prune removed buses
    for (const [id, bus] of this.masterBuses.entries()) {
      if (!validMasterIds.has(id)) {
        try {
          bus.inputSum.disconnect();
          bus.outputGain.disconnect();
          bus.compressor.disconnect();
          bus.analyser.disconnect();
        } catch {
          // Ignore
        }
        this.masterBuses.delete(id);
      }
    }
    for (const [id, bus] of this.fxBuses.entries()) {
      if (!validFxIds.has(id)) {
        bus.disposeEffect();
        try {
          bus.inputSum.disconnect();
          bus.dryGain.disconnect();
          bus.wetGain.disconnect();
          bus.outputGain.disconnect();
          bus.analyser.disconnect();
        } catch {
          // Ignore
        }
        this.fxBuses.delete(id);
      }
    }
    for (const [id, bus] of this.s2tBuses.entries()) {
      if (!validS2tIds.has(id)) {
        try {
          bus.inputSum.disconnect();
          bus.passThroughGain.disconnect();
          bus.eqFilter.disconnect();
          bus.analyser.disconnect();
        } catch {
          // Ignore
        }
        this.s2tBuses.delete(id);
      }
    }

    // Reconcile audio beam GainNodes
    const activeBeamIds = this.scratchActiveBeamIds;
    activeBeamIds.clear();
    if (this.hasMasterOutNodes) {
      for (let i = 0; i < beams.length; i++) {
        const beam = beams[i];
        if (beam.dataType !== 'audio') continue;
        const src = nodeMap.get(beam.fromId);
        const dst = nodeMap.get(beam.toId);
        if (!src || !dst) continue;

        if (!canConnectSignalNodes(src, dst).allowed) continue;

        const srcNode: AudioNode | null =
          src.kind === 'fx'
            ? this.fxBuses.get(src.id)?.outputGain ?? null
            : src.kind === 'signalToTrigger'
              ? this.s2tBuses.get(src.id)?.passThroughGain ?? null
              : this.getOrCreateSourceBus(src.id);
        const dstNode: AudioNode | null =
          dst.kind === 'masterOut'
            ? this.masterBuses.get(dst.id)?.inputSum ?? null
            : dst.kind === 'fx'
              ? this.fxBuses.get(dst.id)?.inputSum ?? null
              : dst.kind === 'signalToTrigger'
                ? this.s2tBuses.get(dst.id)?.inputSum ?? null
                : null;

        if (!srcNode || !dstNode) continue;

        const matrix = computeChannelMatrixGains(beam.stereoRouting, beam.proximity);
        activeBeamIds.add(beam.id);
        let edge = this.beamGains.get(beam.id);
        if (!edge) {
          const splitter = this.ctx.createChannelSplitter(2);
          const g11 = this.ctx.createGain();
          const g12 = this.ctx.createGain();
          const g21 = this.ctx.createGain();
          const g22 = this.ctx.createGain();
          const merger = this.ctx.createChannelMerger(2);
          g11.gain.value = matrix[0];
          g12.gain.value = matrix[1];
          g21.gain.value = matrix[2];
          g22.gain.value = matrix[3];
          srcNode.connect(splitter);
          splitter.connect(g11, 0);
          splitter.connect(g12, 0);
          splitter.connect(g21, 1);
          splitter.connect(g22, 1);
          g11.connect(merger, 0, 0);
          g12.connect(merger, 0, 1);
          g21.connect(merger, 0, 0);
          g22.connect(merger, 0, 1);
          merger.connect(dstNode);
          edge = { splitter, g11, g12, g21, g22, merger, fromId: beam.fromId, toId: beam.toId, lastMatrix: [matrix[0], matrix[1], matrix[2], matrix[3]] };
          this.beamGains.set(beam.id, edge);
        } else {
          if (Math.abs(edge.lastMatrix[0] - matrix[0]) > PARAM_EPSILON) { edge.g11.gain.setTargetAtTime(matrix[0], now, 0.025); edge.lastMatrix[0] = matrix[0]; }
          if (Math.abs(edge.lastMatrix[1] - matrix[1]) > PARAM_EPSILON) { edge.g12.gain.setTargetAtTime(matrix[1], now, 0.025); edge.lastMatrix[1] = matrix[1]; }
          if (Math.abs(edge.lastMatrix[2] - matrix[2]) > PARAM_EPSILON) { edge.g21.gain.setTargetAtTime(matrix[2], now, 0.025); edge.lastMatrix[2] = matrix[2]; }
          if (Math.abs(edge.lastMatrix[3] - matrix[3]) > PARAM_EPSILON) { edge.g22.gain.setTargetAtTime(matrix[3], now, 0.025); edge.lastMatrix[3] = matrix[3]; }
        }
      }
    }

    for (const [id, edge] of this.beamGains.entries()) {
      if (!activeBeamIds.has(id)) {
        try {
          edge.splitter.disconnect();
          edge.g11.disconnect();
          edge.g12.disconnect();
          edge.g21.disconnect();
          edge.g22.disconnect();
          edge.merger.disconnect();
        } catch {
          // Ignore
        }
        this.beamGains.delete(id);
      }
    }
  }

  private externalSourceAttachments = new Map<string, AudioNode>();

  public attachExternalSource(nodeId: string, audioNode: AudioNode) {
    const bus = this.getOrCreateSourceBus(nodeId);
    if (!bus) return;
    const prev = this.externalSourceAttachments.get(nodeId);
    if (prev === audioNode) return;
    if (prev) {
      try {
        prev.disconnect(bus);
      } catch {
        // Ignore already disconnected
      }
    }
    try {
      audioNode.connect(bus);
      this.externalSourceAttachments.set(nodeId, audioNode);
    } catch {
      // Ignore cross-context connection issues
    }
  }

  public detachExternalSource(nodeId: string) {
    const prev = this.externalSourceAttachments.get(nodeId);
    const bus = this.sourceBuses.get(nodeId);
    if (prev && bus) {
      try {
        prev.disconnect(bus);
      } catch {
        // Ignore already disconnected
      }
    }
    this.externalSourceAttachments.delete(nodeId);
  }

  private refreshAnalyserIfStale(
    target: { analyser: AnalyserNode; analyserData: Float32Array<ArrayBuffer>; lastAnalyserMs: number; lastMeterLevel: number },
    rmsScale: number,
  ): void {
    const t = nowMs();
    if (target.lastAnalyserMs >= 0 && t - target.lastAnalyserMs < ANALYSER_FRAME_MS) {
      return;
    }
    target.analyser.getFloatTimeDomainData(target.analyserData);
    const data = target.analyserData;
    let sum = 0;
    for (let i = 0; i < data.length; i++) {
      const s = data[i];
      sum += s * s;
    }
    const rms = Math.sqrt(sum / data.length) * rmsScale;
    target.lastMeterLevel = rms > 1 ? 1 : rms;
    target.lastAnalyserMs = t;
  }

  public getNodeMeterLevel(nodeId: string): number {
    const master = this.masterBuses.get(nodeId);
    if (master) {
      this.refreshAnalyserIfStale(master, 3.4);
      return master.lastMeterLevel;
    }
    const fx = this.fxBuses.get(nodeId);
    if (fx) {
      this.refreshAnalyserIfStale(fx, 3.6);
      return fx.lastMeterLevel;
    }
    return 0;
  }

  /** Returns low-res bipolar waveform samples [-1, 1] from a Master Out or FX node's real AnalyserNode. */
  public getNodeWaveformBins(nodeId: string, binCount = 16): number[] {
    const master = this.masterBuses.get(nodeId);
    const fx = master ? undefined : this.fxBuses.get(nodeId);
    const target = master ?? fx;
    if (!target) return [];
    this.refreshAnalyserIfStale(target, master ? 3.4 : 3.6);
    const data = target.analyserData;
    const count = Math.max(4, Math.min(32, binCount));
    const step = Math.max(1, (data.length / count) | 0);
    const bins = target.waveformBins;
    if (bins.length !== count) bins.length = count;
    for (let b = 0; b < count; b++) {
      let peak = 0;
      let absPeak = 0;
      const start = b * step;
      const end = start + step < data.length ? start + step : data.length;
      for (let i = start; i < end; i++) {
        const s = data[i];
        const a = s < 0 ? -s : s;
        if (a > absPeak) {
          absPeak = a;
          peak = s;
        }
      }
      const scaled = peak * 2.2;
      bins[b] = scaled > 1 ? 1 : scaled < -1 ? -1 : scaled;
    }
    return bins;
  }

  private getOutputDestination(sourceId?: string): AudioNode | null {
    if (sourceId && this.hasMasterOutNodes) {
      return this.getOrCreateSourceBus(sourceId);
    }
    return this.masterGain;
  }

  /** Soft neutral click/pulse when a generic loop node has an active unmuted step. */
  public triggerLoopPulse(loop: LoopNode, accent = 1) {
    const ctx = this.ensureContext();
    const dest = this.getOutputDestination(loop.id);
    if (!ctx || !dest) return;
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
    gain.connect(dest);
    osc.onended = () => {
      try {
        osc.disconnect();
        gain.disconnect();
      } catch {
        // Ignore
      }
    };
    osc.start(now);
    osc.stop(now + 0.095);
  }

  /** Crisp metronome click with optional downbeat accent. */
  public playMetronomeClick(accent: boolean, volume = 0.5) {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    const level = Math.max(0.001, Math.min(1, volume)) * (accent ? 0.34 : 0.18);

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(accent ? 1320 : 880, now);
    osc.frequency.exponentialRampToValueAtTime(accent ? 980 : 620, now + 0.03);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(level, now + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.05);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.onended = () => {
      try {
        osc.disconnect();
        gain.disconnect();
      } catch {
        // Ignore
      }
    };
    osc.start(now);
    osc.stop(now + 0.06);
  }

  /**
   * Renders the master mix of active loops to a downloadable stereo 16-bit WAV Blob
   * using OfflineAudioContext for a chosen number of bars.
   */
  public async renderMasterBounceWav(
    loops: LoopNode[],
    folderName: string,
    bpm: number,
    bars: number,
    timeSignature: TimeSignature = '4/4',
    masterVolume = 0.72,
    crossfader = 0.5,
  ): Promise<Blob> {
    const safeBars = Math.max(1, Math.min(32, Math.round(bars || 4)));
    const safeBpm = Math.max(20, Math.min(240, bpm || 112));
    const beatsPerBar = getBeatsPerBar(timeSignature);
    const totalDurationSec = Math.max(0.5, ((safeBars * beatsPerBar) / safeBpm) * 60);
    const sampleRate = 44100;
    const totalFrames = Math.ceil(totalDurationSec * sampleRate);

    const offline = new OfflineAudioContext(2, totalFrames, sampleRate);
    const masterGain = offline.createGain();
    masterGain.gain.value = Math.max(0, Math.min(1, masterVolume));
    const comp = offline.createDynamicsCompressor();
    comp.threshold.value = -10;
    comp.ratio.value = 5;
    masterGain.connect(comp);
    comp.connect(offline.destination);

    // Preload any referenced audio assets in parallel before scheduling
    const loadedBuffers = new Map<string, AudioBuffer>();
    const preloadTasks: Array<Promise<void>> = [];
    for (const loop of loops) {
      if (loop.kind === 'audio' && loop.audio?.assetPath && !isNodeEffectivelyMuted(loop, loops)) {
        const assetPath = loop.audio.assetPath;
        preloadTasks.push(
          this.loadAudioAsset(folderName, assetPath).then((buf) => {
            if (buf) loadedBuffers.set(loop.id, buf);
          }),
        );
      }
    }
    if (preloadTasks.length > 0) {
      await Promise.all(preloadTasks);
    }

    for (const loop of loops) {
      if (loop.kind === 'masterOut' || loop.kind === 'fx' || loop.kind === 'audioInput' || loop.kind === 'midiInput') {
        continue;
      }
      const effGain = getEffectiveNodeGain(loop, loops, crossfader);
      if (effGain <= 0.001) continue;

      const loopDurSec = Math.max(0.05, getEffectiveDurationSeconds(loop, safeBpm));
      const repeats = Math.ceil(totalDurationSec / loopDurSec);

      if (loop.kind === 'audio' && loop.audio) {
        const rawBuf = loadedBuffers.get(loop.id);
        if (!rawBuf) continue;
        const tStart = Math.max(0, Math.min(0.99, loop.audio.trimStart));
        const tEnd = Math.max(tStart + 0.01, Math.min(1, loop.audio.trimEnd));
        const stretch = Math.max(0.25, Math.min(8, loop.audio.stretchRatio || 1));
        const pitchMul = Math.pow(2, (loop.audio.pitchSemitones || 0) / 12);
        const rate = Math.max(0.125, Math.min(8, pitchMul / stretch));
        const regionStart = loop.audio.reverse ? (1 - tEnd) * rawBuf.duration : tStart * rawBuf.duration;
        const regionDur = Math.max(0.02, (tEnd - tStart) * rawBuf.duration);

        let playBuf = rawBuf;
        if (loop.audio.reverse) {
          playBuf = offline.createBuffer(rawBuf.numberOfChannels, rawBuf.length, rawBuf.sampleRate);
          for (let ch = 0; ch < rawBuf.numberOfChannels; ch++) {
            playBuf.getChannelData(ch).set(reverseSamples(rawBuf.getChannelData(ch)));
          }
        }

        for (let r = 0; r < repeats; r++) {
          const when = r * loopDurSec;
          if (when >= totalDurationSec) break;
          const src = offline.createBufferSource();
          src.buffer = playBuf;
          src.playbackRate.value = rate;
          const g = offline.createGain();
          g.gain.value = effGain;
          src.connect(g);
          g.connect(masterGain);
          src.start(when, regionStart, Math.min(regionDur, (totalDurationSec - when) * rate));
        }
      } else if (loop.kind === 'midi' && loop.midi) {
        const lenBeats = Math.max(0.25, loop.midi.lengthBeats);
        const secPerBeat = (loopDurSec / lenBeats) * Math.max(0.25, loop.midi.stretchRatio || 1);
        for (let r = 0; r < repeats; r++) {
          const baseTime = r * loopDurSec;
          for (const note of loop.midi.notes) {
            const normStart = ((note.startBeat / lenBeats) % 1 + 1) % 1;
            const t = baseTime + normStart * loopDurSec;
            if (t >= totalDurationSec) continue;
            const dur = Math.max(0.05, Math.min(totalDurationSec - t, note.durationBeats * secPerBeat));
            const pitch = Math.max(0, Math.min(127, note.pitch + loop.midi.transpose));
            const osc = offline.createOscillator();
            const g = offline.createGain();
            osc.type = loop.midi.wave || 'triangle';
            osc.frequency.value = midiPitchToFrequency(pitch);
            const lvl = Math.max(0.001, note.velocity * effGain * 0.34);
            g.gain.setValueAtTime(0.0001, t);
            g.gain.linearRampToValueAtTime(lvl, t + 0.008);
            g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
            osc.connect(g);
            g.connect(masterGain);
            osc.start(t);
            osc.stop(t + dur + 0.02);
          }
        }
      } else if (loop.kind === 'trigger') {
        for (let r = 0; r < repeats; r++) {
          const baseTime = r * loopDurSec;
          for (let p = 0; p < loop.numPoints; p++) {
            if (!loop.activePoints[p]) continue;
            const t = baseTime + (p / Math.max(1, loop.numPoints)) * loopDurSec;
            if (t >= totalDurationSec) continue;
            const osc = offline.createOscillator();
            const g = offline.createGain();
            osc.type = 'sine';
            osc.frequency.setValueAtTime(520, t);
            osc.frequency.exponentialRampToValueAtTime(280, t + 0.045);
            g.gain.setValueAtTime(0.0001, t);
            g.gain.linearRampToValueAtTime(effGain * 0.22, t + 0.004);
            g.gain.exponentialRampToValueAtTime(0.0001, t + 0.085);
            osc.connect(g);
            g.connect(masterGain);
            osc.start(t);
            osc.stop(t + 0.095);
          }
        }
      }
    }

    const rendered = await offline.startRendering();
    const channels: Float32Array[] = [];
    for (let ch = 0; ch < rendered.numberOfChannels; ch++) {
      channels.push(new Float32Array(rendered.getChannelData(ch)));
    }
    const wavBytes = encodeWavPcm16(channels, rendered.sampleRate);
    return new Blob([wavBytes.slice().buffer as ArrayBuffer], { type: 'audio/wav' });
  }

  /** Polyphonic neutral MIDI note synth playback. */
  public triggerMidiNote(
    pitch: number,
    durationSec: number,
    velocity: number,
    wave: MidiWaveType,
    volume: number,
    sourceId?: string,
  ) {
    const ctx = this.ensureContext();
    const dest = this.getOutputDestination(sourceId);
    if (!ctx || !dest) return;

    const now = ctx.currentTime;
    const freq = midiPitchToFrequency(Math.max(0, Math.min(127, pitch)));
    const dur = Math.max(0.05, Math.min(8, durationSec));
    const level = Math.max(0.01, Math.min(1, velocity * volume * 0.34));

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
    gain.connect(dest);

    this.activeMidiOscs.add(osc);
    osc.onended = () => {
      this.activeMidiOscs.delete(osc);
      try {
        osc.disconnect();
        filter.disconnect();
        gain.disconnect();
      } catch {
        // Ignore
      }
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

  public startAudioLoop(
    loopId: string,
    folderName: string,
    audio: AudioLoopData,
    volume: number,
    offsetPhase = 0,
  ) {
    if (!audio.assetPath) return;
    const ctx = this.ensureContext();
    const dest = this.getOutputDestination(loopId);
    if (!ctx || !dest) return;

    const key = this.getAssetKey(folderName, audio.assetPath);
    const rawBuffer = this.bufferCache.get(key);
    if (!rawBuffer) {
      void this.loadAudioAsset(folderName, audio.assetPath);
      return;
    }

    this.stopAudioLoop(loopId);

    const playBuffer = audio.reverse ? this.getReversedBuffer(key, rawBuffer) : rawBuffer;
    const totalDur = playBuffer.duration;
    const tStart = Math.max(0, Math.min(0.99, audio.trimStart));
    const tEnd = Math.max(tStart + 0.01, Math.min(1, audio.trimEnd));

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
    gain.connect(dest);

    this.activeSources.set(loopId, { source, gain });
    source.onended = () => {
      if (this.activeSources.get(loopId)?.source === source) {
        this.activeSources.delete(loopId);
      }
      try {
        source.disconnect();
        gain.disconnect();
      } catch {
        // Ignore
      }
    };

    try {
      source.start(now, startSec, remainingBufSec);
    } catch {
      this.activeSources.delete(loopId);
    }
  }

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
