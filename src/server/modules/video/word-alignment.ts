export type WhisperWord = { word: string; start: number; end: number; probability: number };
export type TimedNarrationWord = { text: string; startSec: number; endSec: number };
export type WordAlignmentResult =
  | { words: TimedNarrationWord[]; matchedRatio: number; reason: null }
  | { words: null; matchedRatio: number; reason: string };

/** Reject alignment when fewer than 70% of narration tokens match Whisper words. */
export const MIN_WORD_ALIGNMENT_MATCH_RATIO = 0.7;

function normalize(value: string): string {
  return value.toLowerCase().replace(/đ/g, 'd').normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');
}

type NumberSeparator = { value: '.' | ','; digitOffset: number };
type NumberToken = { digits: string; separators: NumberSeparator[] };
type TranscriptToken = { raw: string; normalized: string; start: number; end: number };
type MatchCandidate = { consumed: number; start: number; end: number };

function parseNumberToken(value: string): NumberToken | null {
  // Number wrappers and trailing punctuation are ignored for numeric matching only.
  const token = value.replace(/^[("']+/u, '').replace(/[)"'%.,!?;:…]+$/u, '');
  if (!/^\d+(?:[.,]\d+)*$/u.test(token)) return null;
  const digits: string[] = [];
  const separators: NumberSeparator[] = [];
  for (const character of token) {
    if (character === '.' || character === ',') separators.push({ value: character, digitOffset: digits.length });
    else digits.push(character);
  }
  return { digits: digits.join(''), separators };
}

function isThousandsGroupedNumber(value: string): boolean {
  const token = value.replace(/^[("']+/u, '').replace(/[)"'%.,!?;:…]+$/u, '');
  return /^\d{1,3}(?:[.,]\d{3})+$/u.test(token);
}

function sameNumber(left: NumberToken, right: NumberToken): boolean {
  return left.digits === right.digits
    && left.separators.length === right.separators.length
    && left.separators.every((separator, index) => separator.digitOffset === right.separators[index]!.digitOffset);
}

function sameToken(wanted: string, heard: string): boolean {
  const wantedNumber = parseNumberToken(wanted);
  const heardNumber = parseNumberToken(heard);
  const wantedSeparated = wantedNumber?.separators.length ? wantedNumber : null;
  const heardSeparated = heardNumber?.separators.length ? heardNumber : null;
  if (wantedSeparated && heardSeparated) return sameNumber(wantedSeparated, heardSeparated);
  if (wantedSeparated || heardSeparated) {
    const separatedValue = wantedSeparated ? wanted : heard;
    const separatedNumber = wantedSeparated ?? heardSeparated!;
    const otherNumber = wantedSeparated ? heardNumber : wantedNumber;
    if (otherNumber?.separators.length === 0) {
      return separatedNumber.digits === otherNumber.digits && isThousandsGroupedNumber(separatedValue);
    }
  }
  const normalizedWanted = normalize(wanted);
  return Boolean(normalizedWanted && normalizedWanted === normalize(heard));
}

function groupedNumberCandidates(wanted: NumberToken, transcript: TranscriptToken[], startIndex: number): MatchCandidate[] {
  const first = transcript[startIndex];
  if (!first || !wanted.separators.length || !/^\d+$/u.test(first.raw)) return [];
  const candidates: MatchCandidate[] = [];
  let joined = first.raw;
  let cursor = startIndex + 1;
  let consumed = 1;
  while (cursor < transcript.length) {
    const fragment = transcript[cursor]!.raw;
    const cleanFragment = fragment.replace(/[.,!?;:…]+$/u, '');
    let separator: '.' | ',';
    let digits: string;
    let fragmentCount = 1;
    let hasTrailingPunctuation = cleanFragment !== fragment;
    if (/^[.,]\d+$/u.test(cleanFragment)) {
      separator = cleanFragment[0] as '.' | ',';
      digits = cleanFragment.slice(1);
    } else if (/^[.,]$/u.test(fragment)) {
      const nextFragment = transcript[cursor + 1]?.raw ?? '';
      const cleanNextFragment = nextFragment.replace(/[.,!?;:…]+$/u, '');
      if (!/^\d+$/u.test(cleanNextFragment)) break;
      separator = fragment as '.' | ',';
      digits = cleanNextFragment;
      fragmentCount = 2;
      hasTrailingPunctuation ||= cleanNextFragment !== nextFragment;
    } else break;

    joined += `${separator}${digits}`;
    consumed += fragmentCount;
    cursor += fragmentCount;
    const parsed = parseNumberToken(joined);
    if (!parsed) break;
    if (sameNumber(wanted, parsed)) {
      candidates.push({ consumed, start: first.start, end: transcript[cursor - 1]!.end });
    }
    if (hasTrailingPunctuation || parsed.separators.length >= wanted.separators.length) break;
  }
  return candidates;
}
/** Align exact normalized tokens in order; Whisper insertions are discarded. */
export function alignNarrationWords(narration: string, rawWords: WhisperWord[], wavDurationSec: number): WordAlignmentResult {
  const tokens = narration.trim().split(/\s+/u).filter(Boolean);
  if (tokens.length === 0 || !Number.isFinite(wavDurationSec) || wavDurationSec <= 0) {
    return { words: null, matchedRatio: 0, reason: 'empty narration or invalid WAV duration' };
  }
  let previousEnd = 0;
  for (const word of rawWords) {
    if (!Number.isFinite(word.start) || !Number.isFinite(word.end) || word.start < previousEnd || word.end < word.start || word.end > wavDurationSec) {
      return { words: null, matchedRatio: 0, reason: 'negative, non-monotonic, or out-of-bounds Whisper span' };
    }
    previousEnd = word.end;
  }

  // A Whisper "word" may contain whitespace; distribute its span across its pieces.
  const transcript: TranscriptToken[] = rawWords.flatMap((word) => {
    const pieces = word.word.trim().split(/\s+/u).filter(Boolean);
    return pieces.map((piece, index) => ({
      raw: piece,
      normalized: normalize(piece),
      start: word.start + (word.end - word.start) * index / pieces.length,
      end: word.start + (word.end - word.start) * (index + 1) / pieces.length,
    }));
  });
  const wanted = tokens;
  const rows = wanted.length + 1;
  const cols = transcript.length + 1;
  const dp = new Uint16Array(rows * cols);
  const candidatesAt = (i: number, j: number): MatchCandidate[] => {
    const candidates: MatchCandidate[] = [];
    if (sameToken(wanted[i]!, transcript[j]!.raw)) {
      candidates.push({ consumed: 1, start: transcript[j]!.start, end: transcript[j]!.end });
    }
    const number = parseNumberToken(wanted[i]!);
    if (number?.separators.length) candidates.push(...groupedNumberCandidates(number, transcript, j));
    return candidates;
  };
  for (let i = wanted.length - 1; i >= 0; i -= 1) {
    for (let j = transcript.length - 1; j >= 0; j -= 1) {
      let best = Math.max(dp[(i + 1) * cols + j]!, dp[i * cols + j + 1]!);
      for (const candidate of candidatesAt(i, j)) {
        best = Math.max(best, 1 + dp[(i + 1) * cols + j + candidate.consumed]!);
      }
      dp[i * cols + j] = best;
    }
  }
  const matched = new Map<number, MatchCandidate>();
  let i = 0;
  let j = 0;
  while (i < wanted.length && j < transcript.length) {
    const candidate = candidatesAt(i, j).find((match) => dp[i * cols + j] === 1 + dp[(i + 1) * cols + j + match.consumed]!);
    if (candidate) {
      matched.set(i, candidate); i += 1; j += candidate.consumed;
    } else if (!transcript[j]!.normalized) j += 1;
    else if (dp[(i + 1) * cols + j]! >= dp[i * cols + j + 1]!) i += 1;
    else j += 1;
  }
  const matchedRatio = matched.size / tokens.length;
  if (matchedRatio < MIN_WORD_ALIGNMENT_MATCH_RATIO) {
    return { words: null, matchedRatio, reason: `matched ${(matchedRatio * 100).toFixed(1)}% of narration tokens; minimum is 70%` };
  }

  const words: TimedNarrationWord[] = tokens.map((text) => ({ text, startSec: 0, endSec: 0 }));
  for (const [index, word] of matched) words[index] = { text: tokens[index]!, startSec: word.start, endSec: word.end };
  const anchors = [{ index: -1, end: 0 }, ...[...matched].map(([index, word]) => ({ index, end: word.end })), { index: tokens.length, end: wavDurationSec }];
  for (let anchor = 0; anchor < anchors.length - 1; anchor += 1) {
    const left = anchors[anchor]!;
    const right = anchors[anchor + 1]!;
    const gapStart = left.end;
    const gapEnd = right.index === tokens.length ? wavDurationSec : matched.get(right.index)!.start;
    const count = right.index - left.index - 1;
    if (gapEnd < gapStart) return { words: null, matchedRatio, reason: 'matched spans overlap' };
    for (let offset = 1; offset <= count; offset += 1) {
      const index = left.index + offset;
      words[index] = {
        text: tokens[index]!,
        startSec: gapStart + (gapEnd - gapStart) * (offset - 1) / count,
        endSec: gapStart + (gapEnd - gapStart) * offset / count,
      };
    }
  }
  previousEnd = 0;
  for (const word of words) {
    if (word.startSec < previousEnd || word.endSec < word.startSec || word.endSec > wavDurationSec) {
      return { words: null, matchedRatio, reason: 'interpolated spans are invalid' };
    }
    previousEnd = word.endSec;
  }
  return { words, matchedRatio, reason: null };
}
