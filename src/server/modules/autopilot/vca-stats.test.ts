import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RadarRequestSchema, VcaPollSchema } from '../../../contracts/autopilot';

// Yêu cầu số liệu YouTube từ VCA: xếp đúng một job, báo mã job qua ack (job module giả lập, không cần MongoDB).
const jobs = vi.hoisted(() => ({ active: null as { id: string } | null, enqueued: [] as unknown[] }));
vi.mock('../job', () => ({
  enqueueJob: vi.fn(async (input: unknown) => { jobs.enqueued.push(input); return { id: 'job-' + jobs.enqueued.length }; }),
  getActiveJobByType: vi.fn(async () => jobs.active),
  cancelJob: vi.fn(),
}));
vi.mock('./service', () => ({ listAutopilotRuns: async () => [], startAutoProduce: vi.fn(), resumeAutoProduce: vi.fn() }));

const { handleVcaPoll, reportVcaStats, setVcaReporter } = await import('./vca-link');

describe('VCA stats request', () => {
  beforeEach(() => { jobs.active = null; jobs.enqueued = []; });

  it('enqueues one stats job and acknowledges it', async () => {
    const calls: [string, unknown][] = [];
    await handleVcaPoll(async (path, body) => { calls.push([path, body]); return {}; }, VcaPollSchema.parse({ stats: true }));
    expect(jobs.enqueued).toEqual([{ type: 'autopilot-stats', projectId: 'autopilot', maxAttempts: 1, payload: { projectId: 'autopilot' } }]);
    expect(calls).toEqual([['ack', { research: [], items: [], stats: 'job-1' }]]);
  });

  it('reuses a running stats job and stays quiet when nothing is asked', async () => {
    jobs.active = { id: 'running' };
    const calls: [string, unknown][] = [];
    const call = async (path: string, body: Record<string, unknown>) => { calls.push([path, body]); return {}; };
    await handleVcaPoll(call, VcaPollSchema.parse({ stats: true }));
    await handleVcaPoll(call, VcaPollSchema.parse({}));
    expect(jobs.enqueued).toEqual([]);
    expect(calls).toEqual([['ack', { research: [], items: [], stats: 'running' }]]);
  });

  it('accepts radar performance from VCA and posts stats to the stats endpoint', async () => {
    expect(RadarRequestSchema.parse({ channel: 'K', competitors: ['@x'], performance: { good: [{ title: 'T', views: 5, viewsPerDay: 1 }], weak: [] } }).performance!.good[0]!.title).toBe('T');
    expect(VcaPollSchema.parse({}).stats).toBe(false);
    const sent: [string, unknown][] = [];
    setVcaReporter(async (path, body) => { sent.push([path, body]); return {}; });
    await reportVcaStats({ channels: [], error: 'x' });
    setVcaReporter(null);
    await reportVcaStats({ channels: [] });
    expect(sent).toEqual([['stats', { channels: [], error: 'x' }]]);
  });
});
