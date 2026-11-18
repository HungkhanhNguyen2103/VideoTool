import { z } from 'zod';
import { RadarStandoutSchema, ResearchIdeaSchema, type RadarRequest, type ResearchIdea, type ResearchInsights, type ResearchRequest } from '../../../contracts/autopilot';
import type { ChatMessage } from '../../shared/ai/types';
import { parseJsonWithLeadingText } from '../../shared/claude-cli/json-output';
import { AppError } from '../../shared/errors';

export type ResearchChat = (messages: ChatMessage[]) => Promise<string>;

const ResponseSchema = z.object({ ideas: z.array(z.unknown()) });

function normalizeTitle(title: string): string {
  return title.normalize('NFC').toLocaleLowerCase('vi').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

export function buildResearchMessages(request: ResearchRequest, need: number, avoid: readonly string[]): ChatMessage[] {
  const vi = request.language === 'vi';
  const minutes = Math.max(1, Math.round(request.targetDurationSec / 60));
  return [
    {
      role: 'system',
      content: [
        'Bạn là biên tập viên nội dung video YouTube. Nhiệm vụ: nghiên cứu một chủ đề và đề xuất ý tưởng video cụ thể, có thật, kiểm chứng được.',
        'Dùng WebSearch/WebFetch để tìm sự kiện, nhân vật, số liệu có nguồn. Không bịa chi tiết; điều gì chưa chắc thì ghi rõ trong brief là cần kiểm chứng.',
        'Mỗi ý tưởng phải khác nhau rõ rệt (góc nhìn, nhân vật, thời điểm), không trùng các tiêu đề cần tránh.',
      ].join('\n'),
    },
    {
      role: 'user',
      content: [
        `Chủ đề: ${request.topic}`,
        `Số ý tưởng cần: ${need}`,
        `Thời lượng mỗi video: khoảng ${minutes} phút (${request.targetDurationSec} giây).`,
        `Ngôn ngữ tiêu đề và brief: ${vi ? 'tiếng Việt' : 'English'}.`,
        avoid.length ? `Tiêu đề cần tránh (đã làm rồi):\n${avoid.slice(0, 200).map((t) => `- ${t}`).join('\n')}` : '',
        '',
        'Trả về đúng một JSON: {"ideas":[{"title":"tiêu đề video hấp dẫn, tối đa 100 ký tự","brief":"3-6 câu: câu chuyện chính, các mốc/sự kiện, số liệu có nguồn, góc kể, cái kết; đủ để viết kịch bản","sources":["url nguồn đã đọc"]}]}',
      ].filter(Boolean).join('\n'),
    },
  ];
}

/** Số liệu YouTube của chính kênh: video tốt / kém gần đây → làm thêm kiểu tốt, tránh kiểu kém. */
function performanceLines(performance: RadarRequest['performance']): string[] {
  if (!performance || (!performance.good.length && !performance.weak.length)) return [];
  const row = (v: { title: string; views: number | null; viewsPerDay: number | null }) => `- ${v.title}${v.views !== null ? ` (${v.views} lượt xem` + (v.viewsPerDay !== null ? `, ~${v.viewsPerDay}/ngày)` : ')') : ''}`;
  return [
    'Kết quả gần đây của kênh mình (số liệu YouTube thật):',
    ...(performance.good.length ? ['Video tốt (làm thêm theo hướng này):', ...performance.good.map(row)] : []),
    ...(performance.weak.length ? ['Video kém (tránh chủ đề / cách kể giống vậy):', ...performance.weak.map(row)] : []),
    'Dùng kết quả này cùng công thức đối thủ để chọn ý tưởng; giữ định vị riêng của kênh, không lặp lại cùng một khuôn.',
  ];
}

/** Radar đối thủ: lượt đầu rút công thức + ý tưởng; lượt sau (nếu thiếu) chỉ xin thêm ý tưởng theo công thức đã có. */
export function buildRadarMessages(request: ResearchRequest & { radar: RadarRequest }, need: number, avoid: readonly string[], insights: ResearchInsights | null): ChatMessage[] {
  const vi = request.language === 'vi';
  const minutes = Math.max(1, Math.round(request.targetDurationSec / 60));
  const ideaShape = '{"title":"tiêu đề video, tối đa 100 ký tự","brief":"3-6 câu: câu chuyện chính, mốc/sự kiện, số liệu có nguồn, góc kể, cái kết","sources":["url đã đọc"],"why":"1-2 câu: hợp công thức nào của đối thủ, khác họ ở đâu"}';
  return [
    {
      role: 'system',
      content: [
        'Bạn là chuyên gia phân tích kênh YouTube đối thủ và biên tập viên nội dung.',
        'Dùng tìm kiếm web để xem các kênh đối thủ: video nổi bật gần đây (lượt xem, ngày đăng), rồi rút ra "công thức": chủ đề, kiểu hook mở đầu, cấu trúc kể, độ dài, cách đặt tiêu đề và thumbnail.',
        'Đề xuất ý tưởng MỚI cho kênh của mình theo công thức đó nhưng có góc riêng: không chép tiêu đề hay nội dung của đối thủ, không trùng tiêu đề cần tránh, mỗi ý tưởng khác nhau rõ rệt.',
        'Không bịa số liệu: lượt xem/ngày đăng không chắc thì để trống; chi tiết chưa kiểm chứng thì ghi rõ trong brief.',
      ].join('\n'),
    },
    {
      role: 'user',
      content: [
        `Kênh của mình: ${request.radar.channel}`,
        `Định vị / chủ đề kênh: ${request.topic}`,
        `Kênh đối thủ:\n${request.radar.competitors.map((c) => `- ${c}`).join('\n')}`,
        `Số ý tưởng cần: ${need}`,
        `Thời lượng mỗi video: khoảng ${minutes} phút (${request.targetDurationSec} giây).`,
        `Ngôn ngữ: ${vi ? 'tiếng Việt' : 'English'}.`,
        avoid.length ? `Tiêu đề cần tránh (đã làm hoặc đã có trên các kênh của mình):\n${avoid.slice(0, 200).map((t) => `- ${t}`).join('\n')}` : '',
        ...performanceLines(request.radar.performance),
        insights ? `Công thức đã rút ra từ lượt trước:\n${insights.formula.map((f) => `- ${f}`).join('\n')}` : '',
        '',
        insights
          ? `Trả về đúng một JSON: {"ideas":[${ideaShape}]}`
          : `Trả về đúng một JSON: {"insights":{"summary":"2-4 câu tóm tắt đối thủ đang thắng nhờ gì","formula":["mỗi dòng một điểm công thức: chủ đề / hook / cấu trúc / độ dài / tiêu đề / thumbnail"],"standouts":[{"title":"video nổi bật","channel":"kênh","views":"lượt xem","published":"ngày đăng","url":"link"}]},"ideas":[${ideaShape}]}`,
      ].filter(Boolean).join('\n'),
    },
  ];
}

const RadarResponseSchema = z.object({ ideas: z.array(z.unknown()).default([]), insights: z.unknown().optional() });

function cleanList(value: unknown, max: number, maxLen: number): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string').map((item) => item.trim()).filter(Boolean).map((item) => item.slice(0, maxLen)).slice(0, max);
}

