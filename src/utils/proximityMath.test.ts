import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { LoopNode } from '../types/loop';
import {
  PROXIMITY_MAX_EDGE_DIST,
  applyNodeResize,
  canProximityBeam,
  computeEdgeDistance,
  computeProximityBeams,
  gainToRadius,
  getNodeRadiusBounds,
  getSpeakerChannelCount,
  getSpeakerPositions,
  radiusToGain,
} from './proximityMath';
import { createNonLoopNode, createRootLoop } from './loopMath';
import { deserializeCanvasFromYaml, serializeCanvasToYaml } from './canvasYaml';

function makeAudioLoop(id: string, x: number, y: number, radius = 56, volume = 0.8): LoopNode {
  return {
    ...createRootLoop(x, y, 0, 'continuous', 'audio', undefined, false),
    id,
    name: id,
    radius,
    refRadius: radius,
    volume,
  };
}

function makeMidiLoop(id: string, x: number, y: number, radius = 56, volume = 0.8): LoopNode {
  return {
    ...createRootLoop(x, y, 0, 'continuous', 'midi', undefined, false),
    id,
    name: id,
    radius,
    refRadius: radius,
    volume,
  };
}

describe('proximityMath routing & beams', () => {
  it('enforces signal compatibility, rank direction, and cycle prevention', () => {
    const audioIn = createNonLoopNode('audioInput', -300, 0, 0);
    const audioLoopA = makeAudioLoop('audio-a', -100, 0);
    const audioLoopB = makeAudioLoop('audio-b', 100, 0);
    const midiLoop = makeMidiLoop('midi-a', 100, 0);
    const reverbFx = createNonLoopNode('fx', 250, 0, 0, { fxType: 'reverb' });
    const midiFx = createNonLoopNode('fx', 250, 0, 1, { fxType: 'midiEcho' });
    const masterOut = createNonLoopNode('masterOut', 450, 0, 0);

    assert.equal(canProximityBeam(audioIn, audioLoopA), 'audio');
    assert.equal(canProximityBeam(audioLoopA, audioIn), null);
    assert.equal(canProximityBeam(audioLoopA, audioLoopB), 'audio');
    assert.equal(canProximityBeam(audioLoopB, audioLoopA), null);
    assert.equal(canProximityBeam(audioLoopA, reverbFx), 'audio');
    assert.equal(canProximityBeam(reverbFx, audioLoopA), null);
    assert.equal(canProximityBeam(reverbFx, masterOut), 'audio');
    assert.equal(canProximityBeam(masterOut, reverbFx), null);

    // Mismatched signal types never connect
    assert.equal(canProximityBeam(audioLoopA, midiLoop), null);
    assert.equal(canProximityBeam(audioLoopA, midiFx), null);
    assert.equal(canProximityBeam(midiLoop, masterOut), null);
    assert.equal(canProximityBeam(midiLoop, midiFx), 'midi');
    assert.equal(canProximityBeam(audioLoopA, audioLoopA), null);
  });

  it('computes fan-out, fan-in mixing, linear falloff, and exact distance cutoff', () => {
    const loopA = makeAudioLoop('a', 0, 0, 50, 0.8);
    const loopB = makeAudioLoop('b', 0, 140, 50, 0.6);
    const fx = createNonLoopNode('fx', 180, 70, 0, { fxType: 'reverb' });
    const master = createNonLoopNode('masterOut', 340, 70, 0);

    const beams = computeProximityBeams([loopA, loopB, fx, master]);
    // Both loops mix into the single FX node
    assert.ok(beams.some((b) => b.fromId === 'a' && b.toId === fx.id));
    assert.ok(beams.some((b) => b.fromId === 'b' && b.toId === fx.id));
    // FX beams onward to Master Out
    assert.ok(beams.some((b) => b.fromId === fx.id && b.toId === master.id));

    // Exact cutoff check
    const far = makeAudioLoop('far', 50 + 50 + PROXIMITY_MAX_EDGE_DIST, 0, 50, 1);
    assert.equal(computeEdgeDistance(loopA, far), PROXIMITY_MAX_EDGE_DIST);
    assert.equal(computeProximityBeams([loopA, far]).length, 0);

    // Closer node produces higher proximity & effectiveGain
    const near = makeAudioLoop('near', 150, 0, 50, 1);
    const mid = makeAudioLoop('mid', 260, 0, 50, 1);
    const nearBeam = computeProximityBeams([loopA, near])[0];
    const midBeam = computeProximityBeams([loopA, mid])[0];
    assert.ok(nearBeam.proximity > midBeam.proximity);
    assert.ok(nearBeam.effectiveGain > midBeam.effectiveGain);

    // Comfort zone plateau: edge distance <= PROXIMITY_FULL_EDGE_DIST gives exact 100% proximity & gain transfer
    const fullLoopA = makeAudioLoop('full-a', 0, 0, 50, 1);
    const fullLoopB = makeAudioLoop('full-b', 148, 0, 50, 1); // edgeDist = 48 (not touching!)
    assert.equal(computeEdgeDistance(fullLoopA, fullLoopB), 48);
    const fullBeam = computeProximityBeams([fullLoopA, fullLoopB])[0];
    assert.equal(fullBeam.proximity, 1);
    assert.equal(fullBeam.effectiveGain, 1);
  });
});

