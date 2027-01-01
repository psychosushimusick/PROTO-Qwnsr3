import { describe, expect, it } from 'bun:test';
import {
  canConnectSignalNodes,
  computeChannelMatrixGains,
  computeProximityBeams,
  computeSpatialStereoRouting,
} from './proximityMath';
import {
  createNonLoopNode,
  createRootLoop,
  mergeTriggerConnections,
} from './loopMath';
import {
  deserializeCanvasFromYaml,
  serializeCanvasToYaml,
} from './canvasYaml';
import {
  createAudioEdgeDetectorState,
  evaluateAudioThresholdCrossing,
  matchesMidiTriggerFilter,
  getEqBandFilterSpec,
  normalizeSignalToTriggerData,
} from '../engine/signalToTrigger';
import {
  createTouchGestureState,
  onTouchPointerDown,
  onTouchPointerMove,
  onTouchPointerUpOrCancel,
} from './touchGestures';
import { TransportEngine } from '../engine/transportEngine';
import type { LoopNode, StudioCanvas, TriggerConnection } from '../types/loop';

describe('PR #3 Spatial Loop & Signal Interaction Redesign', () => {
  it('enforces hardware audio directionality (audioInput output-only, masterOut input-only)', () => {
    const audioLoop = createRootLoop(0, 0, 0, 'continuous', 'audio');
    const audioIn = createNonLoopNode('audioInput', -140, 0, 1);
    const masterOut = createNonLoopNode('masterOut', 140, 0, 2);

    // Allowed directions
    expect(canConnectSignalNodes(audioIn, audioLoop).allowed).toBe(true);
    expect(canConnectSignalNodes(audioLoop, masterOut).allowed).toBe(true);
    expect(canConnectSignalNodes(audioIn, masterOut).allowed).toBe(true);

    // Forbidden reverse directions
    expect(canConnectSignalNodes(audioLoop, audioIn).allowed).toBe(false);
    expect(canConnectSignalNodes(masterOut, audioLoop).allowed).toBe(false);
    expect(canConnectSignalNodes(masterOut, audioIn).allowed).toBe(false);

    // Verify computeProximityBeams never emits reverse beams
    const beams = computeProximityBeams([audioIn, audioLoop, masterOut]);
    expect(beams.some((b) => b.toId === audioIn.id)).toBe(false);
    expect(beams.some((b) => b.fromId === masterOut.id)).toBe(false);
    expect(beams.some((b) => b.fromId === audioLoop.id && b.toId === masterOut.id)).toBe(true);
  });

  it('maps stereo 4-quadrant spatial routing and duplicates mono-to-stereo on centre-axis snap', () => {
    const monoSrc: LoopNode = {
      ...createRootLoop(-140, 0, 0, 'continuous', 'audio'),
      ioChannels: 'mono',
    };
    const stereoDst: LoopNode = {
      ...createNonLoopNode('masterOut', 100, 0, 1),
      ioChannels: 'stereo',
    };

    // Centre-aligned mono -> stereo: snaps to centre axis and duplicates to both L & R
    const centreRouting = computeSpatialStereoRouting(monoSrc, stereoDst);
    expect(centreRouting.snappedToCentre).toBe(true);
    expect(centreRouting.targetSelection).toBe('both');
    const centreGains = computeChannelMatrixGains(centreRouting, 1.0);
    expect(centreGains[0]).toBeGreaterThan(0.9); // L->L
    expect(centreGains[1]).toBeGreaterThan(0.9); // L->R

    // Upper positioning -> upper channel (ch1 / Left)
    const upperSrc: LoopNode = { ...monoSrc, y: -60 };
    const upperRouting = computeSpatialStereoRouting(upperSrc, stereoDst);
    expect(upperRouting.snappedToCentre).toBe(false);
    expect(upperRouting.targetSelection).toBe('ch1');
    const upperGains = computeChannelMatrixGains(upperRouting, 1.0);
    expect(upperGains[0]).toBeGreaterThan(0.9);
    expect(upperGains[1]).toBe(0);

    // Lower positioning -> lower channel (ch2 / Right)
    const lowerSrc: LoopNode = { ...monoSrc, y: 60 };
    const lowerRouting = computeSpatialStereoRouting(lowerSrc, stereoDst);
    expect(lowerRouting.snappedToCentre).toBe(false);
    expect(lowerRouting.targetSelection).toBe('ch2');
    const lowerGains = computeChannelMatrixGains(lowerRouting, 1.0);
    expect(lowerGains[0]).toBe(0);
    expect(lowerGains[1]).toBeGreaterThan(0.9);
  });

  it('supports stereo-to-stereo output channel selection (upper vs lower vs centre)', () => {
    const stereoSrc: LoopNode = {
      ...createRootLoop(-140, 0, 0, 'continuous', 'audio'),
      ioChannels: 'stereo',
    };
    const stereoDst: LoopNode = {
      ...createNonLoopNode('masterOut', 100, 0, 1),
      ioChannels: 'stereo',
    };

    const aligned = computeSpatialStereoRouting(stereoSrc, stereoDst);
    expect(aligned.snappedToCentre).toBe(true);
    expect(aligned.matrix).toEqual([1, 0, 0, 1]);

    const upperDst: LoopNode = { ...stereoDst, y: -65 };
    const upperRoute = computeSpatialStereoRouting(stereoSrc, upperDst);
    expect(upperRoute.sourceSelection).toBe('ch1');
  });

  it('supports universal trigger fan-out, fan-in, and unrelated loop connections deterministically', () => {
    const engine = new TransportEngine();
    const rootA = createRootLoop(-200, 0, 0, 'continuous', 'trigger');
    const rootB = createRootLoop(0, -160, 1, 'continuous', 'trigger');
    const target1 = createRootLoop(200, -80, 2, 'continuous', 'empty');
    const target2 = createRootLoop(200, 80, 3, 'continuous', 'empty');

    const connections: TriggerConnection[] = [
      // Fan-out from rootA point 0 to both target1 and target2
      { id: 'w1', fromLoopId: rootA.id, fromPointIndex: 0, toLoopId: target1.id },
      { id: 'w2', fromLoopId: rootA.id, fromPointIndex: 0, toLoopId: target2.id },
      // Fan-in: rootB point 0 also triggers target1
      { id: 'w3', fromLoopId: rootB.id, fromPointIndex: 0, toLoopId: target1.id },
    ];

    engine.setLoops([rootA, rootB, target1, target2]);
    engine.setTriggerConnections(connections);

    // Fire rootA point 0 -> both target1 and target2 must start
    const merged = mergeTriggerConnections([rootA, rootB, target1, target2], connections);
    expect(merged.length).toBe(3);

    // Start rootA -> fires point 0 immediately to fan-out targets
    engine.startRoot(rootA.id);
    expect(engine.getRuntime(target1.id).isRootPlaying).toBe(true);
    expect(engine.getRuntime(target2.id).isRootPlaying).toBe(true);
  });

  it('detects Signal-to-Trigger rising, falling, and both audio threshold crossings with hysteresis and debounce', () => {
    const risingCfg = normalizeSignalToTriggerData({
      thresholdDb: -18,
      crossingMode: 'rising',
      hysteresisDb: 3,
      debounceMs: 50,
    });
    const st = createAudioEdgeDetectorState();

    // Below threshold -> no trigger
    expect(evaluateAudioThresholdCrossing(st, -30, risingCfg, 0)).toBe(false);
    // Crosses above -18 dB -> fires!
    expect(evaluateAudioThresholdCrossing(st, -12, risingCfg, 100)).toBe(true);
    // Stays above -> no chatter
    expect(evaluateAudioThresholdCrossing(st, -10, risingCfg, 120)).toBe(false);
    // Drops only to -19 dB (within 3 dB hysteresis band -21 dB) -> still high, does not re-arm
    expect(evaluateAudioThresholdCrossing(st, -19, risingCfg, 200)).toBe(false);
    expect(evaluateAudioThresholdCrossing(st, -12, risingCfg, 260)).toBe(false);
    // Drops below -21 dB -> re-arms, then rises again after debounce -> fires!
    expect(evaluateAudioThresholdCrossing(st, -25, risingCfg, 300)).toBe(false);
    expect(evaluateAudioThresholdCrossing(st, -14, risingCfg, 400)).toBe(true);

    // Falling crossing test
    const fallingCfg = normalizeSignalToTriggerData({
      thresholdDb: -20,
      crossingMode: 'falling',
      hysteresisDb: 2,
      debounceMs: 40,
    });
    const stFall = createAudioEdgeDetectorState();
    expect(evaluateAudioThresholdCrossing(stFall, -10, fallingCfg, 0)).toBe(false);
    expect(evaluateAudioThresholdCrossing(stFall, -25, fallingCfg, 100)).toBe(true);

    // Both directions test
    const bothCfg = normalizeSignalToTriggerData({
      thresholdDb: -20,
      crossingMode: 'both',
      hysteresisDb: 2,
      debounceMs: 30,
    });
    const stBoth = createAudioEdgeDetectorState();
    expect(evaluateAudioThresholdCrossing(stBoth, -30, bothCfg, 0)).toBe(false);
    expect(evaluateAudioThresholdCrossing(stBoth, -10, bothCfg, 50)).toBe(true);
    expect(evaluateAudioThresholdCrossing(stBoth, -30, bothCfg, 120)).toBe(true);
  });

  it('produces valid sidechain BiquadFilter specs for frequency-selective EQ bands', () => {
    expect(getEqBandFilterSpec(normalizeSignalToTriggerData({ eqBand: 'full' })).bypass).toBe(true);
    expect(getEqBandFilterSpec(normalizeSignalToTriggerData({ eqBand: 'low', eqFrequencyHz: 180 }))?.type).toBe('lowpass');
    expect(getEqBandFilterSpec(normalizeSignalToTriggerData({ eqBand: 'high', eqFrequencyHz: 4000 }))?.type).toBe('highpass');
    expect(getEqBandFilterSpec(normalizeSignalToTriggerData({ eqBand: 'mid', eqFrequencyHz: 1200, eqQ: 2.0 }))?.type).toBe('bandpass');
    expect(getEqBandFilterSpec(normalizeSignalToTriggerData({ eqBand: 'bandpass', eqFrequencyHz: 600, eqQ: 3.5 }))?.type).toBe('bandpass');
  });

  it('filters MIDI note-on events by all, single note, note range, and velocity while preserving pass-through', () => {
    const allCfg = normalizeSignalToTriggerData({ midiNoteMode: 'all', midiVelocityMin: 1, midiVelocityMax: 127 });
    expect(matchesMidiTriggerFilter(60, 100, allCfg)).toBe(true);
    expect(matchesMidiTriggerFilter(60, 0, allCfg)).toBe(false); // note-off velocity 0

    const singleCfg = normalizeSignalToTriggerData({ midiNoteMode: 'note', midiNote: 60, midiVelocityMin: 50, midiVelocityMax: 110 });
    expect(matchesMidiTriggerFilter(60, 80, singleCfg)).toBe(true);
    expect(matchesMidiTriggerFilter(62, 80, singleCfg)).toBe(false);
    expect(matchesMidiTriggerFilter(60, 30, singleCfg)).toBe(false);

    const rangeCfg = normalizeSignalToTriggerData({ midiNoteMode: 'range', midiNoteMin: 48, midiNoteMax: 72, midiVelocityMin: 20, midiVelocityMax: 127 });
    expect(matchesMidiTriggerFilter(60, 90, rangeCfg)).toBe(true);
    expect(matchesMidiTriggerFilter(36, 90, rangeCfg)).toBe(false);
    expect(matchesMidiTriggerFilter(84, 90, rangeCfg)).toBe(false);
  });

  it('fires Signal-to-Trigger fan-out in TransportEngine from audio threshold and MIDI note-on', () => {
    const engine = new TransportEngine();
    const s2t = createNonLoopNode('signalToTrigger', 0, 0, 0);
    const loop1 = createRootLoop(180, -60, 1, 'continuous', 'empty');
    const loop2 = createRootLoop(180, 60, 2, 'continuous', 'empty');
    const wires: TriggerConnection[] = [
      { id: 's1', fromLoopId: s2t.id, fromPointIndex: null, toLoopId: loop1.id },
      { id: 's2', fromLoopId: s2t.id, fromPointIndex: null, toLoopId: loop2.id },
    ];
    engine.setLoops([s2t, loop1, loop2]);
    engine.setTriggerConnections(wires);

    // Feed audio below then above threshold
    expect(engine.feedSignalToTriggerAudioDb(s2t.id, -40, 0)).toBe(false);
    expect(engine.feedSignalToTriggerAudioDb(s2t.id, -6, 100)).toBe(true);
    expect(engine.getRuntime(loop1.id).isRootPlaying).toBe(true);
    expect(engine.getRuntime(loop2.id).isRootPlaying).toBe(true);
  });

  it('persists triggerConnections, ioChannels, and signalToTrigger in YAML with backwards compatibility', () => {
    const root = { ...createRootLoop(0, 0, 0, 'continuous', 'audio'), ioChannels: 'stereo' as const };
    const s2t = createNonLoopNode('signalToTrigger', 180, 0, 1);
    const target = createRootLoop(360, 0, 2, 'continuous', 'empty');
    const canvas: StudioCanvas = {
      id: 'c-test',
      folderName: 'c-test',
      name: 'Spatial Test',
      bpm: 120,
      masterVolume: 0.9,
      loops: [root, s2t, target],
      triggerConnections: [
        { id: 't1', fromLoopId: s2t.id, fromPointIndex: null, toLoopId: target.id },
      ],
      createdAt: 1000,
      updatedAt: 2000,
    };

    const yaml = serializeCanvasToYaml(canvas);
    const loaded = deserializeCanvasFromYaml(yaml, 'c-test');

    expect(loaded.loops.length).toBe(3);
    expect(loaded.loops.find((l) => l.id === root.id)?.ioChannels).toBe('stereo');
    expect(loaded.loops.find((l) => l.id === s2t.id)?.kind).toBe('signalToTrigger');
    expect(loaded.loops.find((l) => l.id === s2t.id)?.signalToTrigger?.thresholdDb).toBe(-18);
    expect(loaded.triggerConnections?.length).toBe(1);
    expect(loaded.triggerConnections?.[0]?.toLoopId).toBe(target.id);
  });

  it('arbitrates touch gestures: 1-finger box select, 2-finger pan/pinch, and 2-finger tap', () => {
    const st = createTouchGestureState();

    // 1-finger drag -> box selection
    const d1 = onTouchPointerDown(st, 1, 100, 100, 0, true);
    expect(d1.type).toBe('box-start');
    const m1 = onTouchPointerMove(st, 1, 220, 210);
    expect(m1.type).toBe('box-update');
    const u1 = onTouchPointerUpOrCancel(st, 1, 150);
    expect(u1.type).toBe('box-end');

    // 2-finger pan & pinch
    onTouchPointerDown(st, 10, 100, 100, 1000, true);
    const d2 = onTouchPointerDown(st, 11, 200, 100, 1010, true);
    expect(d2.type).toBe('box-cancel');
    const pan = onTouchPointerMove(st, 10, 140, 120);
    expect(pan.type).toBe('pan-zoom');
    onTouchPointerUpOrCancel(st, 10, 1200);
    onTouchPointerUpOrCancel(st, 11, 1210);

    // 2-finger quick tap -> context menu
    onTouchPointerDown(st, 20, 300, 300, 2000, true);
    onTouchPointerDown(st, 21, 340, 300, 2010, true);
    onTouchPointerUpOrCancel(st, 20, 2080);
    const tap = onTouchPointerUpOrCancel(st, 21, 2090);
    expect(tap.type).toBe('two-finger-tap');
  });
});
