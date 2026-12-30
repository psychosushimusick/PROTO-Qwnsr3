/**
 * Pure PCM/WAV helpers for waveform peak extraction, cutting/trimming, reversing, and WAV encoding.
 */

export function extractWaveformPeaks(samples: Float32Array, bins = 96): number[] {
  const safeBins = Math.max(8, Math.min(256, Math.round(bins)));
  if (samples.length === 0) return new Array(safeBins).fill(0);

  const peaks: number[] = [];
  const step = samples.length / safeBins;
  let globalMax = 0.0001;

  for (let i = 0; i < safeBins; i++) {
    const start = Math.floor(i * step);
    const end = Math.min(samples.length, Math.max(start + 1, Math.floor((i + 1) * step)));
    let maxAbs = 0;
    for (let s = start; s < end; s++) {
      const a = Math.abs(samples[s]);
      if (a > maxAbs) maxAbs = a;
    }
    if (maxAbs > globalMax) globalMax = maxAbs;
    peaks.push(maxAbs);
  }

  return peaks.map((p) => Number((p / globalMax).toFixed(3)));
}

export function trimSamples(
  samples: Float32Array,
  trimStartNorm: number,
  trimEndNorm: number,
): Float32Array {
  const s = Math.max(0, Math.min(0.99, trimStartNorm));
  const e = Math.max(s + 0.01, Math.min(1, trimEndNorm));
  const startIdx = Math.floor(s * samples.length);
  const endIdx = Math.min(samples.length, Math.max(startIdx + 1, Math.ceil(e * samples.length)));
  return samples.slice(startIdx, endIdx);
}

export function reverseSamples(samples: Float32Array): Float32Array {
  const out = new Float32Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    out[i] = samples[samples.length - 1 - i];
  }
  return out;
}

/**
 * Encodes mono or stereo Float32 channels into a standard 16-bit PCM WAV byte array.
 */
export function encodeWavPcm16(channels: Float32Array[], sampleRate: number): Uint8Array {
  const numChannels = Math.max(1, Math.min(2, channels.length));
  const numFrames = channels[0]?.length ?? 0;
  const bitsPerSample = 16;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const byteRate = sampleRate * blockAlign;
  const dataSize = numFrames * blockAlign;

  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) {
      view.setUint8(offset + i, text.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true);  // PCM format
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < numFrames; i++) {
    for (let ch = 0; ch < numChannels; ch++) {
      const sample = Math.max(-1, Math.min(1, channels[ch][i] ?? 0));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += 2;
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
  for (let i = 0; i < length; i++) {
    const t = i / sampleRate;
    const norm = i / length;
    // Soft four-pulse harmonic texture
    const pulsePos = (norm * 4) % 1;
    const env = Math.exp(-pulsePos * 5.2) * Math.min(1, pulsePos * 45);
    const freqMul = norm < 0.25 ? 1 : norm < 0.5 ? 1.25 : norm < 0.75 ? 1.5 : 1.125;
    const s =
      0.55 * Math.sin(2 * Math.PI * baseHz * freqMul * t) +
      0.22 * Math.sin(2 * Math.PI * baseHz * freqMul * 2 * t) +
      0.1 * Math.sin(2 * Math.PI * baseHz * freqMul * 0.5 * t);
    out[i] = s * env * 0.72;
  }
  return out;
}