describe('node resize to gain mapping', () => {
  it('maps radius <-> gain proportionally and clamps bounds for loop and non-loop nodes', () => {
    const loop = makeAudioLoop('l', 0, 0, 60, 0.5);
    const bounds = getNodeRadiusBounds(loop);
    assert.ok(bounds.min < bounds.ref && bounds.max > bounds.ref);

    const low = applyNodeResize(loop, 1);
    assert.equal(low.radius, bounds.min);
    assert.equal(low.volume, 0);

    const high = applyNodeResize(loop, 999);
    assert.equal(high.radius, bounds.max);
    assert.equal(high.volume, 1);

    const midR = gainToRadius(0.5, bounds);
    assert.ok(Math.abs(radiusToGain(midR, bounds) - 0.5) < 0.01);

    const master = createNonLoopNode('masterOut', 0, 0, 0);
    const mBounds = getNodeRadiusBounds(master);
    const mSmall = applyNodeResize(master, mBounds.min);
    const mLarge = applyNodeResize(master, mBounds.max);
    assert.equal(mSmall.volume, 0);
    assert.equal(mLarge.volume, 1);
  });
});

describe('master out speaker layouts', () => {
  it('returns accurate channel counts and normalized speaker coordinates', () => {
    assert.equal(getSpeakerChannelCount('mono'), 1);
    assert.equal(getSpeakerChannelCount('stereo'), 2);
    assert.equal(getSpeakerChannelCount('quad'), 4);
    assert.equal(getSpeakerChannelCount('5.1'), 6);
    assert.equal(getSpeakerChannelCount('7.1'), 8);
    assert.equal(getSpeakerChannelCount('custom', 12), 12);
    assert.equal(getSpeakerChannelCount('custom', 99), 32);

    assert.equal(getSpeakerPositions('mono', 1).length, 1);
    assert.equal(getSpeakerPositions('stereo', 2).length, 2);
    assert.equal(getSpeakerPositions('quad', 4).length, 4);
    assert.equal(getSpeakerPositions('5.1', 6).length, 6);
    assert.equal(getSpeakerPositions('7.1', 8).length, 8);
    assert.equal(getSpeakerPositions('custom', 10).length, 10);
  });
});

describe('canvasYaml round-trip for non-loop nodes', () => {
  it('preserves masterOut, audioInput, midiInput, fx, and refRadius through YAML serialization', () => {
    const audioIn = createNonLoopNode('audioInput', -400, -100, 0);
    audioIn.hardwareInput = { ...audioIn.hardwareInput!, liveEnabled: true, label: 'Mic 1-2' };
    const midiIn = createNonLoopNode('midiInput', -400, 120, 1);
    const fx = createNonLoopNode('fx', 0, 0, 2, { fxType: 'delay' });
    fx.fx = { ...fx.fx!, mix: 0.42, param1: 0.61, param2: 0.72 };
    const master = createNonLoopNode('masterOut', 260, 0, 3);
    master.masterOut = { channelCount: 6, config: '5.1', hardwareOutputId: 'bus-out-surround' };

    const canvas = {
      id: 'test-canvas',
      folderName: 'test-canvas',
      name: 'Test',
      bpm: 120,
      masterVolume: 0.72,
      updatedAt: 1000,
      loops: [audioIn, midiIn, fx, master],
      dataConnections: [],
    };

    const yaml = serializeCanvasToYaml(canvas);
    const parsed = deserializeCanvasFromYaml(yaml, 'test-canvas');
    const byId = new Map(parsed.loops.map((l) => [l.id, l]));

    const pAudioIn = byId.get(audioIn.id)!;
    assert.equal(pAudioIn.kind, 'audioInput');
    assert.equal(pAudioIn.hardwareInput?.liveEnabled, true);
    assert.equal(pAudioIn.hardwareInput?.label, 'Mic 1-2');

    const pMidiIn = byId.get(midiIn.id)!;
    assert.equal(pMidiIn.kind, 'midiInput');

    const pFx = byId.get(fx.id)!;
    assert.equal(pFx.kind, 'fx');
    assert.equal(pFx.fx?.fxType, 'delay');
    assert.equal(pFx.fx?.mix, 0.42);
    assert.equal(pFx.fx?.param2, 0.72);

    const pMaster = byId.get(master.id)!;
    assert.equal(pMaster.kind, 'masterOut');
    assert.equal(pMaster.masterOut?.config, '5.1');
    assert.equal(pMaster.masterOut?.channelCount, 6);
    assert.equal(pMaster.masterOut?.hardwareOutputId, 'bus-out-surround');
    assert.equal(pMaster.refRadius, master.refRadius);
  });
});
