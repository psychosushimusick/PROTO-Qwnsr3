import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RetrospectiveAudioBuffer,
  RetrospectiveCurveBuffer,
  RetrospectiveMidiBuffer,
  computePeaksFromSamples,
} from './retrospectiveBuffer';

test('RetrospectiveAudioBuffer retains exact trailing loop duration from longer stream', () => {
  const sampleRate = 8000;
  // 4-bar buffer at 120 BPM = 8s -> 64,000 samples (use compact 1s = 8000 for fast test, same 16:1 ratio like 64->4 bars)
  const buf = new RetrospectiveAudioBuffer(sampleRate, 1.0);
  assert.equal(buf.capacitySamples, 8000);

  // Stream 16 seconds (16x the buffer duration, analogous to 64 bars into a 4-bar loop)
  const totalSamples = sampleRate * 16;
  const chunkSize = 1024;
  for (let offset = 0; offset < totalSamples; offset += chunkSize) {
    const len = Math.min(chunkSize, totalSamples - offset);
    const chunk = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      chunk[i] = offset + i;
    }
    buf.write(chunk);
  }

  assert.equal(buf.totalSamplesWritten, totalSamples);
  assert.equal(buf.storedSamples, 8000);

  const latest = buf.extractLatest();
  assert.equal(latest.length, 8000);
  assert.equal(latest[0], totalSamples - 8000);
  assert.equal(latest[latest.length - 1], totalSamples - 1);

  // Partial fill returns only what was written
  buf.clear();
  assert.equal(buf.storedSamples, 0);
  assert.equal(buf.extractLatest().length, 0);

  const shortChunk = new Float32Array([0.1, 0.2, 0.3, 0.4]);
  buf.write(shortChunk);
  const partial = buf.extractLatest();
  assert.equal(partial.length, 4);
  assert.ok(Math.abs(partial[3] - 0.4) < 1e-6);
});

test('RetrospectiveMidiBuffer slices trailing 4 bars out of 64 bars and clips overlaps', () => {
  const buf = new RetrospectiveMidiBuffer();
  const totalBeats = 64 * 4; // 64 bars = 256 beats
  const windowBeats = 4 * 4; // 4 bars = 16 beats

  // Old note far outside the window
  buf.recordNote({ pitch: 48, startBeat: 0, durationBeats: 2, velocity: 0.8 }, 10);
  // Note crossing the window start boundary (240): starts at 238, lasts 4 -> clipped to [0, 2)
  buf.recordNote({ pitch: 60, startBeat: 0, durationBeats: 4, velocity: 0.7 }, 238);
  // Notes strictly inside [240, 256)
  buf.recordNote({ pitch: 64, startBeat: 0, durationBeats: 1, velocity: 0.9 }, 244);
  buf.recordNote({ pitch: 67, startBeat: 0, durationBeats: 2, velocity: 0.85 }, 255); // clipped to endBeat 256 -> dur 1

  const extracted = buf.extractWindow(totalBeats, windowBeats);
  assert.equal(extracted.length, 3);
  assert.equal(extracted[0].pitch, 60);
  assert.equal(extracted[0].startBeat, 0);
  assert.equal(extracted[0].durationBeats, 2);

  assert.equal(extracted[1].pitch, 64);
  assert.equal(extracted[1].startBeat, 4);
  assert.equal(extracted[1].durationBeats, 1);

  assert.equal(extracted[2].pitch, 67);
  assert.equal(extracted[2].startBeat, 15);
  assert.equal(extracted[2].durationBeats, 1);

  buf.clear();
  assert.equal(buf.size, 0);
  assert.equal(buf.extractWindow(totalBeats, windowBeats).length, 0);
});

test('RetrospectiveCurveBuffer normalizes trailing 4-bar curve window to [0, 1] with boundary interpolation', () => {
  const buf = new RetrospectiveCurveBuffer();
  const windowBeats = 16; // 4 bars
  const endBeat = 256; // 64 bars

  // Sample before windowStart (240): at beat 236 value 0.2, at beat 244 value 0.6 -> interpolated at 240 = 0.4
  buf.recordSample(236, 0.2);
  buf.recordSample(244, 0.6);
  buf.recordSample(248, 1.4); // should clamp to 1.0
  buf.recordSample(256, -0.3); // should clamp to 0.0

  const pts = buf.extractWindow(endBeat, windowBeats);
  assert.ok(pts.length >= 4);
  assert.ok(pts.every((p) => p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1));

  // Verify boundary interpolation at x = 0 -> y ≈ 0.4
  assert.equal(pts[0].x, 0);
  assert.ok(Math.abs(pts[0].y - 0.4) < 0.01, `expected boundary y≈0.4, got ${pts[0].y}`);

  // Verify peak at beat 248 (x = 0.5) clamped to 1.0
  const mid = pts.find((p) => Math.abs(p.x - 0.5) < 0.01);
  assert.ok(mid && mid.y === 1);

  // Verify end clamped to 0.0
  assert.equal(pts[pts.length - 1].x, 1);
  assert.equal(pts[pts.length - 1].y, 0);
});

test('computePeaksFromSamples returns normalized [0, 1] waveform peaks', () => {
  const samples = new Float32Array(200);
  for (let i = 0; i < samples.length; i++) {
    samples[i] = Math.sin((i / samples.length) * Math.PI * 4) * 0.5;
  }
  const peaks = computePeaksFromSamples(samples, 20);
  assert.equal(peaks.length, 20);
  assert.ok(peaks.every((v) => v >= 0 && v <= 1));
  assert.ok(Math.max(...peaks) > 0.95);
  assert.deepEqual(computePeaksFromSamples(new Float32Array(0), 20), []);
});
