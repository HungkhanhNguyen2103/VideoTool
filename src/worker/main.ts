import { ConfigError, loadConfig } from '../server/config';
import { closeDb, connectDb } from '../server/db/client';
import { claimAndRun, recoverStaleJobs, type JobHandler } from '../server/modules/job';
import { configureVideoModule } from '../server/modules/video';
import { configureAssetModule } from '../server/modules/asset';
import { configureFileStore, configureVisualStylePacks } from '../server/modules/file-store';
import { enqueueJob, getActiveJobByType } from '../server/modules/job';
import { createVcaCall, startVcaLink } from '../server/modules/autopilot';
import { logger } from '../server/shared/logger';

export type WorkerLoopOptions = {
  workerId: string;
  handlers: Record<string, JobHandler>;
  pollMs?: number;
  recover?: () => Promise<unknown>;
  claimAndRun?: (handlers: Record<string, JobHandler>, workerId: string) => Promise<boolean>;
};

export function createWorkerLoop(options: WorkerLoopOptions) {
  let closing = false;
  let timer: NodeJS.Timeout | null = null;
  let currentTick: Promise<void> | null = null;
  const recover = options.recover ?? recoverStaleJobs;
  const runClaim = options.claimAndRun ?? claimAndRun;

  const tick = async (): Promise<void> => {
    if (currentTick) return currentTick;
    currentTick = (async () => {
      await recover();
      while (!closing) {
        const ran = await runClaim(options.handlers, options.workerId);
        if (!ran) break;
      }
    })().finally(() => { currentTick = null; });
    return currentTick;
  };

  const start = (): void => {
    void tick();
    if (options.pollMs !== undefined) timer = setInterval(() => { void tick(); }, options.pollMs);
  };

  const stop = async (): Promise<void> => {
    closing = true;
    if (timer) clearInterval(timer);
    const running = currentTick;
    if (running) await running;
  };

  return { tick, start, stop, isClosing: () => closing };
}

async function main(): Promise<void> {
  const config = loadConfig();
  await connectDb(config.MONGODB_URI, config.MONGODB_DB);
  configureFileStore(config.FILES_DIR);
  configureVisualStylePacks(config.FILES_DIR);
  // Worker cũng ghi ảnh cảnh (Tạo ảnh AI) nên cần cùng cấu hình kho tệp và hàng đợi depth map như web.
  configureAssetModule(config.FILES_DIR, async (projectId, sceneId) => {
    if (await getActiveJobByType(projectId, 'generate-depth-map', sceneId)) return;
    await enqueueJob({ type: 'generate-depth-map', projectId, payload: { projectId, sceneId } });
  });
  configureVideoModule(config.FILES_DIR, config.REMOTION_PUBLIC_DIR, config.REMOTION_CONCURRENCY, config.REMOTION_CRF);
  logger.info('worker started');

  const { jobHandlers } = await import('./registry');
  const loop = createWorkerLoop({ workerId: `worker-${process.pid}`, handlers: jobHandlers, pollMs: config.WORKER_POLL_MS });
  loop.start();
  // Phòng Video của VCA AI: chỉ chạy khi .env có VCA_URL và VCA_LINK_SECRET (do video-link.ps1 ghi).
  const vcaLink = config.VCA_URL && config.VCA_LINK_SECRET
    ? startVcaLink({ call: createVcaCall({ url: config.VCA_URL, secret: config.VCA_LINK_SECRET }), log: (message) => logger.info(message) })
    : null;
  if (vcaLink) logger.info(`VCA: đang kết nối ${config.VCA_URL}`);

  const shutdown = (signal: string) => {
    logger.info(`${signal} received, worker shutting down`);
    const force = setTimeout(() => process.exit(1), 10_000);
    force.unref();
    void Promise.all([loop.stop(), vcaLink?.stop()]).then(() => closeDb()).finally(() => process.exit(0));
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

if (process.env.NODE_ENV !== 'test') {
  main().catch((err: unknown) => {
    if (err instanceof ConfigError) logger.error(err.message);
    else logger.error('worker failed to start', err);
    process.exit(1);
  });
}
