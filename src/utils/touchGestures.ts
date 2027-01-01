/**
 * Pure touch-only gesture arbitration state machine for LoopCanvas.
 * Mouse controls are never routed through this module.
 *
 * Mapping:
 * - 1-finger drag on empty canvas -> box selection
 * - 2-finger parallel drag -> canvas pan
 * - 2-finger pinch -> zoom around midpoint
 * - 2-finger quick tap (short duration, small travel) -> context menu (right-click equivalent)
 */

export interface TouchPoint {
  pointerId: number;
  clientX: number;
  clientY: number;
  startX: number;
  startY: number;
  downAt: number;
}

export type TouchGestureMode = 'idle' | 'one-finger-box' | 'two-finger-nav';

export interface TouchGestureState {
  pointers: Map<number, TouchPoint>;
  mode: TouchGestureMode;
  twoFingerStartAt: number;
  twoFingerMaxMove: number;
  twoFingerStartDist: number;
  lastMidX: number;
  lastMidY: number;
  lastDist: number;
  boxStartX: number;
  boxStartY: number;
  boxCurrentX: number;
  boxCurrentY: number;
  twoTapEligible: boolean;
}

export type TouchGestureAction =
  | { type: 'none' }
  | { type: 'box-start'; x: number; y: number }
  | { type: 'box-update'; startX: number; startY: number; currentX: number; currentY: number }
  | { type: 'box-end'; startX: number; startY: number; currentX: number; currentY: number; movedEnough: boolean }
  | { type: 'box-cancel' }
  | { type: 'pan-zoom'; dx: number; dy: number; scaleFactor: number; midX: number; midY: number }
  | { type: 'two-finger-tap'; clientX: number; clientY: number };

const TWO_TAP_MAX_DURATION_MS = 320;
const TWO_TAP_MAX_TRAVEL_PX = 18;
const BOX_MIN_DRAG_PX = 6;

export function createTouchGestureState(): TouchGestureState {
  return {
    pointers: new Map(),
    mode: 'idle',
    twoFingerStartAt: 0,
    twoFingerMaxMove: 0,
    twoFingerStartDist: 0,
    lastMidX: 0,
    lastMidY: 0,
    lastDist: 0,
    boxStartX: 0,
    boxStartY: 0,
    boxCurrentX: 0,
    boxCurrentY: 0,
    twoTapEligible: false,
  };
}

function twoFingerMetrics(pointers: Map<number, TouchPoint>) {
  const arr = Array.from(pointers.values());
  const a = arr[0];
  const b = arr[1];
  const midX = (a.clientX + b.clientX) * 0.5;
  const midY = (a.clientY + b.clientY) * 0.5;
  const dist = Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY);
  return { midX, midY, dist };
}

export function onTouchPointerDown(
  state: TouchGestureState,
  pointerId: number,
  clientX: number,
  clientY: number,
  nowMs: number,
  startedOnEmptyCanvas: boolean,
): TouchGestureAction {
  state.pointers.set(pointerId, {
    pointerId,
    clientX,
    clientY,
    startX: clientX,
    startY: clientY,
    downAt: nowMs,
  });

  if (state.pointers.size === 1) {
    if (startedOnEmptyCanvas) {
      state.mode = 'one-finger-box';
      state.boxStartX = clientX;
      state.boxStartY = clientY;
      state.boxCurrentX = clientX;
      state.boxCurrentY = clientY;
      return { type: 'box-start', x: clientX, y: clientY };
    }
    state.mode = 'idle';
    return { type: 'none' };
  }

  if (state.pointers.size === 2) {
    const wasBox = state.mode === 'one-finger-box';
    const { midX, midY, dist } = twoFingerMetrics(state.pointers);
    state.mode = 'two-finger-nav';
    state.twoFingerStartAt = nowMs;
    state.twoFingerMaxMove = 0;
    state.twoFingerStartDist = dist;
    state.lastMidX = midX;
    state.lastMidY = midY;
    state.lastDist = dist;
    state.twoTapEligible = true;
    return wasBox ? { type: 'box-cancel' } : { type: 'none' };
  }

  state.twoTapEligible = false;
  return { type: 'none' };
}

