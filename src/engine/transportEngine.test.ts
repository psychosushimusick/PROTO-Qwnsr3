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
