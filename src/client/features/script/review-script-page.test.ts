import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { getResumableChapterNo, getReviewStepperState, formatCliStatusVersion, qaReviewerDisplay, regenerationStatusLabel, shouldOfferOpeningHook } from './ReviewScriptPage';
import { countFinalizeResetData, finalizeResetConfirmationMessage, isFinalizeResetConflict } from './finalize-reset-counts';

describe('finalize reset confirmation', () => {
  it('counts replaced scenes and unique visual and audio files', () => {
    expect(countFinalizeResetData([
      { assetFileId: 'visual-1', audioFileId: 'audio-1', sfxFileId: 'audio-2', videoKeyframeFileId: null, videoTailFileId: null, depthMap: null },
      { assetFileId: 'visual-1', audioFileId: 'audio-1', sfxFileId: null, videoKeyframeFileId: 'visual-2', videoTailFileId: null, depthMap: { fileId: 'visual-3' } },
    ])).toEqual({ scenes: 2, visualFiles: 3, audioFiles: 2 });
  });

  it('states that references, timings, and prompts reset while stored files remain', () => {
    const message = finalizeResetConfirmationMessage({ scenes: 2, visualFiles: 3, audioFiles: 1 });
    expect(message).toContain('2');
    expect(message).toContain('3');
    expect(message).toContain('1');
    expect(message).toMatch(/tham chiếu/i);
    expect(message).toMatch(/thời gian căn chỉnh/i);
    expect(message).toMatch(/prompt/i);
    expect(message).toMatch(/vẫn.*ổ đĩa/i);
  });

  it('offers a confirmed retry only for the downstream-data conflict', async () => {
    expect(isFinalizeResetConflict(409, 'SCENES_HAVE_DOWNSTREAM_DATA')).toBe(true);
    expect(isFinalizeResetConflict(409, 'conflict')).toBe(false);
    expect(isFinalizeResetConflict(503, 'FINALIZE_BACKUP_UNAVAILABLE')).toBe(false);

    const source = await readFile('src/client/features/script/ReviewScriptPage.tsx', 'utf8');
    expect(source).toMatch(/isFinalizeResetConflict\(error\.status, error\.code\)[\s\S]*?window\.confirm\(finalizeResetConfirmationMessage\(counts\)\)[\s\S]*?api\.finalizeScript\(projectId, \{ confirmReset: true \}\)/);
  });

  it('keeps prompt-only scenes in scene counts without inventing file counts', () => {
    expect(countFinalizeResetData([{ sfxPrompt: 'Wind', motionPrompt: 'Tilt up' }])).toEqual({ scenes: 1, visualFiles: 0, audioFiles: 0 });
  });
});

describe('ReviewScriptPage stepper', () => {
  it('marks script generation as not started when there are no chapters or job', () => {
    expect(getReviewStepperState(0, 0, null)).toEqual({
      currentStep: 1,
      steps: [
        { label: 'Dàn ý', sub: 'Hoàn tất', state: 'done' },
        { label: 'Nháp kịch bản', sub: 'Chưa bắt đầu', state: 'active' },
        { label: 'Duyệt & tái tạo', sub: 'Chưa bắt đầu', state: 'todo' },
        { label: 'Chốt & chia cảnh', sub: 'Chưa bắt đầu', state: 'todo' },
      ],
    });
  });

  it('marks script generation as active while a chapter-generation job is running', () => {
    expect(getReviewStepperState(0, 0, 'job-1')).toEqual({
      currentStep: 1,
      steps: [
        { label: 'Dàn ý', sub: 'Hoàn tất', state: 'done' },
        { label: 'Nháp kịch bản', sub: 'Đang thực hiện', state: 'active' },
        { label: 'Duyệt & tái tạo', sub: 'Chưa bắt đầu', state: 'todo' },
        { label: 'Chốt & chia cảnh', sub: 'Chưa bắt đầu', state: 'todo' },
      ],
    });
  });

  it('advances to finalization after all chapters are approved', () => {
    expect(getReviewStepperState(2, 2, null)).toEqual({
      currentStep: 3,
      steps: [
        { label: 'Dàn ý', sub: 'Hoàn tất', state: 'done' },
        { label: 'Nháp kịch bản', sub: 'Hoàn tất', state: 'done' },
        { label: 'Duyệt & tái tạo', sub: 'Hoàn tất', state: 'done' },
        { label: 'Chốt & chia cảnh', sub: 'Sẵn sàng', state: 'active' },
      ],
    });
  });

  it('shows the approved chapter count while review is still active', () => {
    expect(getReviewStepperState(5, 2, null)).toEqual({
      currentStep: 2,
      steps: [
        { label: 'Dàn ý', sub: 'Hoàn tất', state: 'done' },
        { label: 'Nháp kịch bản', sub: 'Hoàn tất', state: 'done' },
        { label: 'Duyệt & tái tạo', sub: 'Đã duyệt 2/5', state: 'active' },
        { label: 'Chốt & chia cảnh', sub: 'Chưa bắt đầu', state: 'todo' },
      ],
    });
  });

  it('moves the active state to finalization once every chapter is approved', () => {
    expect(getReviewStepperState(3, 3, null).steps.map((step) => step.state)).toEqual([
      'done',
      'done',
      'done',
      'active',
    ]);
  });
});

