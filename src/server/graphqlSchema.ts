import type { LoopNode, PerformanceScene, StudioCanvas, TimeSignature } from '../types/loop.ts';
import type { HardwareIoState } from '../types/hardware.ts';
import { computeProximityBeams } from '../utils/proximityMath.ts';
import type { ExecutableSchema, SchemaTypeMeta } from './graphqlEngine.ts';
import type { WorkspaceCache } from './workspaceCache.ts';

export interface GraphQLContext {
  cache: WorkspaceCache;
}

const SCHEMA_META: SchemaTypeMeta[] = [
  {
    name: 'Query',
    kind: 'OBJECT',
    description: 'Proto Quencer 3 high-performance GraphQL Query root backed by in-memory WorkspaceCache',
    fields: [
      { name: 'workspace', type: 'WorkspaceSummary!' },
      { name: 'canvases', type: '[StudioCanvas!]!', args: [{ name: 'search', type: 'String' }, { name: 'minBpm', type: 'Float' }, { name: 'maxBpm', type: 'Float' }, { name: 'limit', type: 'Int' }] },
      { name: 'canvas', type: 'StudioCanvas', args: [{ name: 'folderName', type: 'String!' }] },
      { name: 'node', type: 'LoopNode', args: [{ name: 'folderName', type: 'String!' }, { name: 'nodeId', type: 'String!' }] },
      { name: 'nodes', type: '[LoopNode!]!', args: [{ name: 'folderName', type: 'String!' }, { name: 'kind', type: 'String' }, { name: 'mutedOnly', type: 'Boolean' }, { name: 'soloedOnly', type: 'Boolean' }] },
      { name: 'proximityBeams', type: '[ProximityBeam!]!', args: [{ name: 'folderName', type: 'String!' }, { name: 'maxEdgeDist', type: 'Float' }, { name: 'fullEdgeDist', type: 'Float' }] },
      { name: 'library', type: '[LibraryClipEntry!]!', args: [{ name: 'folderName', type: 'String!' }, { name: 'category', type: 'String' }] },
      { name: 'hardwareIo', type: 'JSON' },
      { name: 'cacheStats', type: 'CacheStats!' },
    ],
  },
  {
    name: 'Mutation',
    kind: 'OBJECT',
    description: 'Proto Quencer 3 GraphQL Mutation root for full DAW control',
    fields: [
      { name: 'selectWorkspace', type: 'WorkspaceSummary!', args: [{ name: 'name', type: 'String!' }] },
      { name: 'createCanvas', type: 'StudioCanvas!', args: [{ name: 'input', type: 'JSON!' }] },
      { name: 'saveCanvas', type: 'StudioCanvas!', args: [{ name: 'folderName', type: 'String!' }, { name: 'canvas', type: 'JSON!' }] },
      { name: 'updateCanvasSettings', type: 'StudioCanvas!', args: [{ name: 'folderName', type: 'String!' }, { name: 'name', type: 'String' }, { name: 'bpm', type: 'Float' }, { name: 'timeSignature', type: 'String' }, { name: 'swing', type: 'Float' }, { name: 'masterVolume', type: 'Float' }, { name: 'crossfader', type: 'Float' }] },
      { name: 'duplicateCanvas', type: 'StudioCanvas!', args: [{ name: 'folderName', type: 'String!' }] },
      { name: 'deleteCanvas', type: 'Boolean!', args: [{ name: 'folderName', type: 'String!' }] },
      { name: 'upsertNode', type: 'LoopNode!', args: [{ name: 'folderName', type: 'String!' }, { name: 'node', type: 'JSON!' }] },
      { name: 'updateNodesBatch', type: '[LoopNode!]!', args: [{ name: 'folderName', type: 'String!' }, { name: 'patches', type: '[JSON!]!' }] },
      { name: 'deleteNode', type: 'Boolean!', args: [{ name: 'folderName', type: 'String!' }, { name: 'nodeId', type: 'String!' }] },
      { name: 'toggleStep', type: 'LoopNode!', args: [{ name: 'folderName', type: 'String!' }, { name: 'nodeId', type: 'String!' }, { name: 'stepIndex', type: 'Int!' }, { name: 'active', type: 'Boolean' }] },
      { name: 'setNodeMuteSolo', type: 'LoopNode!', args: [{ name: 'folderName', type: 'String!' }, { name: 'nodeId', type: 'String!' }, { name: 'muteSound', type: 'Boolean' }, { name: 'solo', type: 'Boolean' }] },
      { name: 'resizeNode', type: 'LoopNode!', args: [{ name: 'folderName', type: 'String!' }, { name: 'nodeId', type: 'String!' }, { name: 'radius', type: 'Float' }, { name: 'x', type: 'Float' }, { name: 'y', type: 'Float' }] },
      { name: 'captureScene', type: 'PerformanceScene!', args: [{ name: 'folderName', type: 'String!' }, { name: 'name', type: 'String!' }, { name: 'color', type: 'String' }] },
      { name: 'applyScene', type: 'StudioCanvas!', args: [{ name: 'folderName', type: 'String!' }, { name: 'sceneId', type: 'String!' }] },
      { name: 'deleteScene', type: 'Boolean!', args: [{ name: 'folderName', type: 'String!' }, { name: 'sceneId', type: 'String!' }] },
      { name: 'uploadAsset', type: 'AssetUploadResult!', args: [{ name: 'folderName', type: 'String!' }, { name: 'category', type: 'String!' }, { name: 'fileName', type: 'String!' }, { name: 'dataBase64', type: 'String!' }] },
      { name: 'deleteAsset', type: 'Boolean!', args: [{ name: 'folderName', type: 'String!' }, { name: 'category', type: 'String!' }, { name: 'fileName', type: 'String!' }] },
      { name: 'saveHardwareIo', type: 'JSON!', args: [{ name: 'state', type: 'JSON!' }] },
      { name: 'warmCache', type: 'CacheStats!' },
      { name: 'invalidateCache', type: 'CacheStats!', args: [{ name: 'scope', type: 'String' }] },
    ],
  },
  { name: 'StudioCanvas', kind: 'OBJECT', fields: [{ name: 'id', type: 'String!' }, { name: 'folderName', type: 'String!' }, { name: 'name', type: 'String!' }, { name: 'bpm', type: 'Float!' }, { name: 'timeSignature', type: 'String' }, { name: 'loops', type: '[LoopNode!]!' }, { name: 'scenes', type: '[PerformanceScene!]' }, { name: 'updatedAt', type: 'Float!' }, { name: 'yaml', type: 'String' }, { name: 'etag', type: 'String' }, { name: 'proximityBeams', type: '[ProximityBeam!]!' }, { name: 'library', type: '[LibraryClipEntry!]!' }] },
  { name: 'LoopNode', kind: 'OBJECT', fields: [{ name: 'id', type: 'String!' }, { name: 'name', type: 'String!' }, { name: 'kind', type: 'String!' }, { name: 'x', type: 'Float!' }, { name: 'y', type: 'Float!' }, { name: 'radius', type: 'Float!' }, { name: 'volume', type: 'Float!' }, { name: 'muteSound', type: 'Boolean!' }, { name: 'solo', type: 'Boolean' }, { name: 'numPoints', type: 'Int!' }, { name: 'activePoints', type: '[Boolean!]!' }] },
  { name: 'ProximityBeam', kind: 'OBJECT', fields: [{ name: 'id', type: 'String!' }, { name: 'fromId', type: 'String!' }, { name: 'toId', type: 'String!' }, { name: 'dataType', type: 'String!' }, { name: 'proximity', type: 'Float!' }, { name: 'edgeDistance', type: 'Float!' }] },
  { name: 'CacheStats', kind: 'OBJECT', fields: [{ name: 'workspaceName', type: 'String' }, { name: 'cachedCanvases', type: 'Int!' }, { name: 'cachedAssets', type: 'Int!' }, { name: 'assetCacheBytes', type: 'Int!' }, { name: 'hits', type: 'Int!' }, { name: 'misses', type: 'Int!' }, { name: 'writes', type: 'Int!' }, { name: 'hitRate', type: 'Float!' }] },
  { name: 'JSON', kind: 'SCALAR' },
];

