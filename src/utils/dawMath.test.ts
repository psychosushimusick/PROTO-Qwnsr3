import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_BPM,
  MIN_BPM,
  applySceneSnapshot,
  applySwingToBeat,
  captureSceneSnapshot,
  clampBpm,
  computeTapTempo,
  formatBarBeatSub,
  getBeatsPerBar,
  getCrossfaderGain,
  getEffectiveNodeGain,
  getNextQuantizedBeat,
  isNodeEffectivelyMuted,
  isSoloSafeNode,
  matchMidiMappings,
} from './dawMath';
import { createBlankCanvas, createNonLoopNode, createRootLoop } from './loopMath';

describe('dawMath', () => {
  it('clamps BPM to 20..240', () => {
    assert.equal(clampBpm(5), MIN_BPM);
    assert.equal(clampBpm(999), MAX_BPM);
    assert.equal(clampBpm(112.4), 112);
    assert.equal(clampBpm(NaN), 112);
  });

  it('computes beats per bar and formats bar.beat.sub across time signatures', () => {
    assert.equal(getBeatsPerBar('3/4'), 3);
    assert.equal(getBeatsPerBar('4/4'), 4);
    assert.equal(getBeatsPerBar('5/4'), 5);
    assert.equal(getBeatsPerBar('6/8'), 3);
    assert.equal(getBeatsPerBar('7/8'), 3.5);

    assert.equal(formatBarBeatSub(0, '4/4'), '1.1.1');
    assert.equal(formatBarBeatSub(4, '4/4'), '2.1.1');
    assert.equal(formatBarBeatSub(3, '3/4'), '2.1.1');
    assert.equal(formatBarBeatSub(5, '5/4'), '2.1.1');
    assert.equal(formatBarBeatSub(3.5, '7/8'), '2.1.1');
  });

  it('applies swing strictly to off-beat subdivisions', () => {
    assert.equal(applySwingToBeat(0, 0.5), 0);
    assert.equal(applySwingToBeat(1, 0.5), 1);
    const swung = applySwingToBeat(0.5, 0.5);
    assert.ok(swung > 0.5, `Expected swung beat > 0.5, got ${swung}`);
    assert.equal(applySwingToBeat(0.5, 0), 0.5);
  });

  it('computes launch quantization boundaries across time signatures', () => {
    assert.equal(getNextQuantizedBeat(1.3, 'off', '4/4'), 1.3);
    assert.equal(getNextQuantizedBeat(1.3, 'beat', '4/4'), 2);
    assert.equal(getNextQuantizedBeat(1.3, 'bar', '4/4'), 4);
    assert.equal(getNextQuantizedBeat(1.3, 'bar', '3/4'), 3);
    assert.equal(getNextQuantizedBeat(1.3, '2bars', '3/4'), 6);
    assert.equal(getNextQuantizedBeat(4.0, 'bar', '4/4'), 4.0);
  });

  it('applies equal-power crossfader gain curves for A/B/none', () => {
    assert.equal(getCrossfaderGain('none', 0), 1);
    assert.equal(getCrossfaderGain('none', 1), 1);
    assert.ok(getCrossfaderGain('A', 0) > 0.99);
    assert.ok(getCrossfaderGain('A', 1) < 0.01);
    assert.ok(getCrossfaderGain('B', 0) < 0.01);
    assert.ok(getCrossfaderGain('B', 1) > 0.99);
    assert.equal(getCrossfaderGain('A', 0.5), 1);
    assert.equal(getCrossfaderGain('B', 0.5), 1);
  });

  it('enforces solo-safe for masterOut and fx nodes', () => {
    const canvas = createBlankCanvas('Test');
    const root = createRootLoop(0, 0, 0, 'continuous', 'audio', undefined, false, canvas.loops);
    const sibling = createRootLoop(200, 0, 1, 'continuous', 'midi', undefined, false, [...canvas.loops, root]);
    const fx = createNonLoopNode('fx', 300, 0, 2, { fxType: 'reverb' });
    const master = createNonLoopNode('masterOut', 450, 0, 3);
    const soloedRoot = { ...root, solo: true };
    const all = [soloedRoot, sibling, fx, master];

    assert.equal(isSoloSafeNode(master), true);
    assert.equal(isSoloSafeNode(fx), true);
    assert.equal(isSoloSafeNode(sibling), false);

    assert.equal(isNodeEffectivelyMuted(soloedRoot, all), false);
    assert.equal(isNodeEffectivelyMuted(sibling, all), true);
    assert.equal(isNodeEffectivelyMuted(fx, all), false);
    assert.equal(isNodeEffectivelyMuted(master, all), false);

    assert.ok(getEffectiveNodeGain(soloedRoot, all, 0.5) > 0);
    assert.equal(getEffectiveNodeGain(sibling, all, 0.5), 0);
  });

  it('captures and recalls scene snapshots faithfully', () => {
    const base = createBlankCanvas('Scenes');
    const root = createRootLoop(10, 20, 0, 'continuous', 'audio');
    const fx = createNonLoopNode('fx', 160, 20, 1, { fxType: 'delay' });
    const canvas = { ...base, loops: [root, fx], crossfader: 0.2 };

    const snap = captureSceneSnapshot(canvas, 'Drop');

    const mutated = {
      ...canvas,
      crossfader: 0.9,
      loops: [
        { ...root, x: 300, muteSound: true, solo: true, volume: 0.1, radius: 55, crossfadeGroup: 'B' as const },
        { ...fx, fx: { ...fx.fx!, mix: 0.99 } },
      ],
    };
    const recalled = applySceneSnapshot(mutated, snap);
    assert.equal(recalled.crossfader, 0.2);
    assert.equal(recalled.loops[0].x, 10);
    assert.equal(recalled.loops[0].muteSound, false);
    assert.equal(recalled.loops[0].solo, false);
    assert.equal(recalled.loops[0].volume, root.volume);
    assert.equal(recalled.loops[1].fx?.mix, fx.fx?.mix);
  });

  it('matches MIDI mappings by message type, number, channel, and device', () => {
    const mappings = [
      {
        id: 'm1',
        deviceId: 'any',
        channel: 0,
        messageType: 'cc' as const,
        number: 7,
        target: { type: 'crossfader' as const },
      },
      {
        id: 'm2',
        deviceId: 'dev-1',
        channel: 2,
        messageType: 'note' as const,
        number: 36,
        target: { type: 'transportPlayStop' as const },
      },
    ];
    assert.equal(
      matchMidiMappings(mappings, { deviceId: 'any', channel: 1, messageType: 'cc', number: 7 }).length,
      1,
    );
    assert.equal(
      matchMidiMappings(mappings, { deviceId: 'dev-1', channel: 2, messageType: 'note', number: 36 }).length,
      1,
    );
    assert.equal(
      matchMidiMappings(mappings, { deviceId: 'dev-2', channel: 2, messageType: 'note', number: 36 }).length,
      0,
    );
  });

  it('computes tap tempo from tap intervals and clamps', () => {
    assert.equal(computeTapTempo([1000]), null);
    assert.equal(computeTapTempo([0, 500, 1000, 1500]), 120);
    assert.equal(computeTapTempo([0, 210, 420]), MAX_BPM);
  });
});
