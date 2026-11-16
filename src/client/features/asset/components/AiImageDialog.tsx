import { useEffect, useRef, useState } from 'react';
import {
  IMAGE_MODELS,
  IMAGE_PROVIDER_LABELS,
  IMAGE_PROVIDERS,
  type ImageGenerationEstimate,
  type ImageGenerationScope,
  type ImageProvider,
} from '../../../../contracts/image-generation';
import { Button } from '../../../shared/ui/Button';
import * as api from '../api';
import styles from './AiImageDialog.module.css';

export type AiImageDialogProps = {
  projectId: string;
  open: boolean;
  disabled?: boolean;
  onClose: () => void;
  onStart: (input: { provider: ImageProvider; model: string; scope: ImageGenerationScope; useStyleReferences: boolean }) => Promise<void>;
};

const PROVIDER_NOTES: Record<ImageProvider, string> = {
  'codex-cli': 'Dùng gói ChatGPT đã đăng nhập bằng `codex login` trên máy chạy tool. Không tốn thêm tiền API, chạy lần lượt từng ảnh (~1 phút/ảnh), bị giới hạn lượt theo gói.',
  gemini: 'Gemini API (Nano Banana). Nhanh, nhận ảnh mẫu style pack để giữ đồng bộ phong cách. Cần GEMINI_API_KEY trong .env.',
  openai: 'OpenAI Images API. Chỉ gửi mô tả phong cách (không gửi ảnh mẫu). Cần OPENAI_API_KEY trong .env.',
  xai: 'Grok Imagine API. Chỉ gửi mô tả phong cách (không gửi ảnh mẫu). Cần XAI_API_KEY trong .env.',
};

const STORAGE_KEY = 'vt.aiImage.last';

function readLast(): { provider: ImageProvider; model: string } {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as { provider?: string; model?: string } | null;
    const provider = IMAGE_PROVIDERS.find((value) => value === raw?.provider);
    if (provider && IMAGE_MODELS[provider].some((option) => option.id === raw?.model)) return { provider, model: raw!.model! };
  } catch { /* ignore */ }
  return { provider: 'codex-cli', model: IMAGE_MODELS['codex-cli'][0]!.id };
}

export function AiImageDialog({ projectId, open, disabled, onClose, onStart }: AiImageDialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const [provider, setProvider] = useState<ImageProvider>(() => readLast().provider);
  const [model, setModel] = useState(() => readLast().model);
  const [scope, setScope] = useState<ImageGenerationScope>('missing');
  const [useStyleReferences, setUseStyleReferences] = useState(true);
  const [estimate, setEstimate] = useState<ImageGenerationEstimate | null>(null);
  const [estimateError, setEstimateError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    setEstimateError(null);
    api.estimateAiImages(projectId, { provider, model, scope })
      .then((value) => { if (alive) setEstimate(value); })
      .catch((error: unknown) => { if (alive) setEstimateError(error instanceof Error ? error.message : 'Không tải được ước tính.'); });
    return () => { alive = false; };
  }, [open, projectId, provider, model, scope]);

  const models = IMAGE_MODELS[provider];
  const option = models.find((candidate) => candidate.id === model) ?? models[0]!;
  const configured = estimate?.configured[provider] ?? true;
  const count = estimate?.sceneCount ?? 0;

  function changeProvider(next: ImageProvider): void {
    setProvider(next);
    setModel(IMAGE_MODELS[next][0]!.id);
  }

  async function start(): Promise<void> {
    setStarting(true);
    try {
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ provider, model: option.id })); } catch { /* ignore */ }
      await onStart({ provider, model: option.id, scope, useStyleReferences });
    } finally { setStarting(false); }
  }

  return (
    <dialog ref={ref} className={styles.dialog} aria-labelledby="ai-image-title" onClose={onClose}>
      <div className={styles.body}>
        <div className={styles.head}>
          <div><h2 id="ai-image-title" className={styles.title}>Tạo ảnh AI</h2><p className={styles.sub}>Tạo ảnh cho các scene ảnh đang bật từ visual prompt và phong cách của dự án.</p></div>
          <Button size="sm" onClick={onClose}>Đóng</Button>
        </div>
        <div className={styles.grid}>
          <label className={styles.field}><span className={styles.label}>Nguồn tạo ảnh</span>
            <select aria-label="Nguồn tạo ảnh" className={styles.input} value={provider} onChange={(event) => changeProvider(event.target.value as ImageProvider)}>
              {IMAGE_PROVIDERS.map((value) => <option key={value} value={value}>{IMAGE_PROVIDER_LABELS[value]}{estimate && !estimate.configured[value] ? ' (chưa có key)' : ''}</option>)}
            </select>
          </label>
          <label className={styles.field}><span className={styles.label}>Model</span>
            <select aria-label="Model ảnh" className={styles.input} value={option.id} onChange={(event) => setModel(event.target.value)}>
              {models.map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.label}</option>)}
            </select>
          </label>
        </div>
        <p className={styles.note}>{PROVIDER_NOTES[provider]}</p>
        <fieldset className={styles.scope}>
          <legend className={styles.label}>Phạm vi</legend>
          <label><input type="radio" name="ai-image-scope" checked={scope === 'missing'} onChange={() => setScope('missing')} /> Chỉ scene chưa có ảnh</label>
          <label><input type="radio" name="ai-image-scope" checked={scope === 'all'} onChange={() => setScope('all')} /> Tạo lại tất cả (thay ảnh cũ)</label>
        </fieldset>
        <label className={styles.check}><input type="checkbox" checked={useStyleReferences} disabled={option.maxReferences === 0} onChange={(event) => setUseStyleReferences(event.target.checked)} /> Gửi ảnh mẫu style pack {option.maxReferences === 0 ? '(model này không nhận ảnh mẫu)' : `(tối đa ${option.maxReferences} ảnh)`}</label>
        <div className={styles.summary} role="status">
          {estimateError ? <span className={styles.warn}>{estimateError}</span> : estimate ? <>
            <strong>{count} scene sẽ tạo ảnh</strong>
            <span>{option.usdPerImage > 0 ? `Ước tính ~${estimate.usdEstimate.toFixed(2)} USD (${option.usdPerImage} USD/ảnh)` : 'Không tốn phí API (dùng gói ChatGPT)'}</span>
            {estimate.missingPromptCount > 0 && <span className={styles.warn}>{estimate.missingPromptCount} scene chưa có visual prompt sẽ bị bỏ qua. Bấm "Tạo visual prompt" trước.</span>}
            {!configured && <span className={styles.warn}>Chưa cấu hình key cho nguồn này trong .env của máy chạy tool.</span>}
          </> : <span>Đang tính…</span>}
        </div>
        <div className={styles.actions}>
          <Button size="sm" onClick={onClose}>Huỷ</Button>
          <Button size="sm" variant="amber" busy={starting} disabled={disabled || starting || !configured || count === 0} onClick={() => void start()}>Tạo {count} ảnh</Button>
        </div>
      </div>
    </dialog>
  );
}