/** Đọc "công thức rút ra" thoáng: bỏ phần hỏng thay vì vứt cả lượt. */
export function normalizeInsights(value: unknown): ResearchInsights | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as { summary?: unknown; formula?: unknown; standouts?: unknown };
  const summary = typeof raw.summary === 'string' ? raw.summary.trim().slice(0, 1500) : '';
  const formula = cleanList(raw.formula, 12, 300);
  const standouts = (Array.isArray(raw.standouts) ? raw.standouts : []).flatMap((item) => {
    const parsed = RadarStandoutSchema.safeParse(item && typeof item === 'object'
      ? Object.fromEntries(Object.entries(item as Record<string, unknown>).map(([k, v]) => [k, typeof v === 'number' ? String(v) : typeof v === 'string' ? v.slice(0, k === 'url' ? 400 : k === 'title' ? 200 : 120) : v]))
      : item);
    return parsed.success ? [parsed.data] : [];
  }).slice(0, 15);
  if (!summary && !formula.length && !standouts.length) return null;
  return { summary, formula, standouts };
}

/** Radar đối thủ: trả về công thức rút ra + tối đa `count` ý tưởng mới không trùng. Gọi tối đa 3 lượt nếu thiếu. */
export async function researchRadar(request: ResearchRequest, chat: ResearchChat, log: (message: string) => Promise<void> = async () => undefined): Promise<{ ideas: ResearchIdea[]; insights: ResearchInsights | null }> {
  if (!request.radar) throw new AppError('Thiếu thông tin kênh đối thủ cho radar.', 400, 'AUTOPILOT_RADAR_MISSING');
  const radarRequest = request as ResearchRequest & { radar: RadarRequest };
  const seen = new Set(request.avoidTitles.map(normalizeTitle));
  const ideas: ResearchIdea[] = [];
  let insights: ResearchInsights | null = null;
  for (let round = 1; round <= 3 && ideas.length < request.count; round += 1) {
    const need = request.count - ideas.length;
    await log(`Radar lượt ${round}: đang hỏi AI xem kênh đối thủ (cần thêm ${need} ý tưởng)…`);
    const raw = await chat(buildRadarMessages(radarRequest, need, [...request.avoidTitles, ...ideas.map((idea) => idea.title)], insights));
    let parsed: z.infer<typeof RadarResponseSchema>;
    try {
      parsed = RadarResponseSchema.parse(parseJsonWithLeadingText(raw, () => undefined));
    } catch {
      await log(`Radar lượt ${round}: AI trả về sai định dạng, thử lại.`);
      continue;
    }
    insights ??= normalizeInsights(parsed.insights);
    const added = collectIdeas(parsed.ideas, seen, ideas, request.count);
    await log(`Radar lượt ${round}: thêm ${added} ý tưởng (đã có ${ideas.length}/${request.count})${insights ? `, công thức ${insights.formula.length} điểm` : ''}.`);
  }
  if (ideas.length === 0) throw new AppError('Radar không ra ý tưởng nào dùng được.', 422, 'AUTOPILOT_RESEARCH_EMPTY');
  return { ideas, insights };
}

