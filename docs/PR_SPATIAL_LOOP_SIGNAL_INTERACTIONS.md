# Spatial Loop, Signal Routing & Touch Interaction PR

## Intent

Implement the spatial interaction model requested for PROTO-Qwnsr3. The canvas is not a conventional track-based DAW: spatial relationships, beams, trigger wires, and loop placement are the primary interaction and routing language. Preserve existing behaviour unless this specification explicitly changes it.

## Scope and acceptance criteria

### 1. Hardware I/O directionality
- Hardware Audio Input nodes are source-only: they emit audio into the software graph and must reject incoming software connections.
- Hardware Audio Output nodes are sink-only: they accept audio from the software graph and do not emit audio back into it.
- Preserve the explicitly supported Master output-to-hardware-output route.
- Enforce directionality in both connection creation and rendering/engine routing so invalid reverse flows cannot be created or restored from persisted data.

### 2. Touch-only canvas gestures
- One-finger drag performs box selection.
- Two-finger drag pans the canvas.
- Two-finger pinch continues to zoom exactly as it does now.
- Preserve the existing two-tap/right-click-equivalent touch interaction.
- Do not change any mouse click, mouse drag, context-menu, wheel, or other mouse controls. Scope changes to touch/pointer gesture handling only.
- Ensure pointer capture/cancellation and gesture transitions do not leave stale drag, pan, or pinch state.

### 3. Universal canvas asset-library picker
- In the selected loop Inspector, add a Browse Library action alongside the existing local filesystem import capability.
- Browse Library opens an overlay/modal over the canvas UI, scoped to the active canvas folder and its nested folder hierarchy.
- Browse, filter, preview where supported, select, and load an asset into the selected loop.
- The same reusable picker must support Audio, MIDI, and Curve data (and future loop-supported asset types), with type-aware filtering and loading.
- Preserve direct filesystem import. Do not replace it.
- Use the canvas-owned library/folder as the canonical asset scope; do not silently browse unrelated canvases or global folders.

### 4. Remove conventional DAW track toggles
- Remove Solo, Mute, Arm, Monitor, and Punch controls from the loop UI.
- Remove their obsolete UI-only state/handlers where safe, while auditing persistence and engine references before deleting model fields.
- Do not replace them with equivalent track-style buttons. Activation/deactivation and routing should follow the spatial model and existing loop/trigger semantics.
- Preserve unrelated recording or capture functionality only if it is not exposed through the removed Punch/Arm/Monitor controls and remains coherent with the new interaction model.

### 5. Stereo I/O quadrant layout and spatial balancing
- Mono nodes retain the existing two-zone layout: input on the left (blue/greenish-blue) and output on the right (red).
- Stereo-capable nodes expose four zones:
  - top-left: input channel 1 (upper/left stereo channel);
  - bottom-left: input channel 2 (lower/right stereo channel);
  - top-right: output channel 1;
  - bottom-right: output channel 2.
- Inputs stay on the left edge; outputs stay on the right edge. Render distinct, discoverable quadrant hit targets and labels/feedback.
- Mono source positioned toward the upper or lower channel zone routes to that channel only.
- Mono source snapped to the stereo node's horizontal centre axis is duplicated to both channels.
- Apply equivalent spatial selection/snapping behaviour to routing from stereo outputs. Define deterministic channel mapping and visible snapping feedback; do not add pan knobs.
- Keep audio signal beams visually distinct from trigger wires.
- Validate actual channel routing in the audio engine, not just canvas decoration.

### 6. Universal trigger-point routing
- Dragging from a loop trigger point starts a connection gesture with the existing visual preview.
- Releasing over empty canvas creates a new child loop connected to that trigger point.
- Releasing near any existing loop connects to that loop instead of creating a new node. The target may be a child, sibling, ancestor, root, or otherwise unrelated loop on the same canvas.
- Multiple trigger points from one source may connect to the same target; each connection remains separately represented by a wire and causes its own trigger event.
- One trigger point may connect to multiple target loops.
- Persist trigger connections independently of parent-child placement metadata. Parent-child is a structural relationship, not a restriction on trigger routing.
- Prevent duplicate accidental edges, invalid targets, and cycles only where the runtime semantics require it; do not impose parent-child-only routing.
- Support multiple inbound trigger wires on a target and define deterministic event ordering/overlap behaviour.

### 7. New Signal to Trigger node
- Add a first-class non-loop node kind/category named Signal to Trigger.
- It accepts supported signal beams (initially Audio and MIDI), preserves a normal pass-through signal output, and exposes a separate trigger handle.
- Trigger output uses the exact loop trigger-handle interaction: drag to create a new loop or release over any existing loop to connect it. Support multiple outgoing connections.
- Keep continuous signal beams and discrete trigger wires visually distinct.

#### Audio detection
- Configurable threshold in dB.
- Configurable detection direction: rising crossing, falling crossing, or both.
- Provide a compact frequency-selective EQ/band selector. Detection is based on the selected band(s), not necessarily full-band input.
- Generate a trigger only on a threshold crossing, not continuously while the signal remains above/below threshold. Include sensible hysteresis/debounce or edge-state handling to avoid chatter; expose tuning only if needed.
- Preserve the original audio unchanged through the pass-through output.

#### MIDI detection
- Default: every incoming MIDI note-on event generates a trigger.
- Provide optional note/note-range filters and velocity filters. Support relevant note-off/other event filtering only if the existing MIDI model/runtime supports it.
- Preserve the original MIDI stream through the pass-through output.

## Architecture and implementation guidance
- Audit existing data model before introducing new types. The current model already has loop kinds, non-loop nodes, hardware I/O, proximity beams, and canvas dataConnections; extend these rather than creating parallel incompatible graph stores.
- Keep persistent schema/YAML compatibility: old canvases must load with safe defaults and round-trip without losing existing data.
- Separate structural parentId/parentPointIndex from explicit trigger-edge records. If the existing dataConnections model can represent typed trigger edges, extend it with backward-compatible discriminated types.
- Centralize connection validation so UI hit testing, persistence normalization, and transport/audio execution agree.
- Keep gesture state in LoopCanvas and preserve mouse pathways. Prefer Pointer Events with pointer-type-aware gesture arbitration and explicit state cleanup.
- Keep audio-thread work bounded and avoid allocations in hot processing callbacks. Use existing audio/transport engine scheduling patterns.
- Maintain accessibility and touch target sizing; provide visual states for hover/drag/snap/connected.

## Verification
- Run `bun run lint` and `bun run build`.
- Add/update unit tests for directionality, typed connections, stereo channel selection/duplication, trigger fan-out/fan-in, signal-to-trigger threshold edges, MIDI filters, canvas persistence migration, and touch gesture arbitration.
- Add browser/E2E coverage for one-finger selection, two-finger pan, pinch zoom, and unchanged mouse controls.
- Verify audio input cannot accept software beams; hardware output cannot emit software beams; Master-to-hardware-output still works.
- Verify repeated trigger points can target one loop and one trigger point can fan out to several loops, including non-child targets.
- Verify asset picker loads audio/MIDI/curve assets into the selected loop while filesystem import still works.
- Confirm removed controls are absent and no dead UI affordances remain.
- Do not merge to main. Keep the feature branch and PR isolated for review.
