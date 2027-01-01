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

  // MORE_TESTS
});
