import { it, expect } from 'vitest';
import { seconds, localCopy, evaluate } from './discovery';
it('matches only exact local video IDs across platforms', () => {
  expect(localCopy(['C:\\Library\\film [abc].mp4'], 'abc')).toBeTruthy();
  expect(localCopy(['/library/notabc.mov'], 'abc')).toBeUndefined();
  expect(seconds('PT1H2M3S')).toBe(3723);
});
it('filters low-scoring, duplicated and fabricated videos', () => {
  const videos = [
    { id: 'one', title: '1', channel: 'a', duration: 'PT2M', description: '', date: '' },
  ];
  const row = { index: 0, score: 86, reason: 'topic' };
  expect(
    evaluate(videos, { videos: [{ ...row, score: 45 }, { ...row, index: 7 }, row, row] }, 75)
  ).toHaveLength(1);
});
