import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CHILD_SCALE_RATIO,
  MAX_DIVISIONS,
  ROOT_LOOP_ID,
  cameraToFocusLoop,
  clampDivisions,
  clampDurationBeats,
  collectSubtreeIds,
  createChildLoop,
  createRootLoop,
  createShowArchitectureLoops,
  createStarterLoops,
  didCrossPhase,
  formatDurationCompact,
  formatZoomPercent,
  getAncestorChain,
  getLoopDepth,
  getNearestPointIndex,
  getPointAngle,
  getPointWorldPosition,
  getRootLoops,
  noteToFrequency,
  resizeLoopPoints,
  screenToWorld,
  worldToScreen,
  zoomAtScreenPoint,
} from './loopMath';

test('point 0 sits at 12 oclock and point 2 sits at 3 oclock', () => {
  const loop = { x: 0, y: 0, radius: 100, numPoints: 8 };
  const p0 = getPointWorldPosition(loop, 0);
  const p2 = getPointWorldPosition(loop, 2);
  assert.ok(Math.abs(p0.x) < 1e-6);
  assert.ok(Math.abs(p0.y + 100) < 1e-6);
  assert.ok(Math.abs(p2.x - 100) < 1e-6);
  assert.ok(Math.abs(p2.y) < 1e-6);
});

test('supports up to 128 circumference divisions and exact angle snapping', () => {
  assert.equal(clampDivisions(128), 128);
  assert.equal(clampDivisions(256), MAX_DIVISIONS);
  assert.equal(clampDivisions(0), 1);

  const root = createRootLoop(0, 0, 0, 'continuous', 'HiRes', true);
  const res128 = resizeLoopPoints(root, 128);
  assert.equal(res128.numPoints, 128);
  assert.equal(res128.activePoints.length, 128);
  // Original active steps 0 and 4 map proportionally to 0 and 64
  assert.equal(res128.activePoints[0], true);
  assert.equal(res128.activePoints[64], true);

  // Angle for subdivision 37 snaps straight back to 37
  const a37 = getPointAngle(37, 128);
  assert.equal(getNearestPointIndex(a37, 128), 37);
});

test('arbitrary loop duration beats clamp and format cleanly', () => {
  assert.equal(clampDurationBeats(3.5), 3.5);
  assert.equal(clampDurationBeats(17), 17);
  assert.equal(clampDurationBeats(0.25), 0.25);
  assert.equal(formatDurationCompact(8), '2 bars');
  assert.equal(formatDurationCompact(3.5), '3.5 beats');
  assert.equal(formatDurationCompact(1), '1 beat');
});

test('zoom-to-cursor preserves the exact world coordinate under the pointer even at deep zoom', () => {
  const cam = { x: 12, y: -8, zoom: 50000 };
  const vw = 1200;
  const vh = 800;
  const sx = 415;
  const sy = 260;

  const before = screenToWorld(sx, sy, cam, vw, vh);
  const zoomed = zoomAtScreenPoint(cam, sx, sy, 2.5, vw, vh);
  const after = screenToWorld(sx, sy, zoomed, vw, vh);

  assert.equal(zoomed.zoom, 125000);
  assert.ok(Math.abs(before.x - after.x) < 1e-9);
  assert.ok(Math.abs(before.y - after.y) < 1e-9);
});

test('worldToScreen and screenToWorld round-trip accurately', () => {
  const cam = { x: 42.5, y: -17.25, zoom: 1200 };
  const s = worldToScreen(42.8, -17.0, cam, 1440, 900);
  const w = screenToWorld(s.x, s.y, cam, 1440, 900);
  assert.ok(Math.abs(w.x - 42.8) < 1e-9);
  assert.ok(Math.abs(w.y + 17.0) < 1e-9);
});

test('didCrossPhase handles normal progression and wrap-around cleanly', () => {
  assert.equal(didCrossPhase(0.2, 0.3, 0.25, false), true);
  assert.equal(didCrossPhase(0.2, 0.3, 0.5, false), false);
  assert.equal(didCrossPhase(0.95, 0.05, 0.0, true), true);
  assert.equal(didCrossPhase(0.95, 0.05, 0.98, true), true);
  assert.equal(didCrossPhase(0.95, 0.05, 0.5, true), false);
});

test('show architecture contains multiple independent roots and recursive waiting hierarchy', () => {
  const showLoops = createShowArchitectureLoops();
  const roots = getRootLoops(showLoops);
  assert.equal(roots.length, 2);
  assert.equal(roots[0].mode, 'waiting');
  assert.equal(roots[1].mode, 'continuous');
  assert.equal(getLoopDepth(showLoops, 'part-hat'), 3);
});

test('recursive child loop inherits proportional radius and forms proper tree ancestry', () => {
  const starter = createStarterLoops();
  const root = starter[0];
  const child = createChildLoop(root, 4, 0, 260, 4, 'test-child', 'waiting');
  const grandChild = createChildLoop(child, 2, 100, 260, 5, 'test-grand', 'continuous');

  assert.equal(child.parentId, ROOT_LOOP_ID);
  assert.equal(child.mode, 'waiting');
  assert.equal(child.parentPointIndex, 4);
  assert.ok(Math.abs(child.radius - root.radius * CHILD_SCALE_RATIO) < 1e-9);
  assert.ok(Math.abs(grandChild.radius - child.radius * CHILD_SCALE_RATIO) < 1e-9);

  const all = [...starter, child, grandChild];
  assert.equal(getLoopDepth(all, ROOT_LOOP_ID), 0);
  assert.equal(getLoopDepth(all, child.id), 1);
  assert.equal(getLoopDepth(all, grandChild.id), 2);
  assert.deepEqual(
    getAncestorChain(all, grandChild.id).map((l) => l.id),
    [ROOT_LOOP_ID, child.id, grandChild.id],
  );

  const subtree = collectSubtreeIds(all, child.id);
  assert.deepEqual([...subtree].sort(), [child.id, grandChild.id].sort());
});

test('cameraToFocusLoop zooms deeply enough to view nested grandchild loops clearly', () => {
  const starter = createStarterLoops();
  const grandChild = starter[3];
  const focus = cameraToFocusLoop(grandChild, 1200, 800);
  assert.equal(focus.x, grandChild.x);
  assert.equal(focus.y, grandChild.y);
  assert.ok(focus.zoom > 5);
});

test('formatZoomPercent formats extreme zoom levels clearly', () => {
  assert.equal(formatZoomPercent(1), '100%');
  assert.equal(formatZoomPercent(25), '2,500%');
  assert.equal(formatZoomPercent(250), '25.0K%');
  assert.equal(formatZoomPercent(25000), '2.5M%');
});

test('noteToFrequency returns accurate concert pitch frequencies', () => {
  assert.ok(Math.abs(noteToFrequency('A4') - 440) < 0.01);
  assert.ok(Math.abs(noteToFrequency('A3') - 220) < 0.01);
  assert.ok(Math.abs(noteToFrequency('C4') - 261.63) < 0.05);
});