function collectIdeas(candidates: readonly unknown[], seen: Set<string>, ideas: ResearchIdea[], limit: number): number {
  let added = 0;
  for (const candidate of candidates) {
    const idea = ResearchIdeaSchema.safeParse(candidate);
    if (!idea.success) continue;
    const key = normalizeTitle(idea.data.title);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    ideas.push(idea.data);
    added += 1;
    if (ideas.length >= limit) break;
  }
  return added;
}

/** Thử nguồn chính (agy); lỗi/treo/hết lượt thì chuyển hẳn sang nguồn dự phòng (Claude Code) cho các lượt còn lại. */
export function chatWithFallback(primary: ResearchChat | null, fallback: () => Promise<ResearchChat>, log: (message: string) => Promise<void> = async () => undefined): ResearchChat {
  let usePrimary = primary !== null;
  let backup: ResearchChat | null = null;
  return async (messages) => {
    if (usePrimary && primary) {
      try {
        return await primary(messages);
      } catch (error) {
        usePrimary = false;
        await log(`agy không dùng được (${error instanceof Error ? error.message.slice(0, 200) : String(error)}), chuyển sang Claude Code.`);
      }
    }
    backup ??= await fallback();
    return backup(messages);
  };
}

/** Nghiên cứu chủ đề, trả về tối đa `count` ý tưởng không trùng nhau và không trùng tiêu đề cần tránh. Gọi tối đa 3 lượt nếu thiếu. */
export async function researchIdeas(request: ResearchRequest, chat: ResearchChat, log: (message: string) => Promise<void> = async () => undefined): Promise<ResearchIdea[]> {
  const seen = new Set(request.avoidTitles.map(normalizeTitle));
  const ideas: ResearchIdea[] = [];
  for (let round = 1; round <= 3 && ideas.length < request.count; round += 1) {
    const need = request.count - ideas.length;
    await log(`Lượt nghiên cứu ${round}: đang hỏi AI tìm trên web (cần thêm ${need} ý tưởng)…`);
    const raw = await chat(buildResearchMessages(request, need, [...request.avoidTitles, ...ideas.map((idea) => idea.title)]));
    let parsed: z.infer<typeof ResponseSchema>;
    try {
      parsed = ResponseSchema.parse(parseJsonWithLeadingText(raw, () => undefined));
    } catch {
      await log(`Lượt nghiên cứu ${round}: AI trả về sai định dạng, thử lại.`);
      continue;
    }
    let added = 0;
    for (const candidate of parsed.ideas) {
      const idea = ResearchIdeaSchema.safeParse(candidate);
      if (!idea.success) continue;
      const key = normalizeTitle(idea.data.title);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      ideas.push(idea.data);
      added += 1;
      if (ideas.length >= request.count) break;
    }
    await log(`Lượt nghiên cứu ${round}: thêm ${added} ý tưởng (đã có ${ideas.length}/${request.count}).`);
  }
  if (ideas.length === 0) throw new AppError('Nghiên cứu không ra ý tưởng nào dùng được.', 422, 'AUTOPILOT_RESEARCH_EMPTY');
  return ideas;
}
