# Module: asset

**Purpose:** Orchestrate Google Flow export/import and direct per-scene image/video asset mutations.
**Owns collection(s):** none; `project` owns scenes and `file-store` owns stored files.
**May import (via their index.ts only):** project and the shared file-store service; job is reserved for a later generation phase.
**Public API:** only what `index.ts` exports. Nothing else in this module may be imported from outside.

## Invariants

- Scene asset metadata is part of the project-owned `SceneDoc`: `assetType` defaults to `image`, `assetFileId` defaults to `null`.
- Asset code never calls `getCollection('projects')`; all scene writes go through public project-service methods.
- `FileSummary.storedPath` is a generated relative basename used by the client to build preview URLs; no derived `assetUrl` is persisted on scenes.
- Project asset updates use the public `patchProjectScene`, `setProjectScenesAssetType`, and atomic `applySceneAssets` methods; this module owns no scene persistence.

## Flow

- Export scenes as numbered JSON for the external Google Flow tool.
- Flow scene exports may include `referenceTags` after `motionPrompt`, derived only from the scene's persisted `shotType` and `lightType`. Legacy scenes with neither value omit the field. Non-map styles start with `core`, then add `interior`, `night` (including firelight), `wide` (including high angle), and `props` (detail shots) in that order, filtered to slots defined by the selected style pack. Strategic Map omits the field until its scene families are planned. Export never computes or backfills a shot/light plan.
- Import Flow's root-level `SCENE_{N}_{anything}.{ext}` ZIP entries and attach stored file IDs to matching scenes.
- `POST /api/project/:id/scenes/:sceneId/assets` accepts one or two multipart `files`. The request validates the complete combination before storing anything, probes video before the project write, and applies a clip plus keyframe through one atomic `applySceneAssets` call guarded by the expected project version, scene activity, and scene type. Legacy scenes with no stored `assetType` remain valid image scenes. Image scenes accept exactly one image as `assetFileId`; video scenes accept one clip as `assetFileId`, one image as `videoKeyframeFileId`, or one of each. Images are capped at 25 MB and the request total is capped at 200 MB.
- `DELETE /api/project/:id/scenes/:sceneId/assets?slot=asset|keyframe` clears one slot. Asset removal also clears `videoTailFileId` and `videoDurationSec`; on image scenes the existing `applySceneAssets` depth-map invalidation clears `depthMap`. Keyframe removal is video-only and changes only `videoKeyframeFileId`. An empty slot is a successful no-op.
- Image MIME mapping is `png -> image/png`, `jpg|jpeg -> image/jpeg`, `webp -> image/webp`; video mapping is `mp4 -> video/mp4`, `mov -> video/quicktime`, `webm -> video/webm`.
- Asset ZIP uploads are limited to 200 MB and unsupported, malformed, nested, out-of-range, or asset-type-mismatched entries are reported in `skipped[]` without aborting valid entries.
- Direct upload and ZIP import share the same internal storage/probe/tail-frame helpers. The tolerant ZIP skip behavior is unchanged.
- Direct upload cleanup deletes every file stored for the request, including an extracted tail frame, if the atomic project mutation fails. Replaced or removed files are deleted only after re-reading the project and confirming that no field named `fileId` or ending in `FileId` still refers to them. This covers scene asset/keyframe/tail/audio/SFX/depth fields plus project render/draft/BGM/logo/custom-style and SEO thumbnail fields. Cleanup failures are warning-only.
- This module has no image/video generation route or worker.

## Known pitfalls

