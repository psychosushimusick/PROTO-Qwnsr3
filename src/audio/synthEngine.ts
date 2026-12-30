import type { LoopNode } from '../types/loop';
import { noteToFrequency } from '../utils/loopMath';

class SynthEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private masterVolume = 0.72;

  public ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    try {
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return null;
        this.ctx = new AudioCtx();
        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.value = this.masterVolume;

        // Gentle limiter so stacked recursive loops stay warm and never clip
        const comp = this.ctx.createDynamicsCompressor();
        comp.threshold.value = -10;
        comp.knee.value = 18;
        comp.ratio.value = 6;
        comp.attack.value = 0.004;
        comp.release.value = 0.14;

        this.masterGain.connect(comp);
        comp.connect(this.ctx.destination);
        this.noiseBuffer = this.createNoiseBuffer(this.ctx);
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

  private createNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * 0.5);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  public triggerLoop(loop: LoopNode, stepIndex = 0, accent = 1) {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    const baseFreq = noteToFrequency(loop.note);
    const level = Math.max(0.01, Math.min(1, loop.volume * accent));
    const decay = Math.max(0.05, Math.min(1.6, loop.decay));
    const cutoff = Math.max(120, Math.min(12000, loop.cutoff));

    // Gentle melodic variation across circumference steps for pitched voices
    const pentatonicRatios = [1, 1.125, 1.2, 1.5, 1.6, 2, 1.5, 1.2];
    const ratio = pentatonicRatios[stepIndex % pentatonicRatios.length];

    switch (loop.voice) {
      case 'kick': {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(Math.max(95, baseFreq * 2.2), now);
        osc.frequency.exponentialRampToValueAtTime(Math.max(36, baseFreq * 0.65), now + 0.09);
        gain.gain.setValueAtTime(level * 0.9, now);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + decay);
        osc.connect(gain);
        gain.connect(this.masterGain);
        osc.start(now);
        osc.stop(now + decay + 0.03);
        break;
      }

      case 'snare': {
        if (this.noiseBuffer) {
          const noise = ctx.createBufferSource();
          noise.buffer = this.noiseBuffer;
          const filter = ctx.createBiquadFilter();
          filter.type = 'bandpass';
          filter.frequency.setValueAtTime(cutoff * 0.6, now);
          filter.Q.value = 1.1;
          const nGain = ctx.createGain();
          nGain.gain.setValueAtTime(level * 0.55, now);
          nGain.gain.exponentialRampToValueAtTime(0.0001, now + decay);
          noise.connect(filter);
          filter.connect(nGain);
          nGain.connect(this.masterGain);
          noise.start(now);
          noise.stop(now + decay + 0.03);
        }

        const body = ctx.createOscillator();
        const bGain = ctx.createGain();
        body.type = 'triangle';
        body.frequency.setValueAtTime(Math.max(140, baseFreq * 1.2), now);
        body.frequency.exponentialRampToValueAtTime(85, now + 0.06);
        bGain.gain.setValueAtTime(level * 0.35, now);
        bGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.09);
        body.connect(bGain);
        bGain.connect(this.masterGain);
        body.start(now);
        body.stop(now + 0.11);
        break;
      }

      case 'hat': {
        if (!this.noiseBuffer) return;
        const noise = ctx.createBufferSource();
        noise.buffer = this.noiseBuffer;
        const hp = ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.setValueAtTime(Math.max(4000, cutoff * 0.78), now);
        const gain = ctx.createGain();
        gain.gain.setValueAtTime(level * 0.28, now);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + Math.max(0.03, decay));
        noise.connect(hp);
        hp.connect(gain);
        gain.connect(this.masterGain);
        noise.start(now);
        noise.stop(now + Math.max(0.04, decay) + 0.02);
        break;
      }

      case 'sub': {
        const osc = ctx.createOscillator();
        const filter = ctx.createBiquadFilter();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(baseFreq * (stepIndex === 0 ? 1 : ratio * 0.5), now);
        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(Math.min(1200, cutoff), now);
        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.linearRampToValueAtTime(level * 0.55, now + 0.012);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + decay);
        osc.connect(filter);
        filter.connect(gain);
        gain.connect(this.masterGain);
        osc.start(now);
        osc.stop(now + decay + 0.03);
        break;
      }

      case 'pluck': {
        const osc = ctx.createOscillator();
        const filter = ctx.createBiquadFilter();
        const gain = ctx.createGain();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(baseFreq * (stepIndex === 0 ? 1 : ratio), now);
        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(Math.min(9000, cutoff * 1.4), now);
        filter.frequency.exponentialRampToValueAtTime(Math.max(220, cutoff * 0.25), now + decay * 0.8);
        filter.Q.value = 3;
        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.linearRampToValueAtTime(level * 0.34, now + 0.006);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + decay);
        osc.connect(filter);
        filter.connect(gain);
        gain.connect(this.masterGain);
        osc.start(now);
        osc.stop(now + decay + 0.03);
        break;
      }

      case 'bell': {
        const carrier = ctx.createOscillator();
        const mod = ctx.createOscillator();
        const modGain = ctx.createGain();
        const gain = ctx.createGain();
        const freq = baseFreq * (stepIndex === 0 ? 1 : ratio);

        carrier.type = 'sine';
        carrier.frequency.setValueAtTime(freq, now);
        mod.type = 'sine';
        mod.frequency.setValueAtTime(freq * 2.01, now);
        modGain.gain.setValueAtTime(freq * 1.15, now);
        modGain.gain.exponentialRampToValueAtTime(1, now + decay * 0.5);

        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.linearRampToValueAtTime(level * 0.28, now + 0.004);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + decay);

        mod.connect(modGain);
        modGain.connect(carrier.frequency);
        carrier.connect(gain);
        gain.connect(this.masterGain);

        carrier.start(now);
        mod.start(now);
        carrier.stop(now + decay + 0.03);
        mod.stop(now + decay + 0.03);
        break;
      }

      case 'chord': {
        const intervals = [1, 1.189, 1.498, 1.782]; // minor 7th
        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(cutoff, now);
        filter.frequency.exponentialRampToValueAtTime(Math.max(300, cutoff * 0.35), now + decay);
        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.linearRampToValueAtTime(level * 0.16, now + 0.025);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + decay);
        filter.connect(gain);
        gain.connect(this.masterGain);

        intervals.forEach((mul) => {
          const osc = ctx.createOscillator();
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(baseFreq * mul, now);
          osc.connect(filter);
          osc.start(now);
          osc.stop(now + decay + 0.04);
        });
        break;
      }

      case 'lead': {
        const osc1 = ctx.createOscillator();
        const osc2 = ctx.createOscillator();
        const filter = ctx.createBiquadFilter();
        const gain = ctx.createGain();
        const freq = baseFreq * (stepIndex === 0 ? 1 : ratio);

        osc1.type = 'sawtooth';
        osc2.type = 'triangle';
        osc1.frequency.setValueAtTime(freq, now);
        osc2.frequency.setValueAtTime(freq * 1.006, now);

        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(cutoff, now);
        filter.Q.value = 2.2;

        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.linearRampToValueAtTime(level * 0.22, now + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + decay);

        osc1.connect(filter);
        osc2.connect(filter);
        filter.connect(gain);
        gain.connect(this.masterGain);

        osc1.start(now);
        osc2.start(now);
        osc1.stop(now + decay + 0.03);
        osc2.stop(now + decay + 0.03);
        break;
      }
    }
  }
}

export const synthEngine = new SynthEngine();
