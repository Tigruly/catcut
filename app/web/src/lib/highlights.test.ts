import { it, expect } from 'vitest';
import { windowsFor, validateHighlights, rankClips } from './highlights';
const cues = Array.from({ length: 500 }, (_, i) => ({
  start: 2 * i,
  end: 2 * i + 2,
  text: 'тестовая реплика',
}));
const limits = { min: 10, max: 20 };
const clip = {
  first: 0,
  last: 5,
  score: 80,
  title: 'Речь',
  description: 'Суть',
  hashtags: ['пример'],
};
it('never cuts on fabricated boundaries or out of range durations', () => {
  const result = validateHighlights(
    {
      clips: [
        null,
        clip,
        { ...clip, last: 1 },
        { ...clip, last: 999 },
        { ...clip, score: 120 },
        { ...clip, first: -1 },
        { ...clip, last: 14 },
      ],
    },
    cues,
    limits
  );
  expect(result).toHaveLength(1);
  expect(result[0]).toMatchObject({ start: 0, end: 12, score: 80, hashtags: ['#пример'] });
});
it('keeps only the higher ranked overlapping clip', () => {
  const all = validateHighlights(
    { clips: [clip, { ...clip, first: 1, last: 7, score: 90 }] },
    cues,
    limits
  );
  expect(rankClips(all, 5).map(c => c.start)).toEqual([2]);
});
it('covers every cue once or more, overlapping at boundaries', () => {
  const blocks = windowsFor(cues, 20);
  expect(new Set(blocks.flat()).size).toBe(500);
  expect(blocks[1][0].start).toBeLessThan(blocks[0].at(-1)!.end);
});
