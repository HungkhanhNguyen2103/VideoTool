#!/usr/bin/env node
// Cai che do "AI tu dung": cai goi Remotion rieng cho ai-reel/ va tai NGUYEN cac repo ky nang (khong sua) vao ai-reel/vendor/.
//   node ai-reel/setup.mjs            -> cai / cap nhat
// Repo: madhavsomani/animation-skills (MIT), ioekou/video-shotcraft- (Apache-2.0), remotion-dev/skills (ky nang chinh thuc),
//       ali-abassi/remotion-templates (KHONG co license: chi tai ve may nay de tham khao, dung ca nhan; khong dua vao repo).
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const VENDOR = path.join(HERE, 'vendor');
const REPOS = [
  { dir: 'animation-skills', url: 'https://github.com/madhavsomani/animation-skills.git' },
  { dir: 'video-shotcraft', url: 'https://github.com/ioekou/video-shotcraft-.git', sparse: ['SKILL.md', 'references', 'template/src', 'README.md', 'LICENSE'] },
  { dir: 'remotion-skills', url: 'https://github.com/remotion-dev/skills.git' },
  { dir: 'remotion-templates', url: 'https://github.com/ali-abassi/remotion-templates.git', sparse: ['SKILL.md', 'README.md', 'src', 'examples'] },
];
const run = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' && cmd === 'npm' });

console.log('== 1/2 Cai goi Remotion cho ai-reel/ (rieng, khong dung toi video-tool)');
run('npm', ['install', '--no-audit', '--no-fund'], HERE);

console.log('== 2/2 Tai repo ky nang vao ai-reel/vendor/');
mkdirSync(VENDOR, { recursive: true });
for (const r of REPOS) {
  const dest = path.join(VENDOR, r.dir);
  try {
    if (existsSync(path.join(dest, '.git'))) {
      run('git', ['-C', dest, 'pull', '--ff-only', '-q'], HERE);
    } else {
      rmSync(dest, { recursive: true, force: true });
      run('git', ['clone', '-q', '--depth', '1', ...(r.sparse ? ['--filter=blob:none', '--sparse'] : []), r.url, dest], HERE);
      if (r.sparse) run('git', ['-C', dest, 'sparse-checkout', 'set', '--no-cone', ...r.sparse], HERE);
    }
    console.log(`   ok  ${r.dir}`);
  } catch (error) {
    console.log(`   LOI ${r.dir}: ${error.message}`);
  }
}
console.log('Xong. Phong cach co the chon: ten thu muc trong ai-reel/vendor/animation-skills/skills/ (vd case-file-explainer, declassified-dossier).');