export function onTouchPointerMove(
  state: TouchGestureState,
  pointerId: number,
  clientX: number,
  clientY: number,
): TouchGestureAction {
  const pt = state.pointers.get(pointerId);
  if (!pt) return { type: 'none' };
  pt.clientX = clientX;
  pt.clientY = clientY;

  if (state.mode === 'one-finger-box' && state.pointers.size === 1) {
    state.boxCurrentX = clientX;
    state.boxCurrentY = clientY;
    return {
      type: 'box-update',
      startX: state.boxStartX,
      startY: state.boxStartY,
      currentX: state.boxCurrentX,
      currentY: state.boxCurrentY,
    };
  }

  if (state.mode === 'two-finger-nav' && state.pointers.size >= 2) {
    const { midX, midY, dist } = twoFingerMetrics(state.pointers);
    const dx = midX - state.lastMidX;
    const dy = midY - state.lastMidY;
    const scaleFactor = state.lastDist > 4 && dist > 4 ? dist / state.lastDist : 1;

    const travel = Math.max(
      Math.hypot(pt.clientX - pt.startX, pt.clientY - pt.startY),
      Math.abs(dist - state.twoFingerStartDist),
    );
    if (travel > state.twoFingerMaxMove) state.twoFingerMaxMove = travel;
    if (state.twoFingerMaxMove > TWO_TAP_MAX_TRAVEL_PX) {
      state.twoTapEligible = false;
    }

    state.lastMidX = midX;
    state.lastMidY = midY;
    state.lastDist = dist;

    return { type: 'pan-zoom', dx, dy, scaleFactor, midX, midY };
  }

  return { type: 'none' };
}

export function onTouchPointerUpOrCancel(
  state: TouchGestureState,
  pointerId: number,
  nowMs: number,
  cancelled: boolean,
): TouchGestureAction {
  const prevMode = state.mode;
  const tapMidX = state.lastMidX;
  const tapMidY = state.lastMidY;
  const wasTwoTapEligible = state.twoTapEligible;
  const twoFingerElapsed = nowMs - state.twoFingerStartAt;

  state.pointers.delete(pointerId);

  if (prevMode === 'one-finger-box' && state.pointers.size === 0) {
    state.mode = 'idle';
    if (cancelled) return { type: 'box-cancel' };
    const dist = Math.hypot(state.boxCurrentX - state.boxStartX, state.boxCurrentY - state.boxStartY);
    return {
      type: 'box-end',
      startX: state.boxStartX,
      startY: state.boxStartY,
      currentX: state.boxCurrentX,
      currentY: state.boxCurrentY,
      movedEnough: dist >= BOX_MIN_DRAG_PX,
    };
  }

  if (prevMode === 'two-finger-nav') {
    if (state.pointers.size === 0) {
      state.mode = 'idle';
      state.twoTapEligible = false;
      if (
        !cancelled &&
        wasTwoTapEligible &&
        twoFingerElapsed <= TWO_TAP_MAX_DURATION_MS &&
        state.twoFingerMaxMove <= TWO_TAP_MAX_TRAVEL_PX
      ) {
        return { type: 'two-finger-tap', clientX: tapMidX, clientY: tapMidY };
      }
    }
    return { type: 'none' };
  }

  if (state.pointers.size === 0) {
    state.mode = 'idle';
    state.twoTapEligible = false;
  }
  return { type: 'none' };
}

export function resetTouchGestureState(state: TouchGestureState): void {
  state.pointers.clear();
  state.mode = 'idle';
  state.twoTapEligible = false;
  state.twoFingerMaxMove = 0;
}
