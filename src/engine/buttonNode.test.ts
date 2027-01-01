import { describe, expect, test } from 'bun:test';
import {
  createDefaultButtonData,
  formatMidiNoteName,
  matchesButtonMidiNote,
  normalizeButtonData,
} from './buttonNode';
import { TransportEngine } from './transportEngine';
import { createBlankCanvas, createNonLoopNode, createRootLoop, mergeTriggerConnections } from '../utils/loopMath';
import { computeProximityBeams } from '../utils/proximityMath';
import { deserializeCanvasFromYaml, serializeCanvasToYaml } from '../utils/canvasYaml';
import type { TriggerConnection } from '../types/loop';

describe('Non-loop central trigger-receiving handle & MIDI Trigger Button node', () => {
  test('matchesButtonMidiNote matches device, note, channel, and noteon velocity > 0', () => {
    const cfg = normalizeButtonData({
      midiDeviceId: 'midi-in-launchkey',
      midiNote: 60,
      midiChannel: 1,
    });
    expect(formatMidiNoteName(60)).toBe('C4');
    expect(matchesButtonMidiNote({ deviceId: 'midi-in-launchkey', pitch: 60, velocity: 0.9, channel: 1, type: 'noteon' }, cfg)).toBe(true);
    // Wrong note
    expect(matchesButtonMidiNote({ deviceId: 'midi-in-launchkey', pitch: 61, velocity: 0.9, channel: 1, type: 'noteon' }, cfg)).toBe(false);
    // Wrong device
    expect(matchesButtonMidiNote({ deviceId: 'midi-in-other', pitch: 60, velocity: 0.9, channel: 1, type: 'noteon' }, cfg)).toBe(false);
    // Wrong channel
    expect(matchesButtonMidiNote({ deviceId: 'midi-in-launchkey', pitch: 60, velocity: 0.9, channel: 2, type: 'noteon' }, cfg)).toBe(false);
    // Note-off or zero velocity ignored
    expect(matchesButtonMidiNote({ deviceId: 'midi-in-launchkey', pitch: 60, velocity: 0.9, channel: 1, type: 'noteoff' }, cfg)).toBe(false);
    expect(matchesButtonMidiNote({ deviceId: 'midi-in-launchkey', pitch: 60, velocity: 0, channel: 1, type: 'noteon' }, cfg)).toBe(false);

    // Any device + omni channel (0)
    const anyCfg = createDefaultButtonData();
    expect(matchesButtonMidiNote({ deviceId: 'any-dev-99', pitch: 60, velocity: 0.5, channel: 10, type: 'noteon' }, anyCfg)).toBe(true);
  });

  test('triggers arriving at non-loop nodes toggle enabled/disabled and update proximity beams immediately', () => {
    const engine = new TransportEngine();
    const audioLoop = createRootLoop(0, 0, 0, 'continuous', 'audio');
    const fxNode = createNonLoopNode('fx', 140, 0, 1, { fxType: 'reverb' });
    const masterOut = createNonLoopNode('masterOut', 280, 0, 2);
    const triggerLoop = createRootLoop(0, 220, 3, 'continuous', 'trigger');

    const wires: TriggerConnection[] = [
      { id: 'w-fx', fromLoopId: triggerLoop.id, fromPointIndex: 0, toLoopId: fxNode.id },
      { id: 'w-master', fromLoopId: triggerLoop.id, fromPointIndex: 0, toLoopId: masterOut.id },
    ];

    const merged = mergeTriggerConnections([audioLoop, fxNode, masterOut, triggerLoop], wires);
    expect(merged.length).toBe(2);

    const toggledEvents: Array<{ id: string; enabled: boolean }> = [];
    engine.onNodeEnabledChange = (id, enabled) => toggledEvents.push({ id, enabled });
    engine.setLoops([audioLoop, fxNode, masterOut, triggerLoop]);
    engine.setTriggerConnections(wires);

    // Initially enabled -> beams exist (audio -> fx -> masterOut)
    expect(fxNode.enabled).toBe(true);
    expect(computeProximityBeams([audioLoop, fxNode, masterOut]).length).toBeGreaterThanOrEqual(2);

    // First trigger toggles fxNode & masterOut to disabled
    engine.triggerLoop(fxNode.id);
    expect(fxNode.enabled).toBe(false);
    expect(toggledEvents[toggledEvents.length - 1]).toEqual({ id: fxNode.id, enabled: false });
    // Disabled non-loop node has no proximity beams
    expect(computeProximityBeams([audioLoop, fxNode, masterOut]).some((b) => b.fromId === fxNode.id || b.toId === fxNode.id)).toBe(false);

    // Second trigger toggles fxNode back to enabled and restores beams
    engine.triggerLoop(fxNode.id);
    expect(fxNode.enabled).toBe(true);
    expect(toggledEvents[toggledEvents.length - 1]).toEqual({ id: fxNode.id, enabled: true });
    expect(computeProximityBeams([audioLoop, fxNode, masterOut]).some((b) => b.toId === fxNode.id)).toBe(true);
  });

  test('Button node fires triggers immediately when linked MIDI note is triggered (fan-out to loop & non-loop nodes)', () => {
    const engine = new TransportEngine();
    const btn = createNonLoopNode('button', -180, 0, 0);
    btn.button = {
      midiDeviceId: 'dev-pad-1',
      midiDeviceName: 'Launchpad Mini',
      midiNote: 36,
      midiChannel: 0,
    };
    const targetLoop = createRootLoop(120, -60, 1, 'continuous', 'trigger');
    const targetFx = createNonLoopNode('fx', 120, 120, 2, { fxType: 'delay' });

    const wires: TriggerConnection[] = [
      { id: 'btn-to-loop', fromLoopId: btn.id, fromPointIndex: null, toLoopId: targetLoop.id },
      { id: 'btn-to-fx', fromLoopId: btn.id, fromPointIndex: null, toLoopId: targetFx.id },
    ];

    engine.setLoops([btn, targetLoop, targetFx]);
    engine.setTriggerConnections(wires);

    // Non-matching MIDI note does nothing
    const firedWrong = engine.handleMidiNoteForButtons({
      deviceId: 'dev-pad-1',
      pitch: 37,
      velocity: 1,
      channel: 1,
      type: 'noteon',
    });
    expect(firedWrong).toBe(0);
    expect(targetFx.enabled).toBe(true);
    expect(engine.getRuntime(targetLoop.id).isRootPlaying).toBe(false);

    // Matching MIDI note fires both targets immediately!
    const firedMatch = engine.handleMidiNoteForButtons({
      deviceId: 'dev-pad-1',
      pitch: 36,
      velocity: 0.85,
      channel: 1,
      type: 'noteon',
    });
    expect(firedMatch).toBe(2);
    expect(engine.getRuntime(targetLoop.id).isRootPlaying).toBe(true);
    expect(targetFx.enabled).toBe(false);

    // Disabling the button node itself prevents MIDI triggers until re-enabled
    engine.triggerLoop(btn.id);
    expect(btn.enabled).toBe(false);
    const firedWhileDisabled = engine.handleMidiNoteForButtons({
      deviceId: 'dev-pad-1',
      pitch: 36,
      velocity: 0.85,
      channel: 1,
      type: 'noteon',
    });
    expect(firedWhileDisabled).toBe(0);
    expect(targetFx.enabled).toBe(false);

    // Re-enabling button via trigger restores firing
    engine.triggerLoop(btn.id);
    expect(btn.enabled).toBe(true);
    expect(engine.fireButtonTrigger(btn.id)).toBe(2);
    expect(targetFx.enabled).toBe(true);
  });

  test('YAML round-trip persists button node config, non-loop enabled state, and non-loop trigger wires', () => {
    const canvas = createBlankCanvas('btn-yaml-test', 'Button YAML Test');
    const btn = createNonLoopNode('button', -100, 0, 1);
    btn.button = {
      midiDeviceId: 'midi-keystep',
      midiDeviceName: 'Arturia KeyStep',
      midiNote: 48,
      midiChannel: 3,
    };
    const fx = createNonLoopNode('fx', 140, 0, 2, { fxType: 'filter' });
    fx.enabled = false;
    const loop = canvas.loops[0];

    canvas.loops.push(btn, fx);
    canvas.triggerConnections = [
      { id: 'w1', fromLoopId: btn.id, fromPointIndex: null, toLoopId: fx.id },
      { id: 'w2', fromLoopId: btn.id, fromPointIndex: null, toLoopId: loop.id },
    ];

    const yaml = serializeCanvasToYaml(canvas);
    const restored = deserializeCanvasFromYaml(yaml, canvas.folderName);

    const rBtn = restored.loops.find((l) => l.id === btn.id);
    const rFx = restored.loops.find((l) => l.id === fx.id);
    expect(rBtn?.kind).toBe('button');
    expect(rBtn?.button).toEqual({
      midiDeviceId: 'midi-keystep',
      midiDeviceName: 'Arturia KeyStep',
      midiNote: 48,
      midiChannel: 3,
    });
    expect(rFx?.enabled).toBe(false);
    expect(restored.triggerConnections?.length).toBe(2);
    expect(restored.triggerConnections?.some((w) => w.fromLoopId === btn.id && w.toLoopId === fx.id && w.fromPointIndex === null)).toBe(true);
    expect(restored.triggerConnections?.some((w) => w.fromLoopId === btn.id && w.toLoopId === loop.id && w.fromPointIndex === null)).toBe(true);
  });
});