describe('ReviewScriptPage opening hook action', () => {
  it('offers the hook only when chapter one does not already start with it', () => {
    expect(shouldOfferOpeningHook({ no: 1, paragraphs: ['Different first paragraph'] }, 'The opening hook.')).toBe(true);
    expect(shouldOfferOpeningHook({ no: 1, paragraphs: [' The opening hook. '] }, 'The opening hook.')).toBe(false);
    expect(shouldOfferOpeningHook({ no: 2, paragraphs: ['Different first paragraph'] }, 'The opening hook.')).toBe(false);
  });
});

describe('ReviewScriptPage resume action', () => {
  it('offers the first empty chapter only when no generation job is active', () => {
    const chapters = [
      { no: 1, paragraphs: ['Completed'] },
      { no: 2, paragraphs: [] },
      { no: 3, paragraphs: [] },
    ];
    expect(getResumableChapterNo(chapters, null)).toBe(2);
    expect(getResumableChapterNo(chapters, 'job-active')).toBeNull();
    expect(getResumableChapterNo([{ no: 1, paragraphs: ['Done'] }], null)).toBeNull();
  });

  it('labels the action with the first incomplete chapter and sends resume mode', async () => {
    const page = await readFile('src/client/features/script/ReviewScriptPage.tsx', 'utf8');
    expect(page).toContain('Viết tiếp từ chương {resumeChapterNo}');
    expect(page).toContain('api.generateScript(projectId, buildScriptGenerationRequest({ backend, cliModel, resume }))');
    expect(page).toContain("progress.status === 'cancelled' ? 'Đã hủy; bạn có thể viết tiếp từ chương còn trống.'");
  });

  it('offers API, local Claude CLI, and manual modes with availability, model, estimate, and shared progress labels', async () => {
    const source = await readFile('src/client/features/script/ReviewScriptPage.tsx', 'utf8');
    const progress = await readFile('src/client/shared/ui/blocking-progress.ts', 'utf8');
    const css = await readFile('src/client/features/script/ReviewScriptPage.module.css', 'utf8');

    expect(source).toContain('Tự động (API)');
    expect(source).toContain('Claude CLI (máy này)');
    expect(source).toContain('Thủ công');
    expect(source).toContain('Mặc định của Claude CLI');
    expect(source).toContain('cliStatusQuery.data?.available');
    expect(source).toContain('cliGenerationEstimate');
    expect(source).toContain('kind: backend === \'cli\' ? \'cli-script-generation\' : \'script-generation\'');
    expect(progress).toContain("'cli-script-generation': 'Đang viết kịch bản bằng Claude CLI'");
    expect(css).toContain('.generationEstimate');
  });
});

