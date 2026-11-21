# Business Explainer Remotion renderer

This standalone Remotion entry renders a production-pack run folder from `04-pack/scenes.json`. It does not use or change the production server renderer.

## Inputs

Run the command from the repository root:

```powershell
npx tsx src/remotion/business-explainer/render-from-run.ts --run-dir 'RUN_FOLDER_PATH' --draft
```

Use exactly one of `--draft` or `--final`. The run folder contains:

- `04-pack/scenes.json` and the rights markdown file named by its `rights` field (normally `04-pack/assets-rights.md`)
- the `voice/word-timings.json` and `voice/voiceover.wav` paths named in `inputs`
- an `assets/` directory containing every asset referenced by a scene
- each referenced asset's row in the rights markdown; mascot poses are recorded as `mascot/rua-so_<pose>.png`

Scene asset paths are relative to `assets/`. They must stay inside the run folder. The validator rejects malformed scene data, duplicate IDs, unknown or missing cue words, invalid cue offsets, non-increasing scene starts, unapproved mascot poses, missing asset files, and missing rights rows. Word cues are NFC-normalized and matched case-insensitively using Vietnamese lowercase; punctuation is removed except `%`. Occurrence defaults to 1 and offset defaults to -0.2 seconds. The audio duration is probed from the WAV; Remotion `calculateMetadata` converts that duration to frames at the scene document's frame rate.

Element cues must also land inside their owning scene's `[start, next start)` interval; the first scene must begin at frame zero. Punctuation-normalized matches whose authored cue differs from the aligned token are retained and called out in the render report warnings. Aligner-specific fields on each word-timing row are accepted and preserved. Photo chips use a fixed 106 px vertical step from 108 px at the current 1080 px composition height; keep the authored chip count to six or fewer so the stack stays clear of the lower caption area, and split longer sequences across scenes.

Rights status is conservative: any status cell containing `PLACEHOLDER` is a placeholder, only a cell beginning with the uppercase word `CLEARED` is cleared, and every other or blank status is uncleared. Final rendering refuses uncleared and placeholder rows.

## Draft and final modes

- `--draft` permits `PLACEHOLDER` rights rows and burns `NHAP NOI BO` into every frame.
- `--final` requires every referenced image and mascot pose to have a `CLEARED` rights row. A missing, placeholder, or otherwise uncleared row refuses before the renderer writes an MP4.
- Draft rendering sets `videoBitrate` to the named `BUSINESS_EXPLAINER_DRAFT_VIDEO_BITRATE` constant (`8M`), omits CRF, and requests `hardwareAcceleration: if-possible`. Remotion 4.0.527 uses `h264_nvenc` when its encoder probe finds it; otherwise it falls back to `libx264`. The CLI observes the resolved FFmpeg encoder argument through a pass-through `ffmpegOverride`, then logs `Encoder used: <name>` or an `UNKNOWN` reason if Remotion exposes no encoder argument. A draft that resolves to `libx264` logs the software fallback. This fallback covers Remotion's encoder-probe decision only; it does not retry if NVENC fails to open during encoding. In that case the render exits with code 1 and logs `Encoder attempted: <name>` or `UNKNOWN` if no encoder was observed.
- Final rendering keeps `crf: 22` and omits `videoBitrate`; Remotion disables hardware encoding when CRF is explicit. The start log records mode, bitrate, CRF, and hardware-acceleration policy.
- `--out <path>` overrides the MP4 path. A relative override is resolved from the current working directory.

The renderer stages the run's referenced assets and audio in a temporary public directory. It also stages the shared Be Vietnam Pro font and its OFL text. Word timings are embedded in Remotion input props; the rights markdown is validated locally and is not staged. The temporary directory is removed when the command ends.

Business word captions stay on one line and use the same estimated width as the caption layout after mascot-safe padding. The font size stays fixed; grouping creates shorter captions as available width shrinks. Every aligned word is retained in order. A word wider than the line is shown alone and flagged in the caption result and `data-over-wide` attribute.

## Studio voice bridge

