import test from 'node:test';
import assert from 'node:assert/strict';
import type { LoopNode } from '../types/loop';
import { TransportEngine } from './transportEngine';

function makeLoop(overrides: Partial<LoopNode> & Pick<LoopNode, 'id'>): LoopNode {
  return {
    name: overrides.id,
    x: 0,
    y: 0,
    radius: 100,
    parentId: null,
    parentPointIndex: null,
    numPoints: 2,
    activePoints: [false, false],
    voice: 'pluck',
    note: 'E4',
    durationBeats: 2,
    mode: 'continuous',
    muteSound: true,
    decay: 0.2,
    cutoff: 2000,
    volume: 0.5,
    color: '#b7ef70',
    ...overrides,
  };
}

test('recursive waiting loop pauses Show -> Song -> Section until nested sections finish', () => {
  const engine = new TransportEngine();
  engine.bpm = 60; // 1 beat per second for easy deterministic math

  const show = makeLoop({ id: 'show', mode: 'waiting', numPoints: 2, durationBeats: 2 });
  const song = makeLoop({
    id: 'song',
    parentId: 'show',
    parentPointIndex: 0,
    mode: 'waiting',
    numPoints: 2,
    durationBeats: 2,
  });
  const sec1 = makeLoop({
    id: 'sec1',
    parentId: 'song',
    parentPointIndex: 0,
    mode: 'continuous',
    numPoints: 4,
    durationBeats: 1,
  });
  const sec2 = makeLoop({
    id: 'sec2',
    parentId: 'song',
    parentPointIndex: 1,
    mode: 'continuous',
    numPoints: 4,
    durationBeats: 1,
  });

  engine.setLoops([show, song, sec1, sec2]);
  engine.startRoot('show');

  // Immediately on start: Show waits on Song at pt 0, Song waits on sec1 at pt 0, sec1 is running!
  assert.equal(engine.getRuntime('show').isWaiting, true);
  assert.equal(engine.getRuntime('show').waitingPointIndex, 0);
  assert.equal(engine.getRuntime('song').isWaiting, true);
  assert.equal(engine.getRuntime('song').waitingPointIndex, 0);
  assert.equal(engine.getRuntime('sec1').isTriggeredRunning, true);

  // Advance 0.5s: sec1 halfway done; Song and Show must STILL be waiting at point 0!
  for (let i = 0; i < 5; i++) engine.step(0.1);
  assert.equal(engine.getRuntime('show').isWaiting, true);
  assert.equal(engine.getRuntime('song').isWaiting, true);
  assert.equal(engine.getRuntime('sec1').isTriggeredRunning, true);

  // Advance another 0.6s (total 1.1s): sec1 finished -> Song unblocks and advances toward point 1!
  for (let i = 0; i < 6; i++) engine.step(0.1);
  assert.equal(engine.getRuntime('sec1').isTriggeredRunning, false);
  assert.equal(engine.getRuntime('show').isWaiting, true, 'Show must still wait while Song finishes');

  // Advance until Song reaches pt 1 and triggers sec2
  for (let i = 0; i < 12; i++) engine.step(0.1);
  assert.equal(engine.getRuntime('song').isWaiting, true, 'Song should wait at pt 1 for sec2');
  assert.equal(engine.getRuntime('sec2').isTriggeredRunning, true);

  // Advance until sec2 completes and Song completes its tail -> Show MUST finally unblock!
  for (let i = 0; i < 25; i++) engine.step(0.1);
  assert.equal(engine.getRuntime('sec2').isTriggeredRunning, false);
  assert.equal(engine.getRuntime('song').isTriggeredRunning, false);
  assert.equal(engine.getRuntime('show').isWaiting, false, 'Show resumes after nested Song & Sections finish');
});

test('deleting an awaited child loop immediately unblocks its waiting parent', () => {
  const engine = new TransportEngine();
  engine.bpm = 60;
  const parent = makeLoop({ id: 'p', mode: 'waiting', numPoints: 2, durationBeats: 2 });
  const child = makeLoop({
    id: 'c',
    parentId: 'p',
    parentPointIndex: 0,
    mode: 'continuous',
    durationBeats: 4,
  });

  engine.setLoops([parent, child]);
  engine.startRoot('p');
  assert.equal(engine.getRuntime('p').isWaiting, true);

  engine.setLoops([parent]);
  assert.equal(engine.getRuntime('p').isWaiting, false);
});

test('multiple independent root loops play independently without interfering', () => {
  const engine = new TransportEngine();
  engine.bpm = 120;
  const rootA = makeLoop({ id: 'root-a', mode: 'continuous', durationBeats: 4 });
  const rootB = makeLoop({ id: 'root-b', mode: 'continuous', durationBeats: 4 });

  engine.setLoops([rootA, rootB]);
  engine.startRoot('root-a');
  assert.deepEqual(engine.getPlayingRootIds(), ['root-a']);
  assert.equal(engine.isPlaying, true);

  engine.step(0.1);
  assert.ok(engine.getRuntime('root-a').phase > 0);
  assert.equal(engine.getRuntime('root-b').phase, 0);

  engine.startRoot('root-b');
  assert.deepEqual(engine.getPlayingRootIds().sort(), ['root-a', 'root-b']);

  engine.stopRoot('root-a');
  assert.deepEqual(engine.getPlayingRootIds(), ['root-b']);
  assert.equal(engine.isPlaying, true);

  engine.stopRoot('root-b');
  assert.equal(engine.isPlaying, false);
});
