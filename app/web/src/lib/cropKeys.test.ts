import { expect, it } from 'vitest';
import { clipKeys, putKey, correctedX } from './cropKeys';
import type { Moment } from '@/types';

const keys = putKey(putKey([], 13, 80), 11, 20);
it('replaces adjacent points and keeps the source clock when trimming', () => {
  expect(putKey(keys, 11.02, 120)).toEqual([{ t: 11.02, xPercent: 100 }, keys[1]]);
  expect(clipKeys({ start: 12, end: 14, cropKeys: keys } as Moment)).toEqual([keys[1]]);
});
it('holds manual keys and blends back into automatic tracking', () => {
  expect(correctedX(keys, 10, 10, false)).toBe(20);
  expect(correctedX(keys, 12, 10, true)).toBe(50);
  expect(correctedX(keys, 13.3, 10, true)).toBeCloseTo(45);
  expect(correctedX(keys, 14, 10, true)).toBe(10);
  expect(correctedX([], 10, 17, true)).toBe(17);
});