- ZIP re-import still overwrites a scene reference and leaves the old file orphaned. The per-scene upload/delete routes clean up displaced files conservatively.
- Together AI, voice, and video rendering are out of scope for this phase.
- `assetUrl` is derived on the client from `FileSummary.storedPath`; it is not stored on scenes and `project` does not import file-store.
- Integration tests cover mixed ZIP skips, type mismatches, duplicate/re-import replacement, malformed ZIP enumeration/extraction, route validation, the 200 MB Multer limit, and MIME-based preview classification.
- The Studio client uses `FileSummary.storedPath` for previews, XHR upload progress, and no DOM test dependency; browser rendering remains an acceptance check. It selects media elements by stored MIME and flags a scene/file type mismatch. Visual-prompt generation is queued through the script API, and its button stays disabled while the current project job is queued or running, including before the first progress event. Before Copy JSON and Export JSON, Studio shows a non-blocking warning with original scene numbers for active video scenes whose motion prompt is blank or whitespace; the warning does not disable either export action.
- `FlowSceneExport` is canonicalized in `contracts/asset.ts` so the client shares the route shape without importing this server module.

## Inactive scenes — Task 98 Part A

Flow JSON export omits inactive scenes while keeping their original scene numbers. ZIP import skips files targeting inactive scenes, returns the skipped filenames with a Vietnamese reason, and reports `skippedInactive`; project-wide asset-type changes, video-distribution preview/apply, and automatic depth-map enqueueing only target active scenes. `fitSceneToClip` rejects an inactive target through the project module's shared guard.

## Studio inactive-scene controls — Task 98 Part C

The Studio client displays active/inactive counts and active-only total duration. Each scene card and detail panel has an accessible, version-guarded activation switch; inactive cards remain selectable and editable while single-scene generation and preview actions are disabled. Batch labels use the shared scene-activity helper, and popup/readiness/progress/listening summaries use the active timeline. Successful batch notices report `skippedInactive`; a 409 from the activation route is shown as a Vietnamese conflict notice.

## AI image generation — "Tạo ảnh AI"

Studio's "Tạo ảnh AI" dialog replaces the manual Flow → ZIP step for image scenes. `POST /api/project/:id/scenes/generate-images` (`{provider, model, scope: missing|all, useStyleReferences}`) validates the provider/model pair, returns 422 `IMAGE_PROVIDER_NOT_CONFIGURED` when an API provider has no key, reuses an active job (200), and enqueues a `generate-images` job (201). `GET …/generate-images/estimate?provider&model&scope` returns the scene count, prompt-less scenes and a USD estimate. Providers live in `contracts/image-generation.ts`: `codex-cli` (Codex CLI `$imagegen` using the ChatGPT subscription, one at a time), `gemini` (Interactions API, Nano Banana; accepts style-pack reference images), `openai` and `xai` (text only). Transport is `shared/ai-clients/generate-image.ts` / `codex-image.ts`.

`image-generation.ts` targets active image scenes with a visual prompt (scope `missing` skips scenes with an asset), builds the prompt from the project's style block + visual prompt + a no-text rule, sends style-pack reference images chosen by `deriveReferenceTags` (capped by the model), runs per-provider concurrency, retries retryable errors up to 3 times (honouring Retry-After), stops the batch on an auth error or 3 consecutive rate limits, and saves each image serially through `uploadSceneAssets` as `AI_SCENE_###.png` (so depth maps and displaced-file cleanup behave like a manual upload). A scene that gained an asset, was switched off or changed type while generating keeps its current state. The worker now configures file-store, style packs and this module the same way the web process does. `generate-images` blocks scene activation like other scene-writing jobs. Live provider calls and the Windows Codex CLI path are unverified; tests use a fake fetch, a fake codex process and MongoDB.

## Acceptance

- `npm run typecheck`, `npm run lint`, and the Task 6 asset API suite pass; the client visual-prompt action uses the typed enqueue route and has enqueue-gap/terminal-state predicate coverage.
- `mongodb-memory-server` ran successfully; asset ZIP tests use a temporary files directory and cover the 200 MB limit.
- Flow export/import, project scene mutation ownership, route error mapping, and Studio API/client behavior are implemented.
- `eslint.config.js` and package dependencies were unchanged in Phase 4; no Together AI integration was added.
- Built worker logged startup and graceful SIGINT shutdown. Task 98 Part C Studio acceptance was verified on a disposable duplicate through Chrome CDP at exact 1920×1080, 1440×900, and 390×844 captures; Playwright was unavailable and live SFX search was not run.
