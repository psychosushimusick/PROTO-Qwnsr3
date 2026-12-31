import test from 'node:test';
import assert from 'node:assert/strict';
import { TransportEngine } from './transportEngine';
import { createStarterCanvases } from '../utils/loopMath';

test('transport supports Play -> Pause (holds position) -> Resume -> Stop (resets to 0)', () => {
  const engine = new TransportEngine();
  const [starter] = createStarterCanvases();
  engine.bpm = 120;
  engine.setLoops(starter.loops);

  assert.equal(engine.status, 'stopped');
  engine.startGlobal();
  assert.equal(engine.status, 'playing');

  engine.step(0.05);
  const afterStartSec = engine.totalSeconds;
  assert.ok(afterStartSec > 0);

  engine.pauseGlobal();
  assert.equal(engine.status, 'paused');
  engine.step(0.5);
  assert.equal(engine.totalSeconds, afterStartSec, 'paused transport must hold elapsed time');

  engine.resumeGlobal();
  assert.equal(engine.status, 'playing');
  engine.step(0.05);
  assert.ok(engine.totalSeconds > afterStartSec, 'resumed transport must advance from paused position');

  engine.stopGlobal();
  assert.equal(engine.status, 'stopped');
  assert.equal(engine.totalSeconds, 0);
  assert.equal(engine.totalBeats, 0);
});

test('waiting loop pauses for children across both musical and time durations', () => {
  const engine = new TransportEngine();
  const [starter] = createStarterCanvases();
  engine.bpm = 120;
  engine.setLoops(starter.loops);

  // starter has Loop 1 (waiting) with Audio 1 at pt 0 (time: 2.0s) and MIDI 1 at pt 2 (musical: 4 beats = 2.0s)
  engine.startRoot('loop-1');
  const rootRt = engine.getRuntime('loop-1');
  assert.equal(rootRt.isWaiting, true);
  assert.equal(rootRt.waitingPointIndex, 0);
  assert.deepEqual(rootRt.waitingForChildIds, ['loop-audio-1']);

  // Advance 1.0s — audio child should still be active
  for (let i = 0; i < 10; i++) engine.step(0.1);
  assert.equal(rootRt.isWaiting, true);

  // Advance another 1.2s — 2.0s audio child completes, waiting loop resumes
  for (let i = 0; i < 12; i++) engine.step(0.1);
  assert.equal(rootRt.isWaiting, false);
});

test('retriggerOnTrigger restarts running loop by default and ignores triggers when switched off', () => {
  const engine = new TransportEngine();
  const [starter] = createStarterCanvases();
  engine.bpm = 120;

  // Use a continuous root trigger loop with a 4-beat (2.0s) child loop
  const root = { ...starter.loops[0], mode: 'continuous' as const, kind: 'trigger' as const, durationMode: 'musical' as const, durationBeats: 8 };
  const childRetrigger = {
    ...starter.loops[2],
    id: 'child-retrig',
    parentId: root.id,
    parentPointIndex: 0,
    x: -600,
    y: 0,
    durationMode: 'musical' as const,
    durationBeats: 8, // 4.0s at 120 BPM
    retriggerOnTrigger: true,
  };
  const childNoRetrigger = {
    ...starter.loops[2],
    id: 'child-no-retrig',
    parentId: root.id,
    parentPointIndex: 0,
    x: 600,
    y: 0,
    durationMode: 'musical' as const,
    durationBeats: 8,
    retriggerOnTrigger: false,
  };

  engine.setLoops([root, childRetrigger, childNoRetrigger]);
  engine.startRoot(root.id);

  // Advance 1.0s (phase = 0.25 for 4.0s children)
  for (let i = 0; i < 10; i++) engine.step(0.1);
  const beforePhaseRetrig = engine.getRuntime(childRetrigger.id).phase;
  const beforePhaseNoRetrig = engine.getRuntime(childNoRetrigger.id).phase;
  assert.ok(beforePhaseRetrig > 0.2 && beforePhaseRetrig < 0.3);
  assert.ok(beforePhaseNoRetrig > 0.2 && beforePhaseNoRetrig < 0.3);

  // Trigger both running loops
  assert.equal(engine.triggerLoop(childRetrigger.id), true);
  assert.equal(engine.triggerLoop(childNoRetrigger.id), false);

  assert.equal(engine.getRuntime(childRetrigger.id).phase, 0, 'retrigger ON must restart from phase 0');
  assert.equal(
    engine.getRuntime(childNoRetrigger.id).phase,
    beforePhaseNoRetrig,
    'retrigger OFF must leave running phase undisturbed',
  );
});

