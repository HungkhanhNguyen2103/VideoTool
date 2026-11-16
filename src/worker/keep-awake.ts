import { spawn, type ChildProcess } from 'node:child_process';
import { logger } from '../server/shared/logger';

/**
 * Giữ Windows không ngủ trong lúc chạy lô video (SetThreadExecutionState qua một PowerShell nền).
 * Trả về hàm nhả. Trên hệ điều hành khác không làm gì.
 */
export function keepSystemAwake(platform: NodeJS.Platform = process.platform): () => void {
  if (platform !== 'win32') return () => undefined;
  const script = [
    "$sig = '[DllImport(\"kernel32.dll\")] public static extern uint SetThreadExecutionState(uint esFlags);'",
    "$api = Add-Type -MemberDefinition $sig -Name Power -Namespace VideoTool -PassThru",
    // ES_CONTINUOUS | ES_SYSTEM_REQUIRED: máy không ngủ, màn hình vẫn được tắt.
    '$null = $api::SetThreadExecutionState([uint32]"0x80000001")',
    'while ($true) { Start-Sleep -Seconds 3600 }',
  ].join('; ');
  let child: ChildProcess | null = null;
  try {
    child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { stdio: 'ignore', windowsHide: true });
    child.on('error', (error) => logger.warn(`keep-awake: ${error.message}`));
  } catch (error) {
    logger.warn(`keep-awake: ${error instanceof Error ? error.message : String(error)}`);
  }
  return () => { if (child && child.exitCode === null) child.kill(); };
}
