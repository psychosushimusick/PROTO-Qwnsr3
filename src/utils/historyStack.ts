export interface HistoryStack<T> {
  past: T[];
  present: T;
  future: T[];
  maxSize: number;
  lastCoalesceKey?: string | null;
  lastPushTime?: number;
}

export function createHistory<T>(initial: T, maxSize = 50): HistoryStack<T> {
  return {
    past: [],
    present: initial,
    future: [],
    maxSize: Math.max(5, maxSize),
    lastCoalesceKey: null,
    lastPushTime: 0,
  };
}

/**
 * Pushes a new state onto the undo/redo stack.
 * When `coalesceKey` matches the previous push within `coalesceWindowMs`,
 * the present state is updated in place so rapid drags/slider tweaks become one undo step.
 */
export function pushHistory<T>(
  stack: HistoryStack<T>,
  next: T,
  options?: { coalesceKey?: string | null; coalesceWindowMs?: number; nowMs?: number },
): HistoryStack<T> {
  const nowMs = options?.nowMs ?? Date.now();
  const key = options?.coalesceKey ?? null;
  const windowMs = options?.coalesceWindowMs ?? 700;

  if (
    key &&
    stack.lastCoalesceKey === key &&
    typeof stack.lastPushTime === 'number' &&
    nowMs - stack.lastPushTime <= windowMs
  ) {
    return {
      ...stack,
      present: next,
      future: [],
      lastCoalesceKey: key,
      lastPushTime: nowMs,
    };
  }

  const nextPast = [...stack.past, stack.present];
  if (nextPast.length > stack.maxSize) {
    nextPast.splice(0, nextPast.length - stack.maxSize);
  }

  return {
    past: nextPast,
    present: next,
    future: [],
    maxSize: stack.maxSize,
    lastCoalesceKey: key,
    lastPushTime: nowMs,
  };
}

export function undoHistory<T>(stack: HistoryStack<T>): HistoryStack<T> {
  if (stack.past.length === 0) return stack;
  const previous = stack.past[stack.past.length - 1];
  const nextPast = stack.past.slice(0, -1);
  return {
    ...stack,
    past: nextPast,
    present: previous,
    future: [stack.present, ...stack.future].slice(0, stack.maxSize),
    lastCoalesceKey: null,
    lastPushTime: 0,
  };
}

export function redoHistory<T>(stack: HistoryStack<T>): HistoryStack<T> {
  if (stack.future.length === 0) return stack;
  const [next, ...restFuture] = stack.future;
  return {
    ...stack,
    past: [...stack.past, stack.present].slice(-stack.maxSize),
    present: next,
    future: restFuture,
    lastCoalesceKey: null,
    lastPushTime: 0,
  };
}

export function resetHistory<T>(stack: HistoryStack<T>, value: T): HistoryStack<T> {
  return createHistory(value, stack.maxSize);
}

export function canUndo<T>(stack: HistoryStack<T>): boolean {
  return stack.past.length > 0;
}

export function canRedo<T>(stack: HistoryStack<T>): boolean {
  return stack.future.length > 0;
}

export interface SelectionReconciliation {
  selectedIds: string[];
  shouldCloseInspector: boolean;
}

/**
 * Reconciles selected node IDs after an undo, redo, or delete mutation changes `loops`.
 * - Removes any selected ID that no longer exists in `nextLoops`.
 * - If previously selected nodes were all removed, clears selection and signals closing/resetting the inspector.
 * - On redo, if selection was empty and nodes re-appeared, re-selects the newly restored node.
 */
export function reconcileSelectionAfterLoopsChange(
  prevLoops: ReadonlyArray<{ id: string }>,
  nextLoops: ReadonlyArray<{ id: string }>,
  prevSelectedIds: ReadonlyArray<string>,
  operation: 'undo' | 'redo' | 'delete',
): SelectionReconciliation {
  const nextIdSet = new Set(nextLoops.map((l) => l.id));
  const surviving = prevSelectedIds.filter((id) => nextIdSet.has(id));

  if (prevSelectedIds.length > 0 && surviving.length === 0) {
    return { selectedIds: [], shouldCloseInspector: true };
  }

  if (operation === 'redo' && prevSelectedIds.length === 0) {
    const prevIdSet = new Set(prevLoops.map((l) => l.id));
    const reAdded = nextLoops.filter((l) => !prevIdSet.has(l.id));
    if (reAdded.length > 0) {
      return {
        selectedIds: [reAdded[reAdded.length - 1].id],
        shouldCloseInspector: false,
      };
    }
  }

  return { selectedIds: surviving, shouldCloseInspector: false };
}