test('incoming MIDI data clears buffer, ignores triggers, passes through, and commits trailing loop duration on end', () => {
  const engine = new TransportEngine();
  const [starter] = createStarterCanvases();
  engine.bpm = 120; // 1 beat = 0.5s

  const baseMidi = starter.loops.find((l) => l.kind === 'midi')!;
  const midiA = {
    ...baseMidi,
    id: 'midi-a',
    parentId: null,
    durationMode: 'musical' as const,
    durationBeats: 4, // 2.0s buffer window
    retriggerOnTrigger: true,
  };
  const midiB = {
    ...baseMidi,
    id: 'midi-b',
    parentId: null,
    durationMode: 'musical' as const,
    durationBeats: 4,
    retriggerOnTrigger: true,
  };

  const events: string[] = [];
  let committedA: number[] = [];
  let committedB: number[] = [];
  engine.onBufferEvent = (ev) => {
    events.push(`${ev.kind}:${ev.loopId}`);
    if (ev.kind === 'midi' && ev.loopId === 'midi-a') committedA = ev.notes.map((n) => n.pitch);
    if (ev.kind === 'midi' && ev.loopId === 'midi-b') committedB = ev.notes.map((n) => n.pitch);
  };

  engine.setLoops([midiA, midiB]);
  engine.setDataConnections([{ id: 'c1', fromLoopId: 'midi-a', toLoopId: 'midi-b', dataType: 'midi' }]);

  // Start midiA playing so it's active before input arrives
  engine.startRoot('midi-a');
  assert.equal(engine.getRuntime('midi-a').isRootPlaying, true);

  // Incoming signal arrives at midi-a (connected to midi-b)
  engine.beginExternalInput('midi-a');
  assert.equal(engine.getRuntime('midi-a').isReceivingInput, true);
  assert.equal(engine.getRuntime('midi-a').isRootPlaying, false, 'incoming signal stops buffered playback');
  assert.equal(engine.getRuntime('midi-a').isPassingThrough, true);
  assert.equal(engine.getRuntime('midi-b').isReceivingInput, true, 'passthrough propagates to downstream loop');
  assert.equal(engine.getRuntime('midi-b').isOutputActive, true);
  assert.ok(events.includes('clear:midi-a'));
  assert.ok(events.includes('clear:midi-b'));

  // Triggers MUST be ignored while receiving input (even with retriggerOnTrigger: true)
  assert.equal(engine.triggerLoop('midi-a'), false);
  assert.equal(engine.triggerLoop('midi-b'), false);
  assert.equal(engine.getRuntime('midi-a').isRootPlaying, false);

  // Push an early note (pitch 48), advance 6 beats (3.0s) > 4-beat buffer window, then push late note (pitch 72)
  engine.pushExternalMidiNote('midi-a', { pitch: 48, startBeat: 0, durationBeats: 0.5, velocity: 0.8 });
  for (let i = 0; i < 30; i++) engine.step(0.1);
  engine.pushExternalMidiNote('midi-a', { pitch: 72, startBeat: 0, durationBeats: 0.5, velocity: 0.9 });
  engine.step(0.1);

  // Stop incoming signal -> trailing 4-beat window committed on both A and B
  engine.endExternalInput('midi-a');
  assert.equal(engine.getRuntime('midi-a').isReceivingInput, false);
  assert.equal(engine.getRuntime('midi-b').isReceivingInput, false);
  assert.deepEqual(committedA, [72], 'only trailing 4 beats should be captured into midi-a');
  assert.deepEqual(committedB, [72], 'passed-through trailing 4 beats should be captured into midi-b');

  // After signal stops, triggers are accepted again
  assert.equal(engine.triggerLoop('midi-a'), true);
  assert.equal(engine.getRuntime('midi-a').isRootPlaying, true);
});

