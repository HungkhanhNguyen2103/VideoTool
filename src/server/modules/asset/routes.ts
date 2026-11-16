import { Router } from 'express';
import { z } from 'zod';
import { SceneAssetSlotSchema, VideoDistributionApplyRequestSchema, VideoDistributionRequestSchema } from '../../../contracts/asset';
import { getProject, patchProjectScene, setProjectScenesAssetType } from '../project';
import { AppError, FieldAppError } from '../../shared/errors';
import { GenerateImagesRequestSchema } from '../../../contracts/image-generation';
import { enqueueJob, getActiveJobByType } from '../job';
import { assertImageProviderConfigured, estimateImageGeneration } from './image-job';
import { uploadAssetZip, uploadSceneAssetFiles } from '../../shared/upload';
import { applyVideoDistribution, exportScenesJson, fitSceneToClip, importAssetsFromZip, previewVideoDistribution, removeSceneAsset, requestDepthMapsForImageScenes, uploadSceneAssets } from './service';

const PatchSceneSchema = z.object({
  narration: z.string().trim().min(1).max(2000).optional(),
  visualPrompt: z.string().optional(),
  assetType: z.enum(['image', 'video']).optional(),
  sfxPrompt: z.string().optional(),
  motionPrompt: z.string().optional(),
  expectedVersion: z.number().int().positive().optional(),
}).refine((value) => Object.keys(value).some((key) => key !== 'expectedVersion'), { message: 'At least one scene field is required.' });
const AssetTypeSchema = z.object({ assetType: z.enum(['image', 'video']) });
const FitToClipSchema = z.object({ expectedVersion: z.number().int().positive() }).strict();

function validationFields(error: z.ZodError): { path: string; message: string }[] {
  return error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message }));
}

export const assetRouter = Router();

assetRouter.get('/:id/scenes/export-json', async (req, res) => {
  const project = await getProject(String(req.params.id));
  res.setHeader('Content-Disposition', 'attachment; filename="scenes-export.json"');
  res.json(exportScenesJson(project));
});

assetRouter.get('/:id/scenes/generate-images/estimate', async (req, res) => {
  const project = await getProject(String(req.params.id));
  res.json(estimateImageGeneration(project, req.query));
});

assetRouter.post('/:id/scenes/generate-images', async (req, res) => {
  const parsed = GenerateImagesRequestSchema.safeParse(req.body ?? {});
  if (!parsed.success) throw new FieldAppError('Dữ liệu không hợp lệ.', 422, 'validation_error', validationFields(parsed.error));
  const project = await getProject(String(req.params.id));
  const active = await getActiveJobByType(project.id, 'generate-images');
  if (active) { res.status(200).json({ jobId: active.id }); return; }
  assertImageProviderConfigured(parsed.data.provider);
  const job = await enqueueJob({ type: 'generate-images', projectId: project.id, payload: { projectId: project.id, ...parsed.data } });
  res.status(201).json({ jobId: job.id });
});

assetRouter.post('/:id/scenes/import-assets', uploadAssetZip, async (req, res) => {
  const projectId = String(req.params.id);
  await getProject(projectId);
  const file = req.file;
  if (!file) throw new AppError('File is required.', 400, 'FILE_REQUIRED');
  if (file.mimetype !== 'application/zip' && file.mimetype !== 'application/x-zip-compressed') {
    throw new AppError('File type not supported.', 400, 'INVALID_FILE_TYPE');
  }
  res.json(await importAssetsFromZip(projectId, file.buffer));
});

assetRouter.post('/:id/scenes/:sceneId/assets', uploadSceneAssetFiles, async (req, res) => {
  res.json(await uploadSceneAssets(String(req.params.id), String(req.params.sceneId), (req.files as Express.Multer.File[] | undefined) ?? []));
});

assetRouter.delete('/:id/scenes/:sceneId/assets', async (req, res) => {
  const parsed = SceneAssetSlotSchema.safeParse(req.query.slot);
  if (!parsed.success) throw new FieldAppError('Dữ liệu không hợp lệ.', 422, 'validation_error', validationFields(parsed.error));
  res.json(await removeSceneAsset(String(req.params.id), String(req.params.sceneId), parsed.data));
});

assetRouter.patch('/:id/scenes/:sceneId', async (req, res) => {
  const parsed = PatchSceneSchema.safeParse(req.body);
  if (!parsed.success) {
    const hasNarrationError = parsed.error.issues.some((issue) => issue.path[0] === 'narration');
    if (hasNarrationError) throw new FieldAppError('Dữ liệu không hợp lệ.', 422, 'validation_error', validationFields(parsed.error));
    throw parsed.error;
  }
  const { expectedVersion, ...patch } = parsed.data;
  res.json(await patchProjectScene(String(req.params.id), String(req.params.sceneId), patch, expectedVersion));
});

assetRouter.post('/:id/scenes/:sceneId/fit-to-clip', async (req, res) => {
  const parsed = FitToClipSchema.safeParse(req.body);
  if (!parsed.success) throw new FieldAppError('Dữ liệu không hợp lệ.', 422, 'validation_error', validationFields(parsed.error));
  res.json(await fitSceneToClip(String(req.params.id), String(req.params.sceneId), parsed.data.expectedVersion));
});

assetRouter.post('/:id/scenes/set-asset-type', async (req, res) => {
  const body = AssetTypeSchema.parse(req.body);
  const projectId = String(req.params.id);
  const project = await setProjectScenesAssetType(projectId, body.assetType);
  if (body.assetType === 'image') await requestDepthMapsForImageScenes(projectId);
  res.json(project);
});

assetRouter.post('/:id/scenes/video-distribution/preview', async (req, res) => {
  const parsed = VideoDistributionRequestSchema.safeParse(req.body);
  if (!parsed.success) throw new FieldAppError('Dữ liệu không hợp lệ.', 422, 'validation_error', validationFields(parsed.error));
  res.json(await previewVideoDistribution(String(req.params.id), parsed.data.targetPercent));
});

assetRouter.post('/:id/scenes/video-distribution/apply', async (req, res) => {
  const parsed = VideoDistributionApplyRequestSchema.safeParse(req.body);
  if (!parsed.success) throw new FieldAppError('Dữ liệu không hợp lệ.', 422, 'validation_error', validationFields(parsed.error));
  res.json(await applyVideoDistribution(String(req.params.id), parsed.data.targetPercent, parsed.data.expectedVersion));
});