describe('ReviewScriptPage regeneration toolbar', () => {
  it('labels automatic and manual status chips', () => {
    expect(regenerationStatusLabel('automatic', 'deepseek')).toBe('Tự động bằng DeepSeek');
    expect(regenerationStatusLabel('automatic', 'claude')).toBe('Tự động bằng Claude');
    expect(regenerationStatusLabel('manual', 'deepseek')).toBe('Thủ công: tự dán JSON');
    expect(regenerationStatusLabel('cli', 'deepseek')).toBe('Claude CLI trên máy này');
  });
});

describe('ReviewScriptPage QA reviewer display', () => {
  it('shows the provider before QA and does not attribute a legacy result', () => {
    expect(qaReviewerDisplay('deepseek', null)).toEqual({
      lines: ['Tự động bằng DeepSeek'],
      hint: null,
    });
    expect(qaReviewerDisplay('claude', { issues: [] })).toEqual({
      lines: ['Đã kiểm tra: không có thông tin về model'],
      hint: null,
    });
  });

  it('shows the previous reviewer and next provider when the provider changed', () => {
    expect(qaReviewerDisplay('claude', { issues: [], reviewedBy: { provider: 'deepseek', model: 'deepseek-chat' } })).toEqual({
      lines: ['Lần kiểm tra trước: DeepSeek · deepseek-chat', 'Lần chạy tiếp theo: Claude'],
      hint: null,
    });
  });

  it('shows the same-provider result and the qualified caution hint', () => {
    expect(qaReviewerDisplay('deepseek', { issues: [], reviewedBy: { provider: 'deepseek', model: 'deepseek-chat' } })).toEqual({
      lines: ['Đã kiểm tra bằng: DeepSeek · deepseek-chat'],
      hint: 'Model kiểm tra có thể bỏ sót các lỗi giống model đã viết kịch bản nếu hai bên cùng nhà cung cấp. Hãy đối chiếu số liệu với tài liệu tham khảo.',
    });
  });

  it('labels a manually pasted result without a same-provider hint', () => {
    expect(qaReviewerDisplay('claude', { issues: [], reviewedBy: { provider: 'manual', model: 'Dán thủ công' } })).toEqual({
      lines: ['Đã kiểm tra: thủ công (dán JSON)'],
      hint: null,
    });
  });
});

describe('ReviewScriptPage version history layout', () => {
  it('keeps the history heading fixed while the version list scrolls within the side grid', async () => {
    const page = await readFile('src/client/features/script/ReviewScriptPage.tsx', 'utf8');
    const css = await readFile('src/client/features/script/ReviewScriptPage.module.css', 'utf8');

    expect(page).toContain('className={`${styles.panel} ${styles.historyPanel}`}');
    expect(page).toContain('<h2 className={styles.panelTitle} id="history-title"><Icon name="history" />Lịch sử phiên bản</h2>');
    expect(css).toContain('.historyPanel { width: 100%; max-width: 22rem; }');
    expect(css).toContain('max-height: min(60vh, 30rem);');
    expect(css).toContain('overflow-y: auto;');
    expect(css).toContain('padding-right: .35rem;');
    expect(css).toContain('scrollbar-width: thin;');
    expect(css).toContain('scrollbar-color: var(--border-2) var(--panel-2);');
  });
});

