import { beforeEach, describe, expect, it, vi } from 'vitest';
import { YoutubeVideoStatsSchema, type YoutubeVideoStats } from '../../../contracts/youtube';
import { AppError } from '../../shared/errors';

// Số liệu cho Phòng Video (VCA): tóm tắt thuần + gom nhiều kênh (DB được giả lập, không cần MongoDB).
const db = vi.hoisted(() => ({ profiles: [] as { id: string; name: string }[], creds: new Map<string, unknown>(), videos: new Map<string, unknown[]>() }));
vi.mock('../channel', () => ({ listChannels: async () => db.profiles }));
vi.mock('./repo', () => ({ findCredential: async (id: string) => db.creds.get(id) ?? null, listVideoDocs: async (id: string) => db.videos.get(id) ?? [] }));
vi.mock('./analytics-service', () => ({ getStoredChannelDaily: async () => [] }));
vi.mock('./sync', () => ({ syncYoutubeChannel: vi.fn() }));

const { collectYoutubeVcaStats, summarizeYoutubeChannel, VCA_STATS_VIDEO_LIMIT } = await import('./vca-snapshot');

const NOW = new Date('2026-11-18T00:00:00.000Z');
function video(input: Partial<YoutubeVideoStats> & Pick<YoutubeVideoStats, 'videoId'>): YoutubeVideoStats {
  return YoutubeVideoStatsSchema.parse({ title: 'Video', publishedAt: '2026-11-08T00:00:00.000Z', durationSec: 600.4, isShort: false, privacy: 'public', viewCount: 1000, likeCount: 10, commentCount: 2, fetchedAt: NOW.toISOString(), ...input });
}
const ctx = () => ({ isCancelled: async () => false, appendLog: vi.fn(async () => undefined), reportProgress: vi.fn(async () => undefined) });

describe('summarizeYoutubeChannel', () => {
  it('keeps public videos newest first with views per day and no private data', () => {
    const daily = Array.from({ length: 56 }, (_, i) => ({ date: new Date(NOW.getTime() - (i + 1) * 86_400_000).toISOString().slice(0, 10), views: i < 28 ? 10 : 5, estimatedMinutesWatched: 30.4, averageViewDurationSec: 60, averageViewPercentage: 40, subscribersGained: 1, subscribersLost: 0 }));
    const out = summarizeYoutubeChannel({
      credential: { youtubeChannelId: 'UC1', title: 'Kênh Sử', handle: '@kenhsu', subscriberCount: 1200, lastSyncAt: NOW },
      daily: daily as never,
      videos: [video({ videoId: 'old', publishedAt: '2026-10-19T00:00:00.000Z', analytics: { lifetime: { averageViewPercentage: 41.26 } } }), video({ videoId: 'new' }), video({ videoId: 'hidden', privacy: 'private' })],
      now: NOW,
    });
    expect(out.videos.map((v) => v.id)).toEqual(['new', 'old']);
    expect(out.videos[0]).toMatchObject({ viewsPerDay: 100, durationSec: 600, avgViewPct: null });
    expect(out.videos[1]!.avgViewPct).toBe(41.3);
    expect(out).toMatchObject({ youtubeChannelId: 'UC1', handle: '@kenhsu', subscribers: 1200, syncedAt: NOW.toISOString(), error: '' });
    expect(out.last28.views).toBe(280);
    expect(out.previous28.views).toBe(140);
    expect(JSON.stringify(out)).not.toMatch(/token|refresh|email/iu);
  });

  it('caps the video list', () => {
    const many = Array.from({ length: VCA_STATS_VIDEO_LIMIT + 5 }, (_, i) => video({ videoId: 'v' + i }));
    expect(summarizeYoutubeChannel({ credential: { youtubeChannelId: 'UC1', title: null }, daily: [], videos: many, now: NOW }).videos).toHaveLength(VCA_STATS_VIDEO_LIMIT);
  });
});

describe('collectYoutubeVcaStats', () => {
  beforeEach(() => { db.profiles = []; db.creds.clear(); db.videos.clear(); });

  it('syncs connected channels, keeps going after one fails and skips unconnected ones', async () => {
    db.profiles = [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C' }, { id: 'd', name: 'D' }];
    db.creds.set('a', { youtubeChannelId: 'UCa', title: 'A', needsReconnect: false });
    db.creds.set('b', { youtubeChannelId: 'UCb', title: 'B', needsReconnect: false });
    db.creds.set('c', { youtubeChannelId: null, title: null, needsReconnect: false });
    db.creds.set('d', { youtubeChannelId: 'UCd', title: 'D', needsReconnect: true });
    db.videos.set('a', [video({ videoId: 'x' })]);
    const sync = vi.fn(async (id: string) => { if (id === 'b') throw new AppError('Đồng bộ sẽ vượt ngưỡng ước tính.', 429, 'YOUTUBE_QUOTA_LIMIT'); return { videos: 1, removed: 0, quotaUnits: 3 }; });
    const context = ctx();
    const out = await collectYoutubeVcaStats(context, { sync: sync as never, now: () => NOW });
    expect(sync.mock.calls.map((c) => c[0])).toEqual(['a', 'b']);
    expect(out.skipped).toBe(1);
    expect(out.channels.map((c) => [c.youtubeChannelId, c.error])).toEqual([['UCa', ''], ['UCb', 'Đồng bộ sẽ vượt ngưỡng ước tính.'], ['UCd', 'Cần kết nối lại YouTube cho kênh này trong video-tool.']]);
    expect(out.channels[0]!.videos).toHaveLength(1);
    expect(context.reportProgress).toHaveBeenLastCalledWith(100);
  });
});
