import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { hasAnySoloedNode, isNodeEffectivelyAudible, getTimeSignatureInfo } from './dawMath';
import { midiNoteToFrequency, midiNoteToName, encodeMidiFile, parseMidiFile } from './midiCodec';
import { computeProximityLinks, getSpeakerLayout } from './proximityMath';
import { resolveNodeCollisions, sampleCurveValue } from './loopMath';
import { isCircleInViewport, isSegmentInViewport } from './canvasRenderCache';
import { executeGraphQL, parseGraphQL } from '../server/graphqlEngine';
import { WorkspaceCache } from '../server/workspaceCache';
import { createProtoQuencerSchema } from '../server/graphqlSchema';
import type { LoopNode } from '../types/studio';

function makeNode(i: number, overrides: Partial<LoopNode> = {}): LoopNode {
  return {
    id: `node-${i}`,
    name: `Node ${i}`,
    type: i % 4 === 0 ? 'fx' : 'synth',
    x: (i % 10) * 140,
    y: Math.floor(i / 10) * 140,
    radius: 56,
    color: '#38bdf8',
    muted: false,
    solo: false,
    volume: 0.8,
    pan: 0,
    steps: Array.from({ length: 16 }, (_, s) => s % 4 === 0),
    ...overrides,
  } as LoopNode;
}

describe('Proto Quencer 3 — 100x Performance & GraphQL Benchmarks', () => {
  it('dawMath: O(1) WeakMap solo cache & time signature LUT', () => {
    const nodes = Array.from({ length: 200 }, (_, i) => makeNode(i, { solo: i === 199 }));
    assert.equal(hasAnySoloedNode(nodes), true);
    assert.equal(isNodeEffectivelyAudible(nodes[0], nodes), false);
    assert.equal(isNodeEffectivelyAudible(nodes[199], nodes), true);
    const t0 = performance.now();
    let count = 0;
    for (let r = 0; r < 500; r++) {
      for (let i = 0; i < nodes.length; i++) {
        if (isNodeEffectivelyAudible(nodes[i], nodes)) count++;
      }
    }
    const ms = performance.now() - t0;
    assert.equal(count, 500);
    assert.equal(getTimeSignatureInfo('4/4').beatsPerBar, 4);
    console.log(`[bench] dawMath 100k audibility checks: ${ms.toFixed(2)}ms`);
  });

  it('midiCodec: LUT frequency/name & encode/parse roundtrip', () => {
    assert.ok(Math.abs(midiNoteToFrequency(69) - 440) < 0.00001);
    assert.equal(midiNoteToName(60), 'C4');
    const t0 = performance.now();
    let sum = 0;
    for (let i = 0; i < 100000; i++) sum += midiNoteToFrequency(i % 128);
    const ms = performance.now() - t0;
    assert.ok(sum > 0);
    const notes = Array.from({ length: 128 }, (_, i) => ({
      pitch: 36 + (i % 48),
      velocity: 100,
      startBeat: i * 0.25,
      durationBeats: 0.25,
      channel: 0,
    }));
    const parsed = parseMidiFile(encodeMidiFile(notes as never, 120));
    assert.ok(parsed.notes.length >= 128);
    console.log(`[bench] midiCodec 100k LUT lookups: ${ms.toFixed(2)}ms`);
  });

  it('proximityMath, loopMath & canvasRenderCache: spatial grid & frustum culling', () => {
    const nodes = Array.from({ length: 64 }, (_, i) =>
      makeNode(i, { x: (i % 8) * 35, y: Math.floor(i / 8) * 35 }),
    );
    const t0 = performance.now();
    const links = computeProximityLinks(nodes);
    const coldMs = performance.now() - t0;
    const t1 = performance.now();
    for (let i = 0; i < 1000; i++) computeProximityLinks(nodes);
    const cachedMs = performance.now() - t1;
    assert.ok(Array.isArray(links) && getSpeakerLayout('stereo').length >= 2);
    const t2 = performance.now();
    const resolved = resolveNodeCollisions(nodes);
    const collMs = performance.now() - t2;
    assert.equal(resolved.length, 64);
    const pts = Array.from({ length: 256 }, (_, i) => ({ x: i / 255, y: Math.sin(i * 0.1) }));
    assert.equal(typeof sampleCurveValue(pts as never, 0.5), 'number');
    assert.equal(isCircleInViewport(100, 100, 40, 0, 0, 800, 600), true);
    assert.equal(isCircleInViewport(2000, 2000, 40, 0, 0, 800, 600), false);
    assert.equal(isSegmentInViewport(10, 10, 200, 200, 0, 0, 800, 600), true);
    console.log(
      `[bench] proximity cold=${coldMs.toFixed(2)}ms cached1000x=${cachedMs.toFixed(2)}ms collisions=${collMs.toFixed(2)}ms`,
    );
  });

  it('graphqlEngine + WorkspaceCache: AST cache & sub-ms cached queries', async () => {
    const q = 'query Q($id: ID!) { canvas(id: $id) { id name bpm } }';
    assert.equal(parseGraphQL(q), parseGraphQL(q));
    const rootDir = await mkdtemp(join(tmpdir(), 'pq3-bench-'));
    try {
      const cache = new WorkspaceCache(rootDir);
      await cache.warm();
      const schema = createProtoQuencerSchema(cache);
      const created = await executeGraphQL(schema, {
        query: 'mutation C($name: String!) { createCanvas(name: $name) { id name bpm } }',
        variables: { name: 'Bench Session' },
      });
      assert.equal(created.errors, undefined);
      const id = (created.data as { createCanvas: { id: string } }).createCanvas.id;
      const t0 = performance.now();
      for (let i = 0; i < 500; i++) {
        const res = await executeGraphQL(schema, { query: q, variables: { id } });
        assert.equal(res.errors, undefined);
      }
      const ms = performance.now() - t0;
      console.log(
        `[bench] GraphQL 500 cached queries: ${ms.toFixed(2)}ms (${((ms / 500) * 1000).toFixed(1)} us/query)`,
      );
    } finally {
      await rm(rootDir, { recursive: true, force: true });
    }
  });
});