Export a project's active scene voiceovers into the run folder before authoring `scenes.json`:

```powershell
npx tsx src/remotion/business-explainer/export-run-voice.ts --project 'PROJECT_ID' --run-dir 'RUN_FOLDER_PATH'
```

The command reads the project and its project-owned file list through the read-only API. The API defaults to `http://127.0.0.1:3000`; use `--api-base 'http://127.0.0.1:3000'` when the server uses another address. It preserves project scene order, skips inactive scenes while listing their IDs in `voice/scene-offsets.json`, and refuses active scenes with missing or stale voiceover/alignment data. Voiceover WAVs must be mono 16-bit PCM at 48,000 Hz. It concatenates their PCM samples directly, without adding inter-scene silence or remastering audio. Word offsets use the cumulative sample count; an alignment end up to 0.05 seconds beyond its source WAV is retained unchanged and reported, while a larger overshoot refuses the export.

The output files are `voice/voiceover.wav`, `voice/word-timings.json`, and `voice/scene-offsets.json`. All project, timing, file, WAV, and seam validations finish before any output is written. The files are staged under temporary names in `voice/` and then renamed into place; a refusal leaves an existing `voice/` folder untouched. A successful run replaces earlier versions of those three output files and preserves unrelated files in the folder. The CLI writes timestamped progress lines and a final duration, exported scene count, word count, and largest PCM seam step. Exit codes are `0` for success, `2` for input refusal, and `1` for other failures. Audio buffers are held in memory while concatenating, so memory use scales with the total voiceover size.

The bridge is standalone and does not initialize or write to the server database. Its only production import from outside `src/remotion` is `isVoiceoverFresh` from `src/contracts/voiceover`, which keeps freshness rules aligned with Studio.

## Outputs and exit codes

On success the default output is:

- `<run-folder>/render/business-explainer.mp4`
- `<run-folder>/render/render-report.json`

The JSON report includes every scene and element cue (element ID, word, occurrence, word start, appearance time, offset, and in-window result), the longest gap between scene starts and explicit element cue appearances, wall-clock and render times, peak Node RSS and system-used memory in bytes, the output path, and an ffprobe summary. Caption word changes are excluded from the no-change gap because captions update on each aligned word. `--out` changes only the MP4 location; the report remains in the run folder.

Exit codes: `0` render and report completed; `1` other runtime/render error; `2` argument or input validation error; `3` final-render rights refusal. An existing output file is never removed on refusal.

## Scene types

Version 1 supports only `sticker-row`, `photo`, `number-card`, and `focus`, as defined in `scenes-json-spec.md`. Adding a scene type requires a separately approved task that updates the Zod schema, cue traversal/reporting, asset validation/staging, composition scene renderer, tests, and this module guide. Do not add a new type by editing a production run.

## News explainer scenes (Hưng 21/11)

Five extra scene types rebuild the "news / diplomacy explainer" look of the reference video (calendar, timeline, framed photo, footage with credit, photo callout). They live in `NewsScenes.tsx` and reuse cues, captions and the rights gate:

- `calendar`: month card with highlighted `days` (each may have a word `cue`), `kicker`, `title`, up to 3 yellow `highlight` lines.
- `timeline`: `title`, axis, up to 8 `events` (`date`, `label`, optional `asset`, optional `cue`); the newest shown event gets the photo card.
- `framed-photo`: white-bordered photo over a blurred copy of itself, optional `kicker`, `caption`, `credit`.
- `footage`: an mp4 `asset` (`startFromSec`, `framed`, `muted` default true) with optional `credit`.
- `photo-callout`: full photo with slow zoom, optional `kicker` / `title`, up to 5 `pills` and 4 `checks` (colors: yellow, red, orange, blue, purple, green).

Every `asset` is a rights reference: `--final` refuses unless its row in the rights markdown is `CLEARED`. A credit line ("Nguồn: …") tells viewers where footage came from; it does not replace permission to use it.

`REMOTION_BROWSER_EXECUTABLE` (optional) points Remotion at an installed Chrome when its own browser download is blocked.
