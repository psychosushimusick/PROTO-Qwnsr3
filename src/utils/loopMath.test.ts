import test from 'node:test';
import assert from 'node:assert/strict';
import {
  beatsToSeconds,
  createStarterCanvases,
  formatTimeClock,
  getAudioPlayableDurationSec,
  getEffectiveDurationBeats,
  getEffectiveDurationSeconds,
  hmsToSeconds,
  secondsToBeats,
  secondsToHms,
} from './loopMath';
import { deserializeCanvasFromYaml, serializeCanvasToYaml } from './canvasYaml';
import { encodeMidiFile, midiPitchToName, parseMidiFile, quantizeMidiNotes } from './midiCodec';
import {
  encodeWavPcm16,
  extractWaveformPeaks,
  generateNeutralWaveSamples,
  reverseSamples,
  trimSamples,
} from './wavCodec';

test('musical and wall-clock time duration conversions are consistent', () => {
  assert.equal(beatsToSeconds(4, 120), 2);
  assert.equal(secondsToBeats(2, 120), 4);
  assert.equal(hmsToSeconds(1, 2, 3.5), 3723.5);
  assert.deepEqual(secondsToHms(3723.5), { hours: 1, minutes: 2, seconds: 3.5 });
  assert.equal(formatTimeClock(3723.5), '1:02:03.50');
  assert.equal(formatTimeClock(65), '01:05');

  const musicalLoop = { durationMode: 'musical' as const, durationBeats: 8, durationSeconds: 10 };
  assert.equal(getEffectiveDurationSeconds(musicalLoop, 120), 4);
  assert.equal(getEffectiveDurationBeats(musicalLoop, 120), 8);

  const timeLoop = { durationMode: 'time' as const, durationBeats: 8, durationSeconds: 10 };
  assert.equal(getEffectiveDurationSeconds(timeLoop, 120), 10);
  assert.equal(getEffectiveDurationBeats(timeLoop, 120), 20);
});

test('audio playable duration reflects trim selection and stretch ratio', () => {
  const sec = getAudioPlayableDurationSec({
    assetPath: 'assets/audio/test.wav',
    fileName: 'test.wav',
    originalDurationSec: 4,
    trimStart: 0.25,
    trimEnd: 0.75,
    reverse: false,
    stretchRatio: 2,
    pitchSemitones: 0,
    fadeInSec: 0,
    fadeOutSec: 0,
  });
  assert.equal(sec, 4);
});

test('nested canvas.yaml round-trips hierarchy, node kinds, and audio/MIDI data', () => {
  const [starter] = createStarterCanvases();
  const yamlText = serializeCanvasToYaml(starter);
  assert.ok(yamlText.includes('schema: qwnsr/1'));
  assert.ok(yamlText.includes('children:'));
  assert.ok(yamlText.includes('assets/audio/sample-1.wav'));
  assert.ok(yamlText.includes('assets/midi/pattern-1.mid'));

  const parsed = deserializeCanvasFromYaml(yamlText, starter.folderName);
  assert.equal(parsed.name, starter.name);
  assert.equal(parsed.loops.length, starter.loops.length);

  const audio = parsed.loops.find((l) => l.kind === 'audio');
  const midi = parsed.loops.find((l) => l.kind === 'midi');
  assert.ok(audio && audio.parentId === 'loop-1');
  assert.ok(midi && midi.parentId === 'loop-1');
  assert.equal(audio?.audio?.assetPath, 'assets/audio/sample-1.wav');
  assert.equal(midi?.midi?.notes.length, 4);
});

test('MIDI codec encodes and parses SMF files accurately', () => {
  assert.equal(midiPitchToName(60), 'C4');
  assert.equal(midiPitchToName(69), 'A4');

  const notes = [
    { id: '1', pitch: 60, startBeat: 0, durationBeats: 0.5, velocity: 0.8 },
    { id: '2', pitch: 64, startBeat: 1, durationBeats: 1, velocity: 0.7 },
    { id: '3', pitch: 67, startBeat: 2.5, durationBeats: 0.5, velocity: 0.9 },
  ];
  const bytes = encodeMidiFile(notes, 118, 480);
  const parsed = parseMidiFile(bytes);
  assert.equal(parsed.bpm, 118);
  assert.equal(parsed.notes.length, 3);
  assert.equal(parsed.notes[0].pitch, 60);
  assert.equal(parsed.notes[1].startBeat, 1);
  assert.equal(parsed.notes[2].pitch, 67);

  const quantized = quantizeMidiNotes([{ id: 'q', pitch: 60, startBeat: 0.24, durationBeats: 0.5, velocity: 0.8 }], 0.25);
  assert.equal(quantized[0].startBeat, 0.25);
});

test('WAV codec extracts peaks, trims, reverses, and writes valid RIFF header', () => {
  const samples = generateNeutralWaveSamples(0.5, 22050, 220);
  const peaks = extractWaveformPeaks(samples, 32);
  assert.equal(peaks.length, 32);
  assert.ok(Math.max(...peaks) <= 1 && Math.max(...peaks) > 0.9);

  const trimmed = trimSamples(samples, 0.25, 0.75);
  assert.ok(Math.abs(trimmed.length - samples.length * 0.5) < 4);

  const rev = reverseSamples(trimmed);
  assert.equal(rev[0], trimmed[trimmed.length - 1]);

  const wav = encodeWavPcm16([rev], 22050);
  assert.equal(String.fromCharCode(wav[0], wav[1], wav[2], wav[3]), 'RIFF');
  assert.equal(String.fromCharCode(wav[8], wav[9], wav[10], wav[11]), 'WAVE');
  assert.equal(wav.length, 44 + rev.length * 2);
});

