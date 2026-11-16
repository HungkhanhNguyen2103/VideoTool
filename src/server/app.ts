import path from 'node:path';
import express, { type Express } from 'express';
import { getDb } from './db/client';
import { errorHandler } from './error-handler';
import { createProjectRouter } from './modules/project';
import { jobRouter } from './modules/job';
import { enqueueJob, getActiveJobByType, getActiveJobDetailsByType } from './modules/job';
import { configureFileStore, configureVisualStylePacks, configureVisualStyleSamples, createFileStoreService, fileStoreRouter, visualStylePacksRouter, visualStyleSamplesRouter } from './modules/file-store';
import { createScriptCliStatusRouter, createScriptRouter } from './modules/script';
import { assetRouter, configureAssetModule } from './modules/asset';
import { autopilotRouter } from './modules/autopilot';
import { configureVideoModule, createVideoRouter } from './modules/video';
import { configureSeoModule, createSeoRouter } from './modules/seo';
import { NotFound } from './shared/errors';
import { assertChannelExists, createChannelRouter } from './modules/channel';
import { createYoutubeProjectRouter, createYoutubeRouter, getYoutubeConnection } from './modules/youtube';
import { loadConfig, type Config } from './config';

export type AppOptions = {
  /** Absolute directory served under /files. */
  filesDir: string;
  /** Stable output directory used by the Remotion bundle. */
  remotionPublicDir?: string;
  /** Optional Remotion concurrency override; undefined keeps Remotion's default. */
  remotionConcurrency?: number;
  /** H.264 constant rate factor for Remotion; defaults to 22. */
  remotionCrf?: number;
  /** Absolute path of the built SPA (dist/client). null = do not serve it (development). */
  clientDir: string | null;
  youtubeConfig?: Config;
};

export function createApp(options: AppOptions): Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: false }));
  configureFileStore(options.filesDir);
  configureVisualStyleSamples(options.filesDir);
  configureVisualStylePacks(options.filesDir);
  configureAssetModule(options.filesDir, async (projectId, sceneId) => {
    if (await getActiveJobByType(projectId, 'generate-depth-map', sceneId)) return;
    await enqueueJob({ type: 'generate-depth-map', projectId, payload: { projectId, sceneId } });
  });
  configureVideoModule(options.filesDir, options.remotionPublicDir, options.remotionConcurrency, options.remotionCrf);
  configureSeoModule(options.filesDir);

  app.get('/api/health', async (_req, res) => {
    await getDb().command({ ping: 1 });
    res.json({ ok: true, db: true });
  });

  const fileStore = createFileStoreService(options.filesDir);
  app.use('/api/project', createProjectRouter({
    beforeDelete: async (project) => fileStore.deleteProjectFiles(project.id, [project.renderFileId, project.draftRenderFileId, project.logoFileId, project.seo.thumbnail.fileId]),
    assertChannelExists,
  }));
  const youtubeConfig = options.youtubeConfig ?? loadConfig();
  app.use('/api/channels', createChannelRouter({ getYoutubeConnection: (channelId) => getYoutubeConnection(channelId, youtubeConfig) }));
  app.use('/api/youtube', createYoutubeRouter({ config: youtubeConfig, enqueueJob, getActiveJob: getActiveJobByType }));
  app.use('/api/project', createYoutubeProjectRouter(youtubeConfig));
  app.use('/api/project', createScriptRouter({ enqueueJob, getActiveJob: getActiveJobDetailsByType, storeFinalizationBackup: fileStore.storeFile }));
  app.use('/api/script', createScriptCliStatusRouter());
  app.use('/api/project', fileStoreRouter);
  app.use('/api/project', assetRouter);
  app.use('/api/autopilot', autopilotRouter);
  app.use('/api/project', createVideoRouter({ enqueueJob }));
  app.use('/api/project', createSeoRouter({ enqueueJob, getActiveJob: getActiveJobDetailsByType, config: youtubeConfig }));
  app.use('/api/visual-style-samples', visualStyleSamplesRouter);
  app.use('/api/visual-style-packs', visualStylePacksRouter);
  app.use('/api/job', jobRouter);

  app.use('/api', (_req, _res, next) => next(new NotFound('Không tìm thấy đường dẫn.')));

  app.use('/files', express.static(options.filesDir));
  app.use('/files', (_req, _res, next) => next(new NotFound('Không tìm thấy tệp.')));

  if (options.clientDir) {
    const indexHtml = path.join(options.clientDir, 'index.html');
    app.use(express.static(options.clientDir));
    // SPA fallback: must stay after every API/static route and before the error handler.
    app.use((req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') return next();
      res.sendFile(indexHtml, (err) => err && next(err));
    });
  }

  app.use(errorHandler);
  return app;
}
