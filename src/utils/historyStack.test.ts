import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  canRedo,
  canUndo,
  createHistory,
  pushHistory,
  reconcileSelectionAfterLoopsChange,
  redoHistory,
  resetHistory,
  undoHistory,
} from './historyStack';

describe('historyStack', () => {
  it('supports push, undo, redo, and clears future on new branch', () => {
    let h = createHistory(1);
    assert.equal(canUndo(h), false);
    assert.equal(canRedo(h), false);

    h = pushHistory(h, 2);
    h = pushHistory(h, 3);
    assert.equal(h.present, 3);
    assert.equal(canUndo(h), true);

    h = undoHistory(h);
    assert.equal(h.present, 2);
    assert.equal(canRedo(h), true);

    h = redoHistory(h);
    assert.equal(h.present, 3);

    h = undoHistory(h);
    h = pushHistory(h, 99);
    assert.equal(h.present, 99);
    assert.equal(canRedo(h), false);
  });

  it('coalesces rapid updates sharing the same coalesceKey', () => {
    let h = createHistory({ v: 0 });
    h = pushHistory(h, { v: 1 }, { coalesceKey: 'slider', nowMs: 1000 });
    h = pushHistory(h, { v: 2 }, { coalesceKey: 'slider', nowMs: 1100 });
    h = pushHistory(h, { v: 3 }, { coalesceKey: 'slider', nowMs: 1200 });
    assert.equal(h.past.length, 1);
    assert.equal(h.present.v, 3);

    h = undoHistory(h);
    assert.equal(h.present.v, 0);
  });

  it('resets stack cleanly', () => {
    let h = createHistory('a');
    h = pushHistory(h, 'b');
    h = resetHistory(h, 'fresh');
    assert.equal(h.present, 'fresh');
    assert.equal(h.past.length, 0);
    assert.equal(h.future.length, 0);
  });

  it('caps history depth at maxSize', () => {
    let h = createHistory(0);
    for (let i = 1; i <= 80; i++) {
      h = pushHistory(h, i);
    }
    assert.ok(h.past.length <= 50, `Expected <= 50, got ${h.past.length}`);
    assert.equal(h.present, 80);
  });

  it('invalidates selection and signals inspector close when undo/redo/delete removes selected node', () => {
    const base = [{ id: 'root-1' }];
    const withMidi = [{ id: 'root-1' }, { id: 'midi-1' }];

    // Undo removing newly added & selected MIDI child clears selection and closes inspector
    const onUndo = reconcileSelectionAfterLoopsChange(withMidi, base, ['midi-1'], 'undo');
    assert.deepEqual(onUndo.selectedIds, []);
    assert.equal(onUndo.shouldCloseInspector, true);

    // Redo bringing the MIDI child back selects the restored node
    const onRedoAdd = reconcileSelectionAfterLoopsChange(base, withMidi, onUndo.selectedIds, 'redo');
    assert.deepEqual(onRedoAdd.selectedIds, ['midi-1']);
    assert.equal(onRedoAdd.shouldCloseInspector, false);

    // Deleting selected node clears selection and signals inspector close
    const onDelete = reconcileSelectionAfterLoopsChange(withMidi, base, ['midi-1'], 'delete');
    assert.deepEqual(onDelete.selectedIds, []);
    assert.equal(onDelete.shouldCloseInspector, true);

    // Deleting one node out of multi-selection preserves surviving node
    const onPartial = reconcileSelectionAfterLoopsChange(withMidi, base, ['root-1', 'midi-1'], 'delete');
    assert.deepEqual(onPartial.selectedIds, ['root-1']);
    assert.equal(onPartial.shouldCloseInspector, false);
  });
});
