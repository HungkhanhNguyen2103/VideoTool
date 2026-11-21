import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { ScenesValidationError } from './validation';
import type { BusinessScene, ScenesDocument } from './schema';

export type AssetRightsStatus = 'CLEARED' | 'PLACEHOLDER' | 'UNCLEARED';
export type AssetRightsRecord = { assetPath: string; status: AssetRightsStatus };
export type AssetReference = { assetPath: string; sceneId: string; field: string };

export class RightsRefusalError extends Error {
  constructor(readonly assetPaths: string[]) {
    super(`Final render refused: assets must be CLEARED in assets-rights.md: ${assetPaths.join(', ')}`);
    this.name = 'RightsRefusalError';
  }
}

function canonicalAssetPath(value: string): string {
  const normalized = value.trim().replace(/\\/g, '/').replace(/^`|`$/g, '').replace(/^assets\//, '');
  const segments = normalized.split('/');
  if (!normalized || normalized.startsWith('/') || segments.some((segment) => segment === '' || segment === '.' || segment === '..')) {
    throw new Error('asset path must be a non-empty relative path beneath assets/');
  }
  return segments.join('/');
}

export function collectSceneAssetReferences(scenes: ReadonlyArray<BusinessScene>): AssetReference[] {
  const references: AssetReference[] = [];
  for (const scene of scenes) {
    if (scene.type === 'sticker-row') {
      scene.items.forEach((item, index) => references.push({
        assetPath: item.asset,
        sceneId: scene.id,
        field: `items.${index}.asset`,
      }));
    } else if (scene.type === 'photo') {
      references.push({ assetPath: scene.photo.asset, sceneId: scene.id, field: 'photo.asset' });
      scene.mascot.poses.forEach((pose, index) => references.push({
        assetPath: `mascot/rua-so_${pose.pose}.png`,
        sceneId: scene.id,
        field: `mascot.poses.${index}.pose`,
      }));
    } else if (scene.type === 'timeline') {
      scene.events.forEach((event, index) => { if (event.asset) references.push({ assetPath: event.asset, sceneId: scene.id, field: `events.${index}.asset` }); });
    } else if (scene.type === 'framed-photo' || scene.type === 'footage' || scene.type === 'photo-callout') {
      references.push({ assetPath: scene.asset, sceneId: scene.id, field: 'asset' });
    } else if (scene.type === 'focus') {
      scene.mascot.poses.forEach((pose, index) => references.push({
        assetPath: `mascot/rua-so_${pose.pose}.png`,
        sceneId: scene.id,
        field: `mascot.poses.${index}.pose`,
      }));
    }
  }
  return references;
}

function parseRightsRows(markdown: string): Map<string, AssetRightsStatus> {
  const records = new Map<string, AssetRightsStatus>();
  for (const line of markdown.split(/\r?\n/u)) {
    if (!line.includes('|')) continue;
    const cells = line.split('|').map((cell) => cell.trim()).filter((cell, index, all) => !(cell === '' && (index === 0 || index === all.length - 1)));
    if (cells.length < 2 || /^[-: ]+$/u.test(cells[0] ?? '')) continue;
    const fileCell = (cells[0] ?? '').replace(/`/g, '').trim();
    if (!fileCell) continue;
    let assetPath: string;
    try {
      assetPath = canonicalAssetPath(fileCell);
    } catch {
      continue;
    }
    const statusCell = cells.at(-1) ?? '';
    const status: AssetRightsStatus = /PLACEHOLDER/iu.test(statusCell)
      ? 'PLACEHOLDER'
      : /^CLEARED\b/u.test(statusCell)
        ? 'CLEARED'
        : 'UNCLEARED';
    const key = assetPath.toLocaleLowerCase('en-US');
    const previous = records.get(key);
    if (previous && previous !== status) {
      throw new Error(`assets-rights.md has conflicting rows for ${assetPath}.`);
    }
    records.set(key, status);
  }
  return records;
}

async function resolveAssetPath(runDir: string, assetPath: string, reference: AssetReference, file: string): Promise<string> {
  let canonical: string;
  try {
    canonical = canonicalAssetPath(assetPath);
  } catch (error) {
    throw new ScenesValidationError([`${file}: scene ${reference.sceneId} field ${reference.field}: ${error instanceof Error ? error.message : String(error)}`]);
  }
  const runRoot = await realpath(runDir);
  const assetRoot = path.join(runRoot, 'assets');
  const targetPath = path.resolve(assetRoot, ...canonical.split('/'));
  const lexicalRelative = path.relative(assetRoot, targetPath);
  if (!lexicalRelative || lexicalRelative === '..' || lexicalRelative.startsWith(`..${path.sep}`) || path.isAbsolute(lexicalRelative)) {
    throw new ScenesValidationError([`${file}: scene ${reference.sceneId} field ${reference.field}: asset path must point to a file beneath assets/.`]);
  }
  try {
    const actualPath = await realpath(targetPath);
    const actualRelative = path.relative(await realpath(assetRoot), actualPath);
    if (!actualRelative || actualRelative === '..' || actualRelative.startsWith(`..${path.sep}`) || path.isAbsolute(actualRelative)) {
      throw new Error('resolves outside assets/');
    }
    if (!(await stat(actualPath)).isFile()) throw new Error('is not a file');
    return actualPath;
  } catch (error) {
    throw new ScenesValidationError([`${file}: scene ${reference.sceneId} field ${reference.field}: asset ${canonical} ${error instanceof Error ? error.message : String(error)}.`]);
  }
}

function safeRunFile(runDir: string, relativePath: string, file: string, field: string): string {
  if (path.isAbsolute(relativePath) || relativePath.includes('\\') || relativePath.split('/').some((segment) => segment === '' || segment === '.' || segment === '..')) {
    throw new ScenesValidationError([`${file}: field ${field}: path must be a relative path inside the run folder.`]);
  }
  const resolved = path.resolve(runDir, ...relativePath.split('/'));
  const relative = path.relative(path.resolve(runDir), resolved);
  if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new ScenesValidationError([`${file}: field ${field}: path must remain inside the run folder.`]);
  }
  return resolved;
}

export async function validateSceneAssetsAndRights(
  runDir: string,
  document: ScenesDocument,
  scenesFile: string,
  mode: 'draft' | 'final',
): Promise<{ assetPaths: string[]; rights: AssetRightsRecord[]; absoluteAssets: Map<string, string> }> {
  const uniqueReferences = new Map<string, AssetReference>();
  for (const reference of collectSceneAssetReferences(document.scenes)) {
    let assetPath: string;
    try {
      assetPath = canonicalAssetPath(reference.assetPath);
    } catch (error) {
      throw new ScenesValidationError([`${scenesFile}: scene ${reference.sceneId} field ${reference.field}: ${error instanceof Error ? error.message : String(error)}`]);
    }
    const key = assetPath.toLocaleLowerCase('en-US');
    if (!uniqueReferences.has(key)) uniqueReferences.set(key, { ...reference, assetPath });
  }
  const references = [...uniqueReferences.values()];
  const absoluteAssets = new Map<string, string>();
  for (const reference of references) {
    const canonical = canonicalAssetPath(reference.assetPath);
    absoluteAssets.set(canonical, await resolveAssetPath(runDir, canonical, reference, scenesFile));
  }

  const rightsPath = safeRunFile(runDir, document.rights, scenesFile, 'rights');
  let markdown: string;
  try {
    markdown = await readFile(rightsPath, 'utf8');
  } catch (error) {
    const assets = references.map((reference) => canonicalAssetPath(reference.assetPath));
    if (mode === 'final') throw new RightsRefusalError(assets);
    throw new ScenesValidationError([`${scenesFile}: field rights: cannot read ${document.rights}: ${error instanceof Error ? error.message : String(error)}`]);
  }

  let records: Map<string, AssetRightsStatus>;
  try {
    records = parseRightsRows(markdown);
  } catch (error) {
    throw new ScenesValidationError([`${document.rights}: ${error instanceof Error ? error.message : String(error)}`]);
  }
  const rights: AssetRightsRecord[] = [];
  const missing: string[] = [];
  const notCleared: string[] = [];
  for (const reference of references) {
    const status = records.get(reference.assetPath.toLocaleLowerCase('en-US'));
    if (!status) {
      missing.push(reference.assetPath);
      continue;
    }
    rights.push({ assetPath: reference.assetPath, status });
    if (status !== 'CLEARED') notCleared.push(reference.assetPath);
  }
  if (mode === 'final' && (missing.length > 0 || notCleared.length > 0)) {
    throw new RightsRefusalError([...new Set([...missing, ...notCleared])]);
  }
  if (missing.length > 0) {
    const missingErrors = references
      .filter((reference) => missing.includes(reference.assetPath))
      .map((reference) => `${scenesFile}: scene ${reference.sceneId} field ${reference.field}: asset ${reference.assetPath} has no rights row in ${document.rights}.`);
    throw new ScenesValidationError(missingErrors);
  }
  return { assetPaths: references.map((reference) => reference.assetPath), rights, absoluteAssets };
}
