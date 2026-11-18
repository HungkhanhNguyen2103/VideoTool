import { describe, expect, it } from 'vitest';
import { ResearchRequestSchema } from '../../../contracts/autopilot';
import { chatWithFallback, normalizeInsights, researchRadar } from './research';

// Radar đối thủ + chuyển nguồn agy -> Claude (không cần MongoDB).
describe('radar', () => {
  const request = ResearchRequestSchema.parse({
    topic: 'Lịch sử chiến tranh, kể kiểu điều tra', count: 2, targetDurationSec: 900, avoidTitles: ['Bí ẩn trận Điện Biên Phủ'],
    radar: { channel: 'Kênh Sử Việt', competitors: ['https://youtube.com/@doithu1', '@doithu2'] },
  });

  it('extracts the formula once, then asks only for more ideas when short', async () => {
    const replies = [
      'Kết quả:\n{"insights":{"summary":"Đối thủ thắng nhờ hook bí ẩn.","formula":["Hook: câu hỏi bí ẩn trong 10 giây đầu","Độ dài 15-20 phút", 3],"standouts":[{"title":"Vụ án X","channel":"Đối thủ 1","views":1200000,"published":"2026-10-01","url":"https://youtube.com/watch?v=a"},{"title":""}]},"ideas":[{"title":"Bí ẩn trận Điện Biên Phủ","brief":"Trùng tiêu đề cần tránh, phải bỏ."},{"title":"Cuộc rút quân bí mật năm 1954","brief":"Kể lại cuộc rút quân theo kiểu hồ sơ điều tra.","why":"Hook bí ẩn như đối thủ."}]}',
      '{"ideas":[{"title":"Đường dây tình báo H63","brief":"Câu chuyện mạng lưới tình báo H63 ở Củ Chi."}]}',
    ];
    const prompts: string[] = [];
    const result = await researchRadar(request, async (messages) => { prompts.push(messages.map((m) => m.content).join('\n')); return replies.shift() ?? ''; });
    expect(result.ideas.map((idea) => idea.title)).toEqual(['Cuộc rút quân bí mật năm 1954', 'Đường dây tình báo H63']);
    expect(result.ideas[0]!.why).toBe('Hook bí ẩn như đối thủ.');
    expect(result.insights).toEqual({
      summary: 'Đối thủ thắng nhờ hook bí ẩn.',
      formula: ['Hook: câu hỏi bí ẩn trong 10 giây đầu', 'Độ dài 15-20 phút'],
      standouts: [{ title: 'Vụ án X', channel: 'Đối thủ 1', views: '1200000', published: '2026-10-01', url: 'https://youtube.com/watch?v=a' }],
    });
    expect(prompts[0]).toContain('@doithu2');
    expect(prompts[0]).toContain('"insights"');
    expect(prompts[1]).not.toContain('"insights"');
    expect(prompts[1]).toContain('Hook: câu hỏi bí ẩn trong 10 giây đầu');
    expect(prompts[1]).toContain('Cuộc rút quân bí mật năm 1954');
  });

  it('fails without usable ideas and needs competitors', async () => {
    await expect(researchRadar(request, async () => '{"insights":{"summary":"x"},"ideas":[]}')).rejects.toThrow('Radar không ra');
    await expect(researchRadar(ResearchRequestSchema.parse({ topic: 'abc', count: 1, targetDurationSec: 60 }), async () => '')).rejects.toThrow('đối thủ');
    expect(() => ResearchRequestSchema.parse({ topic: 'abc', count: 1, targetDurationSec: 60, radar: { channel: 'K', competitors: [] } })).toThrow();
  });

  it('feeds own channel results (good / weak videos) into the radar prompt', async () => {
    const withPerf = ResearchRequestSchema.parse({ ...request, radar: { ...request.radar, performance: { good: [{ title: 'Trận Bạch Đằng', views: 52000, viewsPerDay: 1700.5 }], weak: [{ title: 'Thành cổ Loa', views: 300 }] } } });
    const prompts: string[] = [];
    await researchRadar(withPerf, async (messages) => { prompts.push(messages.map((m) => m.content).join('\n')); return '{"insights":{"summary":"s"},"ideas":[{"title":"Ý tưởng A","brief":"Brief đủ dài cho ý tưởng A."},{"title":"Ý tưởng B","brief":"Brief đủ dài cho ý tưởng B."}]}'; });
    expect(prompts[0]).toContain('Video tốt');
    expect(prompts[0]).toContain('Trận Bạch Đằng (52000 lượt xem, ~1700.5/ngày)');
    expect(prompts[0]).toContain('Video kém');
    expect(prompts[0]).toContain('- Thành cổ Loa (300 lượt xem)');
    const plain: string[] = [];
    await researchRadar(request, async (messages) => { plain.push(messages.map((m) => m.content).join('\n')); return '{"insights":{"summary":"s"},"ideas":[{"title":"Ý tưởng C","brief":"Brief đủ dài cho ý tưởng C."},{"title":"Ý tưởng D","brief":"Brief đủ dài cho ý tưởng D."}]}'; });
    expect(plain[0]).not.toContain('Kết quả gần đây của kênh mình');
  });

  it('ignores empty insights', () => {
    expect(normalizeInsights({ summary: ' ', formula: [], standouts: [] })).toBeNull();
    expect(normalizeInsights('x')).toBeNull();
  });

  it('falls back to Claude for good once agy fails', async () => {
    const used: string[] = [];
    const logs: string[] = [];
    let built = 0;
    const chat = chatWithFallback(async () => { used.push('agy'); throw new Error('agy quá thời gian (300 giây).'); }, async () => { built += 1; return async () => { used.push('claude'); return '{}'; }; }, async (m) => { logs.push(m); });
    await chat([]);
    await chat([]);
    expect(used).toEqual(['agy', 'claude', 'claude']);
    expect(built).toBe(1);
    expect(logs[0]).toContain('chuyển sang Claude Code');
  });

  it('keeps using agy while it works', async () => {
    const used: string[] = [];
    const chat = chatWithFallback(async () => { used.push('agy'); return '{}'; }, async () => { throw new Error('không được gọi'); });
    await chat([]);
    await chat([]);
    expect(used).toEqual(['agy', 'agy']);
  });
});