test('curve loop plays normalized [0,1] values and forwards them through data connections', () => {
  const engine = new TransportEngine();
  const [starter] = createStarterCanvases();
  engine.bpm = 120;

  const curveA = {
    ...starter.loops[0],
    id: 'curve-a',
    parentId: null,
    kind: 'curve' as const,
    durationMode: 'musical' as const,
    durationBeats: 4, // 2.0s
    curve: {
      points: [
        { id: 'p0', x: 0, y: 0 },
        { id: 'p1', x: 1, y: 1 },
      ],
    },
  };
  const curveB = {
    ...curveA,
    id: 'curve-b',
    curve: { points: [] },
  };

  let capturedPoints = 0;
  engine.onBufferEvent = (ev) => {
    if (ev.kind === 'curve' && ev.loopId === 'curve-b') {
      capturedPoints = ev.points.length;
    }
  };

  engine.setLoops([curveA, curveB]);
  engine.setDataConnections([{ id: 'cc-1', fromLoopId: 'curve-a', toLoopId: 'curve-b', dataType: 'curve' }]);

  engine.startRoot('curve-a');
  assert.equal(engine.getRuntime('curve-b').isReceivingInput, true);

  for (let i = 0; i < 10; i++) engine.step(0.1);
  const valA = engine.getRuntime('curve-a').currentCurveValue;
  assert.ok(valA !== null && valA > 0.35 && valA < 0.65);

  engine.stopRoot('curve-a');
  assert.equal(engine.getRuntime('curve-b').isReceivingInput, false);
  assert.ok(capturedPoints >= 2, 'downstream curve loop commits trailing curve samples when upstream stops');
});

test('removing or disarming a live proximity source cleanly clears recording and playback flags immediately', () => {
  const engine = new TransportEngine();
  const [starter] = createStarterCanvases();
  const audioLoop = {
    ...starter.loops.find((l) => l.kind === 'audio')!,
    id: 'audio-target',
    parentId: null,
    x: 0,
    y: 0,
    radius: 56,
  };
  const hwIn = {
    ...starter.loops[0],
    id: 'hw-in',
    name: 'Audio In',
    kind: 'audioInput' as const,
    parentId: null,
    parentPointIndex: null,
    x: -140,
    y: 0,
    radius: 64,
    hardwareInput: { busId: 'bus-in-stereo-1', label: 'Stereo In', channels: 'stereo' as const, liveEnabled: true },
  };

  // Start target playing first, then bring armed source nearby
  engine.setLoops([audioLoop]);
  engine.startRoot(audioLoop.id);
  assert.equal(engine.getRuntime(audioLoop.id).isRootPlaying, true);
  assert.equal(engine.getRuntime(audioLoop.id).isReceivingInput, false);

  // Armed source arrives via proximity -> loop enters recording state & stops playback
  engine.setLoops([audioLoop, hwIn]);
  assert.equal(engine.getRuntime(audioLoop.id).isReceivingInput, true);
  assert.equal(engine.getRuntime(audioLoop.id).isRootPlaying, false);
  assert.equal(engine.getRuntime(audioLoop.id).isAuditioning, false);
  assert.equal(engine.toggleRoot(audioLoop.id), false, 'toggleRoot must be ignored while recording');

  // Move source out of proximity -> immediately clears recording AND playback flags (ready for single Play click)
  engine.setLoops([audioLoop, { ...hwIn, x: -700 }]);
  assert.equal(engine.getRuntime(audioLoop.id).isReceivingInput, false);
  assert.equal(engine.getRuntime(audioLoop.id).isRootPlaying, false);
  assert.equal(engine.getRuntime(audioLoop.id).isAuditioning, false);
  assert.equal(engine.getPlayingRootIds().includes(audioLoop.id), false);

  // Single toggleRoot click MUST start playing immediately
  assert.equal(engine.toggleRoot(audioLoop.id), true);
  assert.equal(engine.getRuntime(audioLoop.id).isRootPlaying, true);
});

