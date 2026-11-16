import { z } from 'zod';
import { ResearchIdeaSchema, type ResearchIdea, type ResearchRequest } from '../../../contracts/autopilot';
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

/** Nghiên cứu chủ đề, trả về tối đa `count` ý tưởng không trùng nhau và không trùng tiêu đề cần tránh. Gọi tối đa 3 lượt nếu thiếu. */
export async function researchIdeas(request: ResearchRequest, chat: ResearchChat, log: (message: string) => Promise<void> = async () => undefined): Promise<ResearchIdea[]> {
  const seen = new Set(request.avoidTitles.map(normalizeTitle));
  const ideas: ResearchIdea[] = [];
  for (let round = 1; round <= 3 && ideas.length < request.count; round += 1) {
    const need = request.count - ideas.length;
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
