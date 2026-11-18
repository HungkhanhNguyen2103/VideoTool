import type { VcaChannelStats, VcaStatsVideo, VcaStatsWindow } from '../../../contracts/autopilot';
import type { YoutubeChannelDaily, YoutubeVideoStats } from '../../../contracts/youtube';
import { listChannels } from '../channel';
import { AppError } from '../../shared/errors';
import { getViewsPerDay } from './analysis';
import { getStoredChannelDaily } from './analytics-service';
import { buildYoutubeOverviewWindows, type YoutubeOverviewWindowMetrics } from './channel-overview';
import { findCredential, listVideoDocs } from './repo';
import { syncYoutubeChannel, type YoutubeSyncJobContext } from './sync';

/**
 * Số liệu cho Phòng Video (VCA AI): đồng bộ các kênh đã kết nối (OAuth chỉ đọc) rồi rút gọn thành bản tóm tắt an toàn.
 * Không gửi token, email, đường dẫn máy hay dữ liệu thô của Google.
 */
export const VCA_STATS_VIDEO_LIMIT = 40;

type SnapshotCredential = { youtubeChannelId: string | null; title: string | null; handle?: string; subscriberCount?: number | null; lastSyncAt?: Date };

const round = (value: number | null, digits = 0) => value === null || !Number.isFinite(value) ? null : Number(value.toFixed(digits));
function windowOf(metrics: YoutubeOverviewWindowMetrics): VcaStatsWindow {
  return { views: metrics.views, watchMinutes: round(metrics.estimatedMinutesWatched), subsGained: metrics.subscribersGained };
}
function avgViewPct(video: YoutubeVideoStats): number | null {
  const value = (video.analytics.lifetime as { averageViewPercentage?: number | null } | undefined)?.averageViewPercentage;
  return typeof value === 'number' && Number.isFinite(value) ? round(value, 1) : null;
}

/** Thuần (không đọc DB): một kênh → bản tóm tắt; video công khai mới nhất trước, tối đa VCA_STATS_VIDEO_LIMIT. */
export function summarizeYoutubeChannel(input: { credential: SnapshotCredential; daily: readonly YoutubeChannelDaily[]; videos: readonly YoutubeVideoStats[]; error?: string; now?: Date }): VcaChannelStats {
  const now = input.now ?? new Date();
  const windows = buildYoutubeOverviewWindows(input.daily, now);
  const videos: VcaStatsVideo[] = input.videos
    .filter((video) => video.privacy === 'public')
    .sort((a, b) => (b.publishedAt ?? '').localeCompare(a.publishedAt ?? ''))
    .slice(0, VCA_STATS_VIDEO_LIMIT)
    .map((video) => ({
      id: video.videoId,
      title: video.title.slice(0, 200),
      publishedAt: video.publishedAt,
      durationSec: Math.round(video.durationSec),
      isShort: video.isShort,
      views: video.viewCount,
      likes: video.likeCount,
      comments: video.commentCount,
      viewsPerDay: round(getViewsPerDay(video, now), 1),
      avgViewPct: avgViewPct(video),
    }));
  return {
    youtubeChannelId: input.credential.youtubeChannelId ?? '',
    title: (input.credential.title ?? '').slice(0, 120),
    handle: (input.credential.handle ?? '').slice(0, 120),
    subscribers: input.credential.subscriberCount ?? null,
    last28: windowOf(windows.last28),
    previous28: windowOf(windows.previous28),
    syncedAt: input.credential.lastSyncAt ? input.credential.lastSyncAt.toISOString() : null,
    error: (input.error ?? '').slice(0, 300),
    videos,
  };
}

/** Đồng bộ lần lượt từng kênh đã kết nối (lỗi một kênh không dừng kênh khác) rồi tóm tắt từ dữ liệu đã lưu. */
export async function collectYoutubeVcaStats(
  context: YoutubeSyncJobContext,
  deps: { sync?: typeof syncYoutubeChannel; now?: () => Date } = {},
): Promise<{ channels: VcaChannelStats[]; skipped: number }> {
  const sync = deps.sync ?? syncYoutubeChannel;
  const profiles = await listChannels();
  const channels: VcaChannelStats[] = [];
  let skipped = 0;
  for (const [index, profile] of profiles.entries()) {
    if (await context.isCancelled()) break;
    const before = await findCredential(profile.id);
    if (!before?.youtubeChannelId) { skipped++; continue; }
    let error = '';
    if (before.needsReconnect) error = 'Cần kết nối lại YouTube cho kênh này trong video-tool.';
    else {
      try {
        await sync(profile.id, {
          isCancelled: context.isCancelled,
          appendLog: context.appendLog,
          reportProgress: async (pct) => context.reportProgress(Math.round(((index + pct / 100) / profiles.length) * 95)),
        });
      } catch (caught) {
        error = caught instanceof AppError ? caught.message : 'Đồng bộ YouTube không thành công.';
        await context.appendLog(`Kênh "${profile.name}": ${error}`);
      }
    }
    const credential = (await findCredential(profile.id)) ?? before;
    const [daily, videos] = await Promise.all([getStoredChannelDaily(profile.id), listVideoDocs(profile.id, { removed: { $ne: true } })]);
    channels.push(summarizeYoutubeChannel({ credential, daily, videos, error, now: deps.now?.() }));
  }
  await context.reportProgress(100);
  return { channels, skipped };
}
