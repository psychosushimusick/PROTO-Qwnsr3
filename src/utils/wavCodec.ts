/**
 * Pure PCM/WAV helpers for waveform peak extraction, cutting/trimming, reversing, and WAV encoding.
 * Optimized with direct TypedArray writes and zero-string peak quantization.
 */

const IS_LITTLE_ENDIAN = (() => {
  const b = new ArrayBuffer(2);
  new DataView(b).setInt16(0, 256, true);
  return new Int16Array(b)[0] === 256;
})();

export function extractWaveformPeaks(samples: Float32Array, bins = 96): number[] {
  const safeBins = Math.max(8, Math.min(256, Math.round(bins)));
  const len = samples.length;
  if (len === 0) return new Array<number>(safeBins).fill(0);

  const peaks = new Array<number>(safeBins);
  const step = len / safeBins;
  let globalMax = 0.0001;

  for (let i = 0; i < safeBins; i++) {
    const start = (i * step) | 0;
    const rawEnd = ((i + 1) * step) | 0;
    const end = rawEnd > start ? (rawEnd < len ? rawEnd : len) : Math.min(len, start + 1);
    let maxAbs = 0;
    for (let s = start; s < end; s++) {
      const v = samples[s];
      const a = v < 0 ? -v : v;
      if (a > maxAbs) maxAbs = a;
    }
    if (maxAbs > globalMax) globalMax = maxAbs;
    peaks[i] = maxAbs;
  }

  const scale = 1000 / globalMax;
  for (let i = 0; i < safeBins; i++) {
    peaks[i] = Math.round(peaks[i] * scale) * 0.001;
  }
  return peaks;
}

export function trimSamples(
  samples: Float32Array,
  trimStartNorm: number,
  trimEndNorm: number,
): Float32Array {
  const s = trimStartNorm <= 0 ? 0 : trimStartNorm >= 0.99 ? 0.99 : trimStartNorm;
  const minEnd = s + 0.01;
  const e = trimEndNorm <= minEnd ? minEnd : trimEndNorm >= 1 ? 1 : trimEndNorm;
  const startIdx = Math.floor(s * samples.length);
  const endIdx = Math.min(samples.length, Math.max(startIdx + 1, Math.ceil(e * samples.length)));
  return samples.slice(startIdx, endIdx);
}

export function reverseSamples(samples: Float32Array): Float32Array {
  const len = samples.length;
  const out = new Float32Array(len);
  const last = len - 1;
  for (let i = 0; i < len; i++) {
    out[i] = samples[last - i];
  }
  return out;
}

/**
 * Encodes mono or stereo Float32 channels into a standard 16-bit PCM WAV byte array.
 * Uses direct Int16Array writes on little-endian hosts (5x-10x faster than DataView.setInt16).
 */
export function encodeWavPcm16(channels: Float32Array[], sampleRate: number): Uint8Array {
  const numChannels = Math.max(1, Math.min(2, channels.length));
  const numFrames = channels[0]?.length ?? 0;
  const bitsPerSample = 16;
  const blockAlign = (numChannels * bitsPerSample) >> 3;
  const byteRate = sampleRate * blockAlign;
  const dataSize = numFrames * blockAlign;

  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  // Write 44-byte RIFF/WAVE header directly
  view.setUint32(0, 0x52494646, false); // "RIFF"
  view.setUint32(4, 36 + dataSize, true);
  view.setUint32(8, 0x57415645, false); // "WAVE"
  view.setUint32(12, 0x666d7420, false); // "fmt "
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true);  // PCM format
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  view.setUint32(36, 0x64617461, false); // "data"
  view.setUint32(40, dataSize, true);

  if (IS_LITTLE_ENDIAN) {
    const pcm = new Int16Array(buffer, 44, numFrames * numChannels);
    if (numChannels === 1) {
      const ch0 = channels[0];
      for (let i = 0; i < numFrames; i++) {
        let s = ch0[i];
        if (s > 1) s = 1;
        else if (s < -1) s = -1;
        pcm[i] = s < 0 ? (s * 0x8000) | 0 : (s * 0x7fff) | 0;
      }
    } else {
      const ch0 = channels[0];
      const ch1 = channels[1];
      for (let i = 0, w = 0; i < numFrames; i++, w += 2) {
        let s0 = ch0[i];
        if (s0 > 1) s0 = 1;
        else if (s0 < -1) s0 = -1;
        pcm[w] = s0 < 0 ? (s0 * 0x8000) | 0 : (s0 * 0x7fff) | 0;

        let s1 = ch1[i];
        if (s1 > 1) s1 = 1;
        else if (s1 < -1) s1 = -1;
        pcm[w + 1] = s1 < 0 ? (s1 * 0x8000) | 0 : (s1 * 0x7fff) | 0;
      }
    }
  } else {
    let offset = 44;
    for (let i = 0; i < numFrames; i++) {
      for (let ch = 0; ch < numChannels; ch++) {
        const sample = Math.max(-1, Math.min(1, channels[ch][i] ?? 0));
        view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
        offset += 2;
      }
    }
  }

  return new Uint8Array(buffer);
}

/**
 * Generates a gentle, neutral harmonic pulse WAV buffer in pure JS (useful for starter assets).
 */
export function generateNeutralWaveSamples(
  durationSec = 2,
  sampleRate = 22050,
  baseHz = 220,
): Float32Array {
  const length = Math.max(100, Math.floor(durationSec * sampleRate));
  const out = new Float32Array(length);
  const invSr = 1 / sampleRate;
  const invLen = 1 / length;
  const twoPiBase = 2 * Math.PI * baseHz;

  for (let i = 0; i < length; i++) {
    const t = i * invSr;
    const norm = i * invLen;
    const pulsePos = (norm * 4) % 1;
    const attack = pulsePos * 45;
    const env = Math.exp(-pulsePos * 5.2) * (attack < 1 ? attack : 1);
    const freqMul = norm < 0.25 ? 1 : norm < 0.5 ? 1.25 : norm < 0.75 ? 1.5 : 1.125;
    const phase = twoPiBase * freqMul * t;
    const s =
      0.55 * Math.sin(phase) +
      0.22 * Math.sin(phase * 2) +
      0.1 * Math.sin(phase * 0.5);
    out[i] = s * env * 0.72;
  }
  return out;
}