async function requireCanvas(cache: WorkspaceCache, folderName: string): Promise<StudioCanvas> {
  const rec = await cache.getCanvas(folderName);
  if (!rec) throw new Error(`Canvas "${folderName}" not found`);
  return rec.canvas;
}

export function createProtoQuencerSchema(): ExecutableSchema<GraphQLContext> {
  return {
    meta: SCHEMA_META,
    types: {
      StudioCanvas: {
        yaml: async (parent, _args, ctx) => (await ctx.cache.getCanvas((parent as StudioCanvas).folderName))?.yaml ?? null,
        etag: async (parent, _args, ctx) => (await ctx.cache.getCanvas((parent as StudioCanvas).folderName))?.etag ?? null,
        assets: async (parent, _args, ctx) => (await ctx.cache.getCanvas((parent as StudioCanvas).folderName))?.assets ?? { audio: [], midi: [], curves: [], recordings: [] },
        proximityBeams: (parent, args) => computeProximityBeams(
          (parent as StudioCanvas).loops,
          typeof args.maxEdgeDist === 'number' ? args.maxEdgeDist : 320,
          typeof args.fullEdgeDist === 'number' ? args.fullEdgeDist : 28,
        ),
        library: async (parent, args, ctx) => {
          const entries = await ctx.cache.getLibrary((parent as StudioCanvas).folderName);
          return typeof args.category === 'string' ? entries.filter((e) => e.category === args.category) : entries;
        },
      },
    },
    query: {
      workspace: async (_p, _a, ctx) => ctx.cache.getSummary(),
      canvases: async (_p, args, ctx) => {
        let list = await ctx.cache.getAllCanvases();
        const search = typeof args.search === 'string' ? args.search.trim().toLowerCase() : '';
        if (search) list = list.filter((c) => c.name.toLowerCase().includes(search) || c.folderName.toLowerCase().includes(search));
        if (typeof args.minBpm === 'number') list = list.filter((c) => c.bpm >= (args.minBpm as number));
        if (typeof args.maxBpm === 'number') list = list.filter((c) => c.bpm <= (args.maxBpm as number));
        if (typeof args.limit === 'number' && args.limit > 0) list = list.slice(0, args.limit);
        return list.map((c) => ({ __typename: 'StudioCanvas', ...c }));
      },
      canvas: async (_p, args, ctx) => {
        const rec = await ctx.cache.getCanvas(String(args.folderName ?? ''));
        return rec ? { __typename: 'StudioCanvas', ...rec.canvas } : null;
      },
      node: async (_p, args, ctx) => {
        const rec = await ctx.cache.getCanvas(String(args.folderName ?? ''));
        return rec?.canvas.loops.find((l) => l.id === String(args.nodeId ?? '')) ?? null;
      },
      nodes: async (_p, args, ctx) => {
        const rec = await ctx.cache.getCanvas(String(args.folderName ?? ''));
        if (!rec) return [];
        let list = rec.canvas.loops;
        if (typeof args.kind === 'string') list = list.filter((l) => l.kind === args.kind);
        if (args.mutedOnly === true) list = list.filter((l) => l.muteSound);
        if (args.soloedOnly === true) list = list.filter((l) => l.solo);
        return list;
      },
      proximityBeams: async (_p, args, ctx) => {
        const canvas = await requireCanvas(ctx.cache, String(args.folderName ?? ''));
        return computeProximityBeams(
          canvas.loops,
          typeof args.maxEdgeDist === 'number' ? args.maxEdgeDist : 320,
          typeof args.fullEdgeDist === 'number' ? args.fullEdgeDist : 28,
        );
      },
      library: async (_p, args, ctx) => {
        const entries = await ctx.cache.getLibrary(String(args.folderName ?? ''));
        return typeof args.category === 'string' ? entries.filter((e) => e.category === args.category) : entries;
      },
      hardwareIo: async (_p, _a, ctx) => ctx.cache.getHardwareIo(),
      cacheStats: (_p, _a, ctx) => ctx.cache.getStats(),
    },
    mutation: {
      selectWorkspace: async (_p, args, ctx) => {
        await ctx.cache.selectWorkspace(String(args.name ?? ''));
        return ctx.cache.getSummary();
      },
      createCanvas: async (_p, args, ctx) => {
        const input = args.input as StudioCanvas;
        if (!input || typeof input.name !== 'string') throw new Error('input.name is required');
        return { __typename: 'StudioCanvas', ...(await ctx.cache.createCanvas(input)).canvas };
      },
      saveCanvas: async (_p, args, ctx) => {
        const canvas = args.canvas as StudioCanvas;
        if (!canvas || !Array.isArray(canvas.loops)) throw new Error('canvas.loops array is required');
        return { __typename: 'StudioCanvas', ...(await ctx.cache.saveCanvas(String(args.folderName ?? ''), canvas)).canvas };
      },
      updateCanvasSettings: async (_p, args, ctx) => {
        const folderName = String(args.folderName ?? '');
        const canvas = await requireCanvas(ctx.cache, folderName);
        const updated: StudioCanvas = {
          ...canvas,
          name: typeof args.name === 'string' ? args.name : canvas.name,
          bpm: typeof args.bpm === 'number' ? Math.max(20, Math.min(240, args.bpm)) : canvas.bpm,
          timeSignature: typeof args.timeSignature === 'string' ? (args.timeSignature as TimeSignature) : canvas.timeSignature,
          swing: typeof args.swing === 'number' ? Math.max(0, Math.min(1, args.swing)) : canvas.swing,
          masterVolume: typeof args.masterVolume === 'number' ? Math.max(0, Math.min(1, args.masterVolume)) : canvas.masterVolume,
          crossfader: typeof args.crossfader === 'number' ? Math.max(0, Math.min(1, args.crossfader)) : canvas.crossfader,
        };
        return { __typename: 'StudioCanvas', ...(await ctx.cache.saveCanvas(folderName, updated)).canvas };
      },
      duplicateCanvas: async (_p, args, ctx) => ({ __typename: 'StudioCanvas', ...(await ctx.cache.duplicateCanvas(String(args.folderName ?? ''))).canvas }),
      deleteCanvas: async (_p, args, ctx) => ctx.cache.deleteCanvas(String(args.folderName ?? '')),
      upsertNode: async (_p, args, ctx) => {
        const folderName = String(args.folderName ?? '');
        const node = args.node as LoopNode;
        if (!node || !node.id) throw new Error('node.id is required');
        const canvas = await requireCanvas(ctx.cache, folderName);
        const idx = canvas.loops.findIndex((l) => l.id === node.id);
        const nextNode = idx >= 0 ? { ...canvas.loops[idx], ...node } : node;
        const loops = idx >= 0 ? canvas.loops.map((l, i) => (i === idx ? nextNode : l)) : [...canvas.loops, nextNode];
        await ctx.cache.saveCanvas(folderName, { ...canvas, loops });
        return nextNode;
      },
      updateNodesBatch: async (_p, args, ctx) => {
        const folderName = String(args.folderName ?? '');
        const patches = args.patches as Array<Partial<LoopNode> & { id: string }>;
        if (!Array.isArray(patches)) throw new Error('patches array is required');
        const canvas = await requireCanvas(ctx.cache, folderName);
        const patchMap = new Map(patches.map((p) => [p.id, p]));
        const updatedNodes: LoopNode[] = [];
        const loops = canvas.loops.map((l) => {
          const patch = patchMap.get(l.id);
          if (!patch) return l;
          const next = { ...l, ...patch };
          updatedNodes.push(next);
          return next;
        });
        await ctx.cache.saveCanvas(folderName, { ...canvas, loops });
        return updatedNodes;
      },
      deleteNode: async (_p, args, ctx) => {
        const folderName = String(args.folderName ?? '');
        const nodeId = String(args.nodeId ?? '');
        const canvas = await requireCanvas(ctx.cache, folderName);
        const loops = canvas.loops.filter((l) => l.id !== nodeId);
        if (loops.length === canvas.loops.length) return false;
        await ctx.cache.saveCanvas(folderName, { ...canvas, loops });
        return true;
      },
      toggleStep: async (_p, args, ctx) => {
        const folderName = String(args.folderName ?? '');
        const nodeId = String(args.nodeId ?? '');
        const stepIndex = Number(args.stepIndex);
        const canvas = await requireCanvas(ctx.cache, folderName);
        const target = canvas.loops.find((l) => l.id === nodeId);
        if (!target) throw new Error(`Node "${nodeId}" not found`);
        if (stepIndex < 0 || stepIndex >= target.activePoints.length) throw new Error(`stepIndex ${stepIndex} out of bounds`);
        const activePoints = [...target.activePoints];
        activePoints[stepIndex] = typeof args.active === 'boolean' ? args.active : !activePoints[stepIndex];
        const nextNode: LoopNode = { ...target, activePoints };
        await ctx.cache.saveCanvas(folderName, { ...canvas, loops: canvas.loops.map((l) => (l.id === nodeId ? nextNode : l)) });
        return nextNode;
      },
      setNodeMuteSolo: async (_p, args, ctx) => {
        const folderName = String(args.folderName ?? '');
        const nodeId = String(args.nodeId ?? '');
        const canvas = await requireCanvas(ctx.cache, folderName);
        const target = canvas.loops.find((l) => l.id === nodeId);
        if (!target) throw new Error(`Node "${nodeId}" not found`);
        const nextNode: LoopNode = {
          ...target,
          muteSound: typeof args.muteSound === 'boolean' ? args.muteSound : target.muteSound,
          solo: typeof args.solo === 'boolean' ? args.solo : target.solo,
        };
        await ctx.cache.saveCanvas(folderName, { ...canvas, loops: canvas.loops.map((l) => (l.id === nodeId ? nextNode : l)) });
        return nextNode;
      },
      resizeNode: async (_p, args, ctx) => {
        const folderName = String(args.folderName ?? '');
        const nodeId = String(args.nodeId ?? '');
        const canvas = await requireCanvas(ctx.cache, folderName);
        const target = canvas.loops.find((l) => l.id === nodeId);
        if (!target) throw new Error(`Node "${nodeId}" not found`);
        const nextNode: LoopNode = {
          ...target,
          radius: typeof args.radius === 'number' ? Math.max(24, Math.min(240, args.radius)) : target.radius,
          x: typeof args.x === 'number' ? args.x : target.x,
          y: typeof args.y === 'number' ? args.y : target.y,
        };
        await ctx.cache.saveCanvas(folderName, { ...canvas, loops: canvas.loops.map((l) => (l.id === nodeId ? nextNode : l)) });
        return nextNode;
      },
      captureScene: async (_p, args, ctx) => {
        const folderName = String(args.folderName ?? '');
        const canvas = await requireCanvas(ctx.cache, folderName);
        const scene: PerformanceScene = {
          id: `scene-${Date.now().toString(36)}`,
          name: String(args.name ?? 'Scene'),
          createdAt: Date.now(),
          crossfader: canvas.crossfader ?? 0.5,
          nodes: canvas.loops.map((l) => ({
            id: l.id,
            volume: l.volume,
            radius: l.radius,
            x: l.x,
            y: l.y,
            muteSound: l.muteSound,
            solo: Boolean(l.solo),
            fxMix: l.fx?.mix,
            fxParam1: l.fx?.param1,
            fxParam2: l.fx?.param2,
            crossfadeGroup: l.crossfadeGroup ?? 'none',
          })),
          color: typeof args.color === 'string' ? args.color : '#38bdf8',
          states: Object.fromEntries(
            canvas.loops.map((l) => [l.id, { muteSound: l.muteSound, solo: Boolean(l.solo), volume: l.volume, activePoints: [...l.activePoints] }]),
          ),
        };
        await ctx.cache.saveCanvas(folderName, { ...canvas, scenes: [...(canvas.scenes ?? []), scene] });
        return scene;
      },
      applyScene: async (_p, args, ctx) => {
        const folderName = String(args.folderName ?? '');
        const sceneId = String(args.sceneId ?? '');
        const canvas = await requireCanvas(ctx.cache, folderName);
        const scene = (canvas.scenes ?? []).find((s) => s.id === sceneId);
        if (!scene) throw new Error(`Scene "${sceneId}" not found`);
        const loops = canvas.loops.map((l) => {
          const st = scene.states?.[l.id];
          return st
            ? {
                ...l,
                muteSound: st.muteSound ?? l.muteSound,
                solo: st.solo ?? l.solo,
                volume: typeof st.volume === 'number' ? st.volume : l.volume,
                activePoints: st.activePoints ? [...st.activePoints] : l.activePoints,
              }
            : l;
        });
        return { __typename: 'StudioCanvas', ...(await ctx.cache.saveCanvas(folderName, { ...canvas, loops })).canvas };
      },
      deleteScene: async (_p, args, ctx) => {
        const folderName = String(args.folderName ?? '');
        const sceneId = String(args.sceneId ?? '');
        const canvas = await requireCanvas(ctx.cache, folderName);
        const prev = canvas.scenes ?? [];
        const scenes = prev.filter((s) => s.id !== sceneId);
        if (scenes.length === prev.length) return false;
        await ctx.cache.saveCanvas(folderName, { ...canvas, scenes });
        return true;
      },
      uploadAsset: async (_p, args, ctx) => ctx.cache.uploadAsset(String(args.folderName ?? ''), String(args.category ?? ''), String(args.fileName ?? ''), String(args.dataBase64 ?? '')),
      deleteAsset: async (_p, args, ctx) => ctx.cache.deleteAsset(String(args.folderName ?? ''), String(args.category ?? ''), String(args.fileName ?? '')),
      saveHardwareIo: async (_p, args, ctx) => ctx.cache.saveHardwareIo(args.state as HardwareIoState),
      warmCache: async (_p, _a, ctx) => ctx.cache.warm(),
      invalidateCache: (_p, args, ctx) => {
        const scope = args.scope === 'canvases' || args.scope === 'assets' ? args.scope : 'all';
        ctx.cache.invalidate(scope);
        return ctx.cache.getStats();
      },
    },
  };
}
