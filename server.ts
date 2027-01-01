import express from 'express';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { Request, Response } from 'express';
import type { StudioCanvas } from './src/types/loop.ts';
import type { HardwareIoState } from './src/types/hardware.ts';
import {
  ALLOWED_ASSET_CATEGORIES,
  WorkspaceCache,
  resolveInside,
  sendBinaryWithCaching,
  sendCompressedJson,
} from './src/server/workspaceCache.ts';
import { executeGraphQL, type GraphQLRequest } from './src/server/graphqlEngine.ts';
import { createProtoQuencerSchema } from './src/server/graphqlSchema.ts';

const PORT = Number(process.env.PORT || 3000);
const WORKSPACES_BASE = path.resolve(process.cwd(), 'qwnsr-workspaces');

async function startServer() {
  const cache = new WorkspaceCache(WORKSPACES_BASE);
  const graphqlSchema = createProtoQuencerSchema();

  await fs.mkdir(WORKSPACES_BASE, { recursive: true });
  const initialWs = await cache.getActiveWorkspace();
  await cache.seedWorkspaceIfEmpty(initialWs.dir);
  const existingEntries = await fs.readdir(initialWs.dir, { withFileTypes: true });
  await Promise.all(
    existingEntries
      .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
      .map((e) => cache.ensureReferencedStarterAssets(resolveInside(initialWs.dir, e.name))),
  );
  // Pre-warm RAM cache on startup so first GraphQL/REST requests are sub-millisecond
  await cache.warm();

  const app = express();
  app.use(express.json({ limit: '40mb' }));

  // ── High-Performance GraphQL API (single + batched queries, AST LRU cache, compressed) ──
  app.post('/graphql', async (req: Request, res: Response) => {
    try {
      const body = req.body;
      const ctx = { cache };
      if (Array.isArray(body)) {
        const results = await Promise.all(
          body.map((item) => executeGraphQL(graphqlSchema, item as GraphQLRequest, ctx)),
        );
        sendCompressedJson(req, res, results, 200);
        return;
      }
      const result = await executeGraphQL(graphqlSchema, body as GraphQLRequest, ctx);
      sendCompressedJson(req, res, result, 200);
    } catch (err) {
      console.error('POST /graphql failed:', err);
      sendCompressedJson(req, res, { errors: [{ message: 'GraphQL execution failed' }] }, 500);
    }
  });

  app.get('/graphql', async (req: Request, res: Response) => {
    const query = typeof req.query.query === 'string' ? req.query.query : '';
    if (query) {
      let variables: Record<string, unknown> | undefined;
      if (typeof req.query.variables === 'string' && req.query.variables.trim()) {
        try {
          variables = JSON.parse(req.query.variables) as Record<string, unknown>;
        } catch {
          sendCompressedJson(req, res, { errors: [{ message: 'Invalid JSON in variables query parameter' }] }, 400);
          return;
        }
      }
      const operationName = typeof req.query.operationName === 'string' ? req.query.operationName : undefined;
      const result = await executeGraphQL(graphqlSchema, { query, variables, operationName }, { cache });
      sendCompressedJson(req, res, result, 200);
      return;
    }
    sendCompressedJson(req, res, {
      endpoint: '/graphql',
      methods: ['POST', 'GET'],
      batching: true,
      introspection: true,
      queries: Object.keys(graphqlSchema.query),
      mutations: Object.keys(graphqlSchema.mutation),
      cacheStats: cache.getStats(),
    });
  });

  app.get('/api/cache/stats', (req: Request, res: Response) => {
    sendCompressedJson(req, res, cache.getStats());
  });

  // ── Cached & Compressed REST Workspace API (100% backward-compatible) ──
  app.get('/api/workspace', async (req: Request, res: Response) => {
    try {
      const summary = await cache.getSummary();
      sendCompressedJson(req, res, summary);
    } catch (err) {
      console.error('GET /api/workspace failed:', err);
      res.status(500).json({ error: 'Failed to inspect workspace' });
    }
  });

  app.post('/api/workspace/select', async (req: Request, res: Response) => {
    try {
      const rawName = String(req.body?.name ?? '').trim();
      if (!rawName) {
        res.status(400).json({ error: 'Workspace name is required' });
        return;
      }
      await cache.selectWorkspace(rawName);
      const summary = await cache.getSummary();
      sendCompressedJson(req, res, summary);
    } catch (err) {
      console.error('POST /api/workspace/select failed:', err);
      res.status(500).json({ error: 'Failed to switch workspace' });
    }
  });

  app.get('/api/workspace/canvases', async (req: Request, res: Response) => {
    try {
      const [{ name }, canvases] = await Promise.all([cache.getActiveWorkspace(), cache.getAllCanvases()]);
      sendCompressedJson(req, res, {
        workspaceName: name,
        workspaceRoot: path.join('qwnsr-workspaces', name),
        canvases,
      });
    } catch (err) {
      console.error('GET /api/workspace/canvases failed:', err);
      res.status(500).json({ error: 'Failed to load canvases' });
    }
  });

  app.get('/api/workspace/canvases/:folderName', async (req: Request, res: Response) => {
    try {
      const rec = await cache.getCanvas(req.params.folderName);
      if (!rec) {
        res.status(404).json({ error: 'Canvas folder not found' });
        return;
      }
      sendCompressedJson(req, res, { canvas: rec.canvas, yaml: rec.yaml, assets: rec.assets }, 200, rec.etag);
    } catch {
      res.status(404).json({ error: 'Canvas folder not found' });
    }
  });

  app.post('/api/workspace/canvases', async (req: Request, res: Response) => {
    try {
      const input = req.body?.canvas as StudioCanvas | undefined;
      if (!input || typeof input.name !== 'string') {
        res.status(400).json({ error: 'Invalid canvas payload' });
        return;
      }
      const rec = await cache.createCanvas(input);
      sendCompressedJson(req, res, { canvas: rec.canvas, yaml: rec.yaml }, 201, rec.etag);
    } catch (err) {
      console.error('POST /api/workspace/canvases failed:', err);
      res.status(500).json({ error: 'Failed to create canvas folder' });
    }
  });

  app.put('/api/workspace/canvases/:folderName', async (req: Request, res: Response) => {
    try {
      const input = req.body?.canvas as StudioCanvas | undefined;
      if (!input || !Array.isArray(input.loops)) {
        res.status(400).json({ error: 'Invalid canvas payload' });
        return;
      }
      const rec = await cache.saveCanvas(req.params.folderName, input);
      sendCompressedJson(req, res, { canvas: rec.canvas, yaml: rec.yaml }, 200, rec.etag);
    } catch (err) {
      console.error('PUT /api/workspace/canvases/:folderName failed:', err);
      res.status(500).json({ error: 'Failed to save canvas.yaml' });
    }
  });

  app.delete('/api/workspace/canvases/:folderName', async (req: Request, res: Response) => {
    try {
      await cache.deleteCanvas(req.params.folderName);
      res.json({ ok: true });
    } catch (err) {
      console.error('DELETE /api/workspace/canvases/:folderName failed:', err);
      res.status(500).json({ error: 'Failed to delete canvas folder' });
    }
  });

  app.post('/api/workspace/canvases/:folderName/assets/:category', async (req: Request, res: Response) => {
    try {
      const result = await cache.uploadAsset(
        req.params.folderName,
        req.params.category,
        String(req.body?.fileName ?? ''),
        String(req.body?.dataBase64 ?? ''),
      );
      res.status(201).json(result);
    } catch (err) {
      const status = (err as { statusCode?: number }).statusCode || 500;
      res.status(status).json({ error: err instanceof Error ? err.message : 'Failed to save asset file' });
    }
  });

  app.get('/api/workspace/canvases/:folderName/library', async (req: Request, res: Response) => {
    try {
      const entries = await cache.getLibrary(req.params.folderName);
      sendCompressedJson(req, res, { entries });
    } catch (err) {
      console.error('Library listing failed:', err);
      res.status(500).json({ error: 'Failed to list canvas library' });
    }
  });

  app.delete('/api/workspace/canvases/:folderName/assets/:category/*filePath', async (req: Request, res: Response) => {
    try {
      const rawParam = req.params.filePath as string | string[];
      const relFile = Array.isArray(rawParam) ? rawParam.join('/') : String(rawParam ?? '');
      await cache.deleteAsset(req.params.folderName, req.params.category, relFile);
      res.json({ ok: true });
    } catch (err) {
      const status = (err as { statusCode?: number }).statusCode || 500;
      res.status(status).json({ error: err instanceof Error ? err.message : 'Failed to delete asset file' });
    }
  });

  app.get('/api/workspace/hardware-io', async (req: Request, res: Response) => {
    try {
      const state = await cache.getHardwareIo();
      sendCompressedJson(req, res, { state });
    } catch (err) {
      console.error('GET /api/workspace/hardware-io failed:', err);
      res.status(500).json({ error: 'Failed to load hardware I/O settings' });
    }
  });

  app.put('/api/workspace/hardware-io', async (req: Request, res: Response) => {
    try {
      const state = req.body?.state as HardwareIoState | undefined;
      if (!state || typeof state !== 'object' || !state.audioDriver) {
        res.status(400).json({ error: 'Invalid hardware I/O payload' });
        return;
      }
      const saved = await cache.saveHardwareIo(state);
      sendCompressedJson(req, res, { ok: true, state: saved });
    } catch (err) {
      console.error('PUT /api/workspace/hardware-io failed:', err);
      res.status(500).json({ error: 'Failed to save hardware I/O settings' });
    }
  });

  app.get('/api/workspace/canvases/:folderName/assets/:category/*filePath', async (req: Request, res: Response) => {
    if (!ALLOWED_ASSET_CATEGORIES.has(req.params.category)) {
      res.status(400).json({ error: 'Invalid asset category' });
      return;
    }
    const rawParam = req.params.filePath as string | string[];
    const relFile = Array.isArray(rawParam) ? rawParam.join('/') : String(rawParam ?? '');
    const asset = await cache.getAsset(req.params.folderName, req.params.category, relFile);
    if (!asset) {
      res.status(404).json({ error: 'Asset not found' });
      return;
    }
    sendBinaryWithCaching(req, res, asset);
  });

  app.post('/api/workspace/canvases/:folderName/duplicate', async (req: Request, res: Response) => {
    try {
      const rec = await cache.duplicateCanvas(req.params.folderName);
      sendCompressedJson(req, res, { canvas: rec.canvas, yaml: rec.yaml }, 201, rec.etag);
    } catch (err) {
      console.error('Duplicate canvas failed:', err);
      res.status(500).json({ error: 'Failed to duplicate canvas' });
    }
  });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir, { maxAge: '1h', etag: true }));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Qwnsr workspace server running on http://localhost:${PORT} (GraphQL: /graphql)`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Qwnsr server:', err);
  process.exit(1);
});
