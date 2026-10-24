export class CliArgumentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CliArgumentError';
  }
}

export type RenderCliOptions = {
  runDir: string;
  mode: 'draft' | 'final';
  outPath: string | undefined;
  maxSeconds?: number;
  concurrency?: number;
};

export function parseRenderArgs(args: ReadonlyArray<string>): RenderCliOptions {
  let runDir: string | undefined;
  let outPath: string | undefined;
  let mode: 'draft' | 'final' | undefined;
  let maxSeconds: number | undefined;
  let concurrency: number | undefined;
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index]!;
    if (argument === '--draft' || argument === '--final') {
      if (mode) throw new CliArgumentError('Choose exactly one render mode: --draft or --final.');
      mode = argument === '--draft' ? 'draft' : 'final';
      continue;
    }
    if (argument === '--run-dir' || argument === '--out') {
      const value = args[index + 1];
      if (!value || value.startsWith('--')) throw new CliArgumentError(`${argument} requires a path.`);
      if (argument === '--run-dir') {
        if (runDir) throw new CliArgumentError('--run-dir may be supplied only once.');
        runDir = value;
      } else {
        if (outPath) throw new CliArgumentError('--out may be supplied only once.');
        outPath = value;
      }
      index += 1;
      continue;
    }
    if (argument === '--max-seconds' || argument === '--concurrency') {
      const value = args[index + 1];
      if (!value || value.startsWith('--')) throw new CliArgumentError(`${argument} requires a value.`);
      const parsed = Number(value);
      if (argument === '--max-seconds') {
        if (maxSeconds !== undefined) throw new CliArgumentError('--max-seconds may be supplied only once.');
        if (!Number.isFinite(parsed) || parsed <= 0) {
          throw new CliArgumentError('--max-seconds must be a positive finite number.');
        }
        maxSeconds = parsed;
      } else {
        if (concurrency !== undefined) throw new CliArgumentError('--concurrency may be supplied only once.');
        if (!Number.isSafeInteger(parsed) || parsed <= 0) {
          throw new CliArgumentError('--concurrency must be a positive integer.');
        }
        concurrency = parsed;
      }
      index += 1;
      continue;
    }
    throw new CliArgumentError(`Unknown option: ${argument}`);
  }
  if (!runDir) throw new CliArgumentError('Required option missing: --run-dir <path>.');
  if (!mode) throw new CliArgumentError('Choose exactly one render mode: --draft or --final.');
  if (mode === 'final' && maxSeconds !== undefined) {
    throw new CliArgumentError('--max-seconds is available only with --draft.');
  }
  return {
    runDir,
    mode,
    outPath,
    ...(maxSeconds === undefined ? {} : { maxSeconds }),
    ...(concurrency === undefined ? {} : { concurrency }),
  };
}