describe('bulk QA apply controls', () => {
  it('provides a keyboard menu, explicit confirmation, progress cancel, and guarded undo without changing per-issue actions', async () => {
    const page = await readFile('src/client/features/script/ReviewScriptPage.tsx', 'utf8');
    const dialog = await readFile('src/client/features/script/components/QaApplyAllDialog.tsx', 'utf8');
    const css = await readFile('src/client/features/script/components/QaApplyAllDialog.module.css', 'utf8');
    const issueCard = await readFile('src/client/features/script/components/QaIssueCard.tsx', 'utf8');

    expect(page).toContain('<QaApplyAllDialog');
    expect(page).toContain('disabled={bulkApplyDisabled}');
    expect(page).toContain("kind: 'qa-bulk-apply'");
    expect(page).toContain('isHardStopRegenerationError');
    expect(page).toContain('bulkUndoIsSafe');
    expect(page).toContain('bulkUndoRevisionMatches');
    expect(page).toContain('bulkUndoRevisionMatches(expectedBatchVersion, finishedProject.version, revisionTrackingCertain)');
    expect(page).toContain('Lượt đã chạy xong nhưng không thể xác minh bản hoàn tác an toàn.');
    expect(page).toContain('onCancel={cancelQaBulkApply}');
    expect(page).toContain('regenControllerRef.current?.abort();');
    expect(dialog).toContain('aria-haspopup="menu"');
    expect(dialog).toContain('role="menu"');
    expect(dialog).toContain('role="menuitem"');
    expect(dialog).toContain('Escape');
    expect(dialog).toContain('pointerdown');
    expect(dialog).toContain('Mức cao');
    expect(dialog).toContain('Cao + trung bình');
    expect(dialog).toContain('Toàn bộ');
    expect(dialog).toContain('Bắt đầu');
    expect(dialog).toContain('Huỷ');
    expect(dialog).toContain('Chỉ áp dụng các sửa cục bộ');
    expect(dialog).toContain('Tái tạo có thể diễn đạt lại chương');
    expect(dialog).toContain('Hoàn tác tất cả');
    expect(css).toContain('max-height: min(80vh, 48rem)');
    expect(css).toContain('overflow-y: auto');
    expect(css).toContain('position: sticky');
    expect(issueCard).toContain('Áp dụng gợi ý');
  });
});