test('formalized loop kinds default to empty and normalize legacy loop to trigger', async () => {
  const {
    createBlankRoot,
    createChildLoop,
    createRootLoop,
    normalizeLoopKind,
    sampleCurveValue,
  } = await import('./loopMath');

  assert.equal(normalizeLoopKind('loop'), 'trigger');
  assert.equal(normalizeLoopKind('trigger'), 'trigger');
  assert.equal(normalizeLoopKind('audio'), 'audio');
  assert.equal(normalizeLoopKind('midi'), 'midi');
  assert.equal(normalizeLoopKind('curve'), 'curve');
  assert.equal(normalizeLoopKind('empty'), 'empty');
  assert.equal(normalizeLoopKind('unknown'), 'empty');

  const root = createRootLoop({ x: 0, y: 0 });
  assert.equal(root.kind, 'empty');
  assert.equal(root.retriggerOnTrigger, true);

  const blankRoot = createBlankRoot();
  assert.equal(blankRoot[0].kind, 'empty');
  assert.equal(blankRoot[0].retriggerOnTrigger, true);

  const child = createChildLoop(root, 0);
  assert.equal(child.kind, 'empty');
  assert.equal(child.retriggerOnTrigger, true);

  // Normalized curve linear interpolation and [0, 1] clamping
  const curve = {
    points: [
      { id: 'a', x: 0, y: 0 },
      { id: 'b', x: 0.5, y: 1 },
      { id: 'c', x: 1, y: 0 },
    ],
  };
  assert.equal(sampleCurveValue(curve, 0), 0);
  assert.ok(Math.abs(sampleCurveValue(curve, 0.25) - 0.5) < 1e-4);
  assert.equal(sampleCurveValue(curve, 0.5), 1);
  assert.ok(Math.abs(sampleCurveValue(curve, 0.75) - 0.5) < 1e-4);
  assert.equal(sampleCurveValue(curve, 1), 0);
  assert.equal(sampleCurveValue(curve, -0.5), 0);
  assert.equal(sampleCurveValue(curve, 1.5), 0);
});

test('canvas.yaml round-trips retriggerOnTrigger, curve points, and dataConnections', () => {
  const [starter] = createStarterCanvases();
  starter.loops[0].retriggerOnTrigger = false;
  starter.loops.push(
    {
      ...starter.loops[0],
      id: 'curve-1',
      name: 'Curve 1',
      kind: 'curve',
      parentId: null,
      parentPointIndex: null,
      retriggerOnTrigger: true,
      curve: {
        points: [
          { id: 'p0', x: 0, y: 0.1 },
          { id: 'p1', x: 0.5, y: 0.9 },
          { id: 'p2', x: 1, y: 0.2 },
        ],
      },
    },
    {
      ...starter.loops[0],
      id: 'curve-2',
      name: 'Curve 2',
      kind: 'curve',
      parentId: null,
      parentPointIndex: null,
      retriggerOnTrigger: true,
      curve: { points: [] },
    },
  );
  starter.dataConnections = [
    { id: 'conn-1', fromLoopId: 'curve-1', toLoopId: 'curve-2', dataType: 'curve' },
  ];

  const yamlText = serializeCanvasToYaml(starter);
  assert.ok(yamlText.includes('retriggerOnTrigger: false'));
  assert.ok(yamlText.includes('dataConnections:'));

  const parsed = deserializeCanvasFromYaml(yamlText, starter.folderName);
  assert.equal(parsed.loops[0].retriggerOnTrigger, false);
  const parsedCurve = parsed.loops.find((l) => l.id === 'curve-1');
  assert.equal(parsedCurve?.kind, 'curve');
  assert.equal(parsedCurve?.curve?.points.length, 3);
  assert.equal(parsed.dataConnections.length, 1);
  assert.equal(parsed.dataConnections[0].fromLoopId, 'curve-1');
  assert.equal(parsed.dataConnections[0].toLoopId, 'curve-2');
  assert.equal(parsed.dataConnections[0].dataType, 'curve');
});

test('canvas.yaml round-trips hardware audio and MIDI I/O routing IDs', () => {
  const [starter] = createStarterCanvases();
  const audio = starter.loops.find((l) => l.kind === 'audio');
  const midi = starter.loops.find((l) => l.kind === 'midi');
  assert.ok(audio && midi);
  audio.audioInputBusId = 'bus-in-stereo-1';
  audio.audioOutputBusId = 'bus-out-stereo-main';
  midi.midiInputDeviceId = 'virtual-midi-in-1';
  midi.midiOutputDeviceId = 'virtual-midi-out-1';

  const yamlText = serializeCanvasToYaml(starter);
  const parsed = deserializeCanvasFromYaml(yamlText, starter.folderName);
  const parsedAudio = parsed.loops.find((l) => l.id === audio.id);
  const parsedMidi = parsed.loops.find((l) => l.id === midi.id);

  assert.equal(parsedAudio?.audioInputBusId, 'bus-in-stereo-1');
  assert.equal(parsedAudio?.audioOutputBusId, 'bus-out-stereo-main');
  assert.equal(parsedMidi?.midiInputDeviceId, 'virtual-midi-in-1');
  assert.equal(parsedMidi?.midiOutputDeviceId, 'virtual-midi-out-1');
});
