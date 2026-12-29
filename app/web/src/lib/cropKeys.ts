import type { Moment } from '@/types';

// Absolute source timestamps survive changes to the clip boundaries.
export type CropKey = { t: number; xPercent: number };
export const keyLimit = 64;
export const nearKey = (a: number, b: number) => Math.abs(a - b) < 0.045;

export function clipKeys(m: Moment | null) {
  if (!m || !Array.isArray(m.cropKeys)) return [];
  return m.cropKeys
    .filter(
      k =>
        k && Number.isFinite(k.xPercent) && k.t >= m.start && k.t <= m.end && Number.isFinite(k.t)
    )
    .sort((a, b) => a.t - b.t)
    .slice(0, keyLimit);
}

export function putKey(keys: CropKey[], t: number, xPercent: number) {
  const others = keys.filter(k => !nearKey(k.t, t));
  if (others.length >= keyLimit) return keys;
  return [...others, { t, xPercent: Math.max(0, Math.min(100, xPercent)) }].sort(
    (a, b) => a.t - b.t
  );
}

export function atX(points: CropKey[], t: number, fallback: number) {
  if (!points.length) return fallback;
  const i = points.findIndex(p => p.t >= t);
  if (i <= 0) return points[i === 0 ? 0 : points.length - 1].xPercent;
  const a = points[i - 1],
    b = points[i];
  return a.xPercent + ((b.xPercent - a.xPercent) * (t - a.t)) / (b.t - a.t);
}

// Same 600 ms transition as the export filter. No detector → hold the outer keys.
export function correctedX(keys: CropKey[], t: number, base: number, auto: boolean) {
  if (!keys.length) return base;
  const d = Math.max(0, keys[0].t - t, t - keys[keys.length - 1].t);
  const weight = auto ? Math.max(0, 1 - d / 0.6) : 1;
  return base + (atX(keys, t, base) - base) * weight;
}
