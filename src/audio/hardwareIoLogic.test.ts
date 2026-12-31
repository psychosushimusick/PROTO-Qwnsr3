import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAudioBusChannelLabel,
  computeLatencyMs,
  createDefaultHardwareIoState,
  mergeEnumeratedMidiPorts,
  normalizeHardwareIoState,
  parseRawMidiMessage,
} from './hardwareIoLogic.ts';

test('computeLatencyMs calculates single-buffer latency accurately', () => {
  assert.equal(computeLatencyMs(48000, 256), 5.33);
  assert.equal(computeLatencyMs(44100, 128), 2.9);
  assert.equal(computeLatencyMs(96000, 64), 0.67);
});

test('buildAudioBusChannelLabel formats mono and stereo channel ranges', () => {
  assert.equal(buildAudioBusChannelLabel({ channels: 'mono', channelStart: 1 }), 'Ch 1');
  assert.equal(buildAudioBusChannelLabel({ channels: 'stereo', channelStart: 1 }), 'Ch 1 / 2');
  assert.equal(buildAudioBusChannelLabel({ channels: 'stereo', channelStart: 3 }), 'Ch 3 / 4');
});

test('normalizeHardwareIoState enforces valid sample rates, buffer sizes, and main output', () => {
  const normalized = normalizeHardwareIoState({
    audioDriver: {
      inputDeviceId: 'mic-1',
      outputDeviceId: 'spk-1',
      sampleRate: 12345 as unknown as 48000,
      bufferSize: 333 as unknown as 256,
      inputLatencyMs: 0,
      outputLatencyMs: 0,
      monitoringEnabled: true,
    },
    audioOutputs: [
      {
        id: 'out-1',
        name: 'Phones',
        direction: 'out',
        channels: 'stereo',
        channelStart: 3,
        deviceId: 'spk-1',
        enabled: true,
      },
    ],
  });

  assert.equal(normalized.audioDriver.sampleRate, 48000);
  assert.equal(normalized.audioDriver.bufferSize, 256);
  assert.equal(normalized.audioDriver.monitoringEnabled, true);
  assert.equal(normalized.audioOutputs[0].isMain, true);
});

test('parseRawMidiMessage parses noteon, noteoff, cc, and realtime clock messages', () => {
  assert.deepEqual(parseRawMidiMessage(new Uint8Array([0x90, 60, 100])), {
    type: 'noteon',
    channel: 1,
    data1: 60,
    data2: 100,
  });
  assert.deepEqual(parseRawMidiMessage(new Uint8Array([0x92, 64, 0])), {
    type: 'noteoff',
    channel: 3,
    data1: 64,
    data2: 0,
  });
  assert.deepEqual(parseRawMidiMessage(new Uint8Array([0xb1, 74, 90])), {
    type: 'cc',
    channel: 2,
    data1: 74,
    data2: 90,
  });
  assert.equal(parseRawMidiMessage(new Uint8Array([0xf8])).type, 'clock');
  assert.equal(parseRawMidiMessage(new Uint8Array([0xfa])).type, 'start');
  assert.equal(parseRawMidiMessage(new Uint8Array([0xfc])).type, 'stop');
});

test('mergeEnumeratedMidiPorts preserves existing user toggles and virtual controllers', () => {
  const defaults = createDefaultHardwareIoState();
  const existing = [
    ...defaults.midiDevices,
    {
      id: 'hw-out-1',
      name: 'Old Name',
      manufacturer: 'Acme',
      direction: 'out' as const,
      enabled: false,
      sendClock: true,
      sendTransport: true,
      mpeEnabled: false,
      channelFilter: 4,
      midiThru: false,
      isVirtual: false,
    },
    {
      id: 'virt-1',
      name: 'Virtual Pad',
      manufacturer: 'Virtual',
      direction: 'in' as const,
      enabled: true,
      sendClock: false,
      sendTransport: false,
      mpeEnabled: true,
      channelFilter: 'all' as const,
      midiThru: false,
      isVirtual: true,
    },
  ];

  const merged = mergeEnumeratedMidiPorts(existing, [
    { id: 'hw-out-1', name: 'Synth Out', manufacturer: 'Acme', direction: 'out', state: 'connected' },
    { id: 'hw-in-2', name: 'Keys In', manufacturer: 'KeysCo', direction: 'in', state: 'connected' },
  ]);

  assert.equal(merged.length, 3);
  const out = merged.find((d) => d.id === 'hw-out-1');
  assert.equal(out?.name, 'Synth Out');
  assert.equal(out?.enabled, false);
  assert.equal(out?.sendClock, true);
  assert.equal(out?.channelFilter, 4);
  assert.ok(merged.some((d) => d.id === 'virt-1'));
  assert.ok(merged.some((d) => d.id === 'hw-in-2'));
});