describe('ReviewScriptPage theme tokens', () => {
  it('uses the shared dark-theme tokens instead of undefined light fallbacks', async () => {
    const css = await readFile('src/client/features/script/ReviewScriptPage.module.css', 'utf8');

    expect(css).not.toMatch(/var\(--(?:surface|surface-subtle|line|muted|accent)\b/);
    expect(css).toContain('var(--panel)');
    expect(css).toContain('var(--panel-2)');
    expect(css).toContain('var(--border)');
    expect(css).toContain('var(--text-3)');
    expect(css).toContain('var(--amber)');
  });

  it('renders finalization failures as a visible alert', async () => {
    const source = await readFile('src/client/features/script/ReviewScriptPage.tsx', 'utf8');

    expect(source).toContain('role="alert"');
    expect(source).toContain('finalizeError');
  });

  it('renders the QA reviewer metadata below the QA button', async () => {
    const source = await readFile('src/client/features/script/ReviewScriptPage.tsx', 'utf8');

    expect(source).toContain('qaReviewerDisplay');
    expect(source).toContain('Tự động bằng');
    expect(source).toContain('Đã kiểm tra bằng:');
    expect(source).toContain('Đã kiểm tra: không có thông tin về model');
    expect(source).toContain('Lần kiểm tra trước:');
    expect(source).toContain('Lần chạy tiếp theo:');
    expect(source).toContain("useState<'automatic' | 'manual'>('automatic')");
    expect(source).toContain('Lấy prompt QA');
    expect(source).toContain('Nhập kết quả QA');
    expect(source).toContain('getFinalQaManualPrompt');
    expect(source).toContain('importFinalQa');
    expect(source).toContain('QA_ISSUE_TYPES');
    expect(source).toContain('Thủ công: lấy prompt, dán vào AI bất kỳ, rồi dán JSON kết quả vào');
    expect(source).toContain('value={qaManualRaw}');
    expect(source).toContain('setQaManualError(error instanceof Error ? error.message');
    expect(source).toContain('setQaManualRaw(event.target.value)');
  });

  it('exposes the visible regeneration modes and manual chapter import controls', async () => {
    const source = await readFile('src/client/features/script/ReviewScriptPage.tsx', 'utf8');

    expect(source).toContain('regenMode');
    expect(source).toContain('aria-label="Chế độ tái tạo"');
    expect(source).toContain('regenerationStatusLabel');
    expect(source).toContain('Thủ công: tự dán JSON');
    expect(source).toContain('title={regenMode === \'manual\' ? manualRegenHelp : undefined}');
    expect(source).toContain('className={styles.regenModelHelp}');
    expect(source).toContain('{regenMode === \'manual\' ? manualRegenHelp');
    expect(source).not.toContain('Tái tạo tự động bằng');
    expect(source).not.toContain('Tái tạo thủ công: lấy prompt, dán vào AI bất kỳ, rồi dán JSON kết quả vào');
    expect(source).toContain('Lấy prompt tái tạo');
    expect(source).toContain('Claude CLI (máy này)');
    expect(source).toContain('api.regenerateWithClaudeCli');
    expect(source).toContain('api.getClaudeCliStatus');
    expect(source).toContain('Tái tạo bằng Claude CLI');
    expect(source).toContain('cliStatusQuery.data?.available === false');
    expect(source).toContain('Chế độ thủ công chỉ tái tạo từng chương');
    expect(source).toContain('{"paragraphs":[…],"chapterSummary":"…","avoidRepeating":[…],"persistentFactsNext":[…]}');
    expect(source).toContain('Đã nhập chương ${chapter.no}.');
  });

  it('keeps bulk regeneration instructions scoped and exposes review warnings', async () => {
    const source = await readFile('src/client/features/script/ReviewScriptPage.tsx', 'utf8');

    expect(source).toContain('instructionForChapter(instructionOrigin, regenInstruction, chapterId)');
    expect(source).toContain('openQaFixDialog(issue, match.chapter, false)');
    expect(source).not.toContain("setInstructionOrigin({ kind: 'qa', chapterId })");
    expect(source).toContain('Tái tạo ${regenerateAllIds.length} chương');
    expect(source).toContain('Bản cũ vẫn nằm trong lịch sử.');
    expect(source).toContain('Chọn ít nhất một chương để tái tạo.');
    expect(source).toContain('Cần xem lại: chương trước đã đổi');
    expect(source).toContain('chapter.reviewStatus === \'upstream-changed\'');
    expect(source).toContain('chapterWordBudgetNote(chapter)');
    expect(source).toContain('còn đánh dấu "cần xem lại"');
    expect(source).toContain("{ status: 'approved' });");
  });

  it('surfaces the manual regeneration result beside its chapter controls', async () => {
    const source = await readFile('src/client/features/script/ReviewScriptPage.tsx', 'utf8');
    const manualBoxIndex = source.indexOf('{manualRegen?.chapterId === chapter.id && <div ref={manualRegenBoxRef}');
    const chapterBodyIndex = source.indexOf('<div className={styles.chapterBody}');

    expect(manualBoxIndex).toBeGreaterThan(-1);
    expect(manualBoxIndex).toBeLessThan(chapterBodyIndex);
    expect(source).toContain('Chương ${chapter.no}: ${chapter.title}');
    expect(source).toContain('Bước 1: Sao chép prompt · Bước 2: dán vào AI bất kỳ · Bước 3: dán JSON kết quả vào ô rồi bấm "Nhập chương".');
    expect(source).toContain("manualRegenBusy ? 'Đang lấy prompt…'");
    expect(source).toContain('Lấy prompt tái tạo');
    expect(source).toContain('Đã tải prompt tái tạo chương ${chapter.no}. Sao chép rồi dán JSON kết quả vào ô bên dưới.');
    expect(source).toContain('onClick={() => setManualRegen(null)}>Đóng</Button>');
    expect(source).toContain('manualRegenTextareaRef');
    expect(source).toContain('manualRegenBoxRef.current?.scrollIntoView');
    expect(source).toContain("'(prefers-reduced-motion: reduce)'");
    expect(source).toContain('manualRegenTextareaRef.current?.focus()');
  });

  it('keeps QA controls in the side column and renders collapsible results above chapters', async () => {
    const source = await readFile('src/client/features/script/ReviewScriptPage.tsx', 'utf8');
    const resultPanelIndex = source.indexOf('qaResultsPanel');
    const chapterListIndex = source.indexOf('className={styles.chapterList}');
    expect(resultPanelIndex).toBeGreaterThan(-1);
    expect(resultPanelIndex).toBeLessThan(chapterListIndex);
    expect(source).toContain('QaIssueCard');
    expect(source).toContain('Kết quả QA có thể đã cũ vì kịch bản đã thay đổi. Chạy lại kiểm tra để cập nhật.');
    expect(source).toContain('Đã bỏ qua');
    expect(source).toContain('dismissedQaCount');
    expect(source).toContain('Kết quả QA không được lưu; chạy lại sau khi chỉnh kịch bản để cập nhật.');
    expect(source).toContain('qaResultsOpen');
    expect(source).toContain('qaLevelForAction');
    expect(source).toContain('scrollIntoView({ block: \'nearest\', behavior: prefersReducedMotion ? \'auto\' : \'smooth\' })');
  });

  it('renders visible QA issues inside their chapters with an unplaced fallback', async () => {
    const page = await readFile('src/client/features/script/ReviewScriptPage.tsx', 'utf8');
    const card = await readFile('src/client/features/script/components/QaIssueCard.tsx', 'utf8');

    expect(page).toContain('splitQaIssuesByChapter');
    expect(page).toContain('summarizeQaIssuesByChapter');
    expect(page).toContain('chaptersWithHighQaIssues');
    expect(page).toContain('qaPlacement.unplaced');
    expect(page).toContain('Thẻ không gắn được chương');
    expect(page).toContain('Kiểm tra cuối · {chapterQaIssues.length} thẻ');
    expect(page).toContain('QA {chapterQaSummary.total}');
    expect(page).toContain('focusQaChapter(chapter.id)');
    expect(page).toContain('chapterQaIssues.filter((issue) => issue.severity !== \'low\')');
    expect(page).toContain('defaultExpandedQaKeys');
    expect(page).toContain('collapsible={collapsible}');
    expect(page).toContain('chapterQaIssues.filter((issue) => issue.severity === \'low\').map((issue) => renderQaIssue(issue, true))');
    expect(card).toContain('collapsible?: boolean');
    expect(card).toContain('aria-expanded={bodyVisible}');
    expect(card).toContain('aria-controls={bodyId}');
    expect(card).toContain("bodyVisible ? 'Thu gọn' : 'Mở'");
    expect(card).toContain('const paragraphLabel = issue.paragraph ? `Đoạn ${issue.paragraph}` : \'Toàn chương\'');
    expect(card).not.toContain('qaIssueLocation');
    expect(card).toContain('thẻ QA ${issue.paragraph');
  });

  it('explains quote fallback reasons and reserves room above the sticky footer', async () => {
    const source = await readFile('src/client/features/script/components/QaIssueCard.tsx', 'utf8');
    const page = await readFile('src/client/features/script/ReviewScriptPage.tsx', 'utf8');
    const css = await readFile('src/client/features/script/ReviewScriptPage.module.css', 'utf8');

    expect(source).toContain('Không tìm thấy câu trích trong chương hiện tại, nên chuyển sang tái tạo.');
    expect(source).toContain('Câu trích xuất hiện nhiều lần trong chương, nên chuyển sang tái tạo.');
    expect(source).toContain('quoteMatch');
    expect(page).toContain('explainQuoteMatch');
    expect(css).toContain('--review-footer-control-height');
    expect(css).toContain('padding-bottom:');
    expect(css).toContain('background: var(--panel)');
    expect(css).toContain('.qaIssueToggleOpen :global(.ic) { transform: rotate(180deg); }');
    expect(css).not.toContain('rotate(90deg)');
  });

  it('wires the self-contained QA fix dialog without changing patch mode', async () => {
    const page = await readFile('src/client/features/script/ReviewScriptPage.tsx', 'utf8');
    const card = await readFile('src/client/features/script/components/QaIssueCard.tsx', 'utf8');
    const dialog = await readFile('src/client/features/script/components/QaFixDialog.tsx', 'utf8');
    const css = await readFile('src/client/features/script/components/QaFixDialog.module.css', 'utf8');

    expect(page).toContain('QaFixDialog');
    expect(page).toContain('findUndoSnapshotIndex');
    expect(page).toContain('setManualRegen(null);');
    expect(card).toContain('Chi tiết chương');
    expect(card).toContain('onDetails');
    expect(dialog).toContain('role="dialog"');
    expect(dialog).toContain('aria-modal="true"');
    expect(dialog).toContain('Bỏ qua thẻ này');
    expect(dialog).toContain('Tái tạo lại');
    expect(dialog).toContain('Dừng');
    expect(dialog).toContain('Nhập chương');
    expect(css).toContain('max-height: 90vh');
    expect(css).toContain('overflow: auto');
    expect(css).toContain('position: sticky');
  });

  it('shows manual length summaries, chapter quality notes, and a nonblocking reference preflight', async () => {
    const page = await readFile('src/client/features/script/ReviewScriptPage.tsx', 'utf8');
    const css = await readFile('src/client/features/script/ReviewScriptPage.module.css', 'utf8');

    expect(page).toContain('getReferenceCoverage');
    expect(page).toContain('referenceCoverage.charactersPerMinute} ký tự/phút; ngưỡng cảnh báo 500');
    expect(page).toContain('Bạn vẫn có thể tiếp tục tạo kịch bản.');
    expect(page).toContain('Nguồn mỏng — chương này dễ bị kéo dài');
    expect(page).toContain('aria-live="polite" aria-labelledby="manual-quality-title"');
    expect(page).toContain('outsideLengthRange');
    expect(page).toContain('Chương {chapter.chapterNo}: {chapter.words} / {chapter.targetWords} từ');
    expect(css).toContain('.thinSourceNote');
    expect(css).toContain('.manualQuality');
    expect(css).toContain('.qualityWarning');
  });
});

describe('first-time generation mode layout', () => {
  it('uses the shared mode panel and stable row structure for API, CLI, and manual modes', async () => {
    const page = await readFile('src/client/features/script/ReviewScriptPage.tsx', 'utf8');
    const css = await readFile('src/client/features/script/ReviewScriptPage.module.css', 'utf8');

    expect(page).toContain('className={styles.generationModes}');
    expect(page).toContain('className={styles.generationPanel}');
    expect(page).toContain('generationModeExplanation');
    expect(css).toContain('.generationPanel {');
    expect(css).toContain('.generationOptions {');
    expect(css).toContain('grid-template-columns: repeat(3, minmax(0, 1fr));');
    expect(css).toContain('.generationOptions { grid-template-columns: minmax(0, 1fr); }');
    expect(css).toContain('.generationInfo { min-height: 6.25rem; }');
    expect(css).toContain('.generationOptions { min-height: 9.2rem; }');
  });

  it('keeps the selected-mode explanations and generation accessibility identifiers', async () => {
    const page = await readFile('src/client/features/script/ReviewScriptPage.tsx', 'utf8');

    expect(page).toContain('Gửi yêu cầu đến nhà cung cấp và model AI đã chọn cho dự án.');
    expect(page).toContain('Dùng Claude Code CLI trên máy này; model CLI độc lập với cấu hình AI của dự án.');
    expect(page).toContain('Dán JSON bản thảo từ AI bất kỳ; ứng dụng sẽ kiểm tra trước khi nhập.');
    expect(page).toContain('name="generation-mode"');
    expect(page).toContain('id="review-provider"');
    expect(page).toContain('htmlFor="script-cli-model"');
    expect(page).toContain('id="script-cli-model"');
    expect(page).toContain('aria-label="Bản thảo thủ công"');
  });
});

describe('Claude CLI status version label', () => {
  it('removes redundant CLI product text from the version while keeping the status label readable', () => {
    expect(formatCliStatusVersion('2.1.294 (Claude Code)')).toBe('2.1.294');
    expect(formatCliStatusVersion('Claude Code 2.1.294 (Claude Code)')).toBe('2.1.294');
    expect(formatCliStatusVersion(null)).toBe('sẵn sàng');
  });
});
