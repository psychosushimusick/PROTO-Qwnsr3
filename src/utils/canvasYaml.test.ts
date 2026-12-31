import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { deserializeCanvasFromYaml, serializeCanvasToYaml } from './canvasYaml';
import { createBlankCanvas, createChildLoop, createNonLoopNode, createRootLoop } from './loopMath';
import { captureSceneSnapshot } from './dawMath';

describe('canvasYaml round-trip', () => {
  it('round-trips node kinds, gain, radius, name, position, duration, notes, FX, and DAW fields accurately', () => {
    const base = createBlankCanvas('QA Studio');
    const root = {
      ...createRootLoop(120, -40, 0, 'continuous', 'audio', 'QA Root', false),
      volume: 0.8,
      radius: 120,
      refRadius: 120,
      durationBeats: 8,
      solo: true,
      recordArm: true,
      inputMonitor: true,
      crossfadeGroup: 'A' as const,
      followAction: { action: 'playNext' as const, bars: 4 },
    };
    const midiChild = {
      ...createChildLoop(root, 0, 320, 60, 1, 'continuous', 'midi', [root]),
      name: 'Lead MIDI',
      durationBeats: 4,
      midi: {
        assetPath: null,
        fileName: null,
        wave: 'sawtooth' as const,
        transpose: 2,
        stretchRatio: 1,
        lengthBeats: 4,
        notes: [
          { id: 'n1', pitch: 60, startBeat: 0, durationBeats: 0.5, velocity: 0.9 },
          { id: 'n2', pitch: 67, startBeat: 1.5, durationBeats: 1, velocity: 0.75 },
        ],
      },
    };
    const fx = {
      ...createNonLoopNode('fx', 500, -10, 2, { fxType: 'reverb', existingLoops: [root, midiChild] }),
      name: 'Hall Reverb',
      fx: {
        fxType: 'reverb' as const,
        signalType: 'audio' as const,
        mix: 0.42,
        param1: 0.73,
        param2: 0.55,
      },
    };
    const scene = captureSceneSnapshot({ loops: [root, midiChild, fx], crossfader: 0.35 }, 'Intro');

    const canvas = {
      ...base,
      bpm: 112,
      timeSignature: '3/4' as const,
      swing: 0.28,
      launchQuantization: '2bars' as const,
      crossfader: 0.35,
      metronome: { enabled: true, accent: true, volume: 0.6, countInBars: 2 as const },
      loops: [root, midiChild, fx],
      scenes: [scene],
      midiMappings: [
        {
          id: 'map-1',
          label: 'Crossfader A/B',
          deviceId: 'ctrl-1',
          channel: 1,
          messageType: 'cc' as const,
          number: 16,
          target: { type: 'crossfader' as const },
        },
      ],
    };

    const yaml = serializeCanvasToYaml(canvas);
    const parsed = deserializeCanvasFromYaml(yaml, base.folderName);

    assert.equal(parsed.bpm, 112);
    assert.equal(parsed.timeSignature, '3/4');
    assert.equal(parsed.swing, 0.28);
    assert.equal(parsed.launchQuantization, '2bars');
    assert.equal(parsed.crossfader, 0.35);
    assert.deepEqual(parsed.metronome, canvas.metronome);
    assert.equal(parsed.scenes?.length, 1);
    assert.equal(parsed.scenes?.[0].name, 'Intro');
    assert.equal(parsed.midiMappings?.length, 1);
    assert.equal(parsed.midiMappings?.[0].number, 16);

    const pRoot = parsed.loops.find((l) => l.id === root.id)!;
    assert.equal(pRoot.name, 'QA Root');
    assert.equal(pRoot.kind, 'audio');
    assert.equal(pRoot.volume, 0.8);
    assert.equal(pRoot.radius, 120);
    assert.equal(pRoot.solo, true);
    assert.equal(pRoot.recordArm, true);
    assert.equal(pRoot.inputMonitor, true);
    assert.equal(pRoot.crossfadeGroup, 'A');
    assert.deepEqual(pRoot.followAction, { action: 'playNext', bars: 4 });

    const pMidi = parsed.loops.find((l) => l.id === midiChild.id)!;
    assert.equal(pMidi.kind, 'midi');
    assert.equal(pMidi.midi?.notes.length, 2);
    assert.equal(pMidi.midi?.notes[1].pitch, 67);

    const pFx = parsed.loops.find((l) => l.id === fx.id)!;
    assert.equal(pFx.fx?.fxType, 'reverb');
    assert.equal(pFx.fx?.mix, 0.42);
    assert.equal(pFx.fx?.param1, 0.73);
  });

  it('clamps extreme tempo on serialize and parse', () => {
    const base = createBlankCanvas('Extreme BPM');
    const yamlHigh = serializeCanvasToYaml({ ...base, bpm: 999 });
    assert.equal(deserializeCanvasFromYaml(yamlHigh, base.folderName).bpm, 240);

    const yamlLow = serializeCanvasToYaml({ ...base, bpm: 2 });
    assert.equal(deserializeCanvasFromYaml(yamlLow, base.folderName).bpm, 20);
  });

  it('remains backward-compatible with older minimal qwnsr/1 YAML', () => {
    const legacy = `
schema: qwnsr/1
id: legacy-1
name: Legacy Canvas
bpm: 128
masterVolume: 0.7
loops:
  - id: root-1
    name: Old Root
    parentId: null
    parentPointIndex: null
    x: 0
    y: 0
    radius: 100
    numPoints: 8
    activePoints: [true, false, true, false, true, false, true, false]
    durationBeats: 4
`;
    const parsed = deserializeCanvasFromYaml(legacy, 'legacy-canvas');
    assert.equal(parsed.name, 'Legacy Canvas');
    assert.equal(parsed.bpm, 128);
    assert.equal(parsed.timeSignature, '4/4');
    assert.equal(parsed.loops.length, 1);
    assert.equal(parsed.loops[0].name, 'Old Root');
  });
});
