import { ad, localHighlights } from './localHighlights';
import { assisted, type AI } from './ai';
import { postFrom } from './aiPost';
import type { Cue, Moment } from '@/types';

export type Highlight = Omit<Moment, 'id'>;
type Limits = { min: number; max: number };
export function windowsFor(cues: Cue[], max: number) {
  const blocks: Cue[][] = [];
  let i = 0;
  while (i < cues.length) {
    let size = 0,
      j = i;
    while (j < cues.length && size < 6000) {
      size += cues[j].text.length + 22;
      j++;
    }
    blocks.push(cues.slice(i, j));
    if (j === cues.length) break;
    // Keep an overlap so stories that cross a window boundary can be selected.
    const earliest = cues[j - 1].end - max;
    i = Math.max(
      i + Math.ceil((j - i) / 2),
      cues.findIndex((c, k) => k >= i && c.start >= earliest)
    );
  }
  return blocks;
}

export function validateHighlights(
  reply: Record<string, unknown>,
  cues: Cue[],
  limits: Limits
): Highlight[] {
  if (!Array.isArray(reply.clips)) throw Error('В ответе нет списка клипов.');
  const result: Highlight[] = [];
  for (const item of reply.clips) {
    if (
      !item ||
      !Number.isInteger(item.first) ||
      !Number.isInteger(item.last) ||
      item.last < item.first
    )
      continue;
    const a = cues[item.first],
      b = cues[item.last];
    if (!a || !b || !Number.isFinite(item.score) || item.score < 0 || item.score > 100) continue;
    const duration = b.end - a.start;
    if (!Number.isFinite(duration) || duration < limits.min || duration > limits.max) continue;
    const span = cues.slice(item.first, item.last + 1);
    if (span.some((c, i) => ad.test(c.text) || (i > 0 && c.start - span[i - 1].end > 8))) continue;
    const speech = span.reduce((total, c) => total + Math.max(0, c.end - c.start), 0);
    try {
      result.push({
        ...postFrom(item),
        start: a.start,
        end: b.end,
        duration,
        score: Math.round(item.score),
        basis: 'ИИ',
        speechRatio: Math.min(1, speech / duration),
        hook: typeof item.title === 'string' ? item.title.trim().slice(0, 90) : undefined,
        reason: typeof item.reason === 'string' ? item.reason.trim().slice(0, 240) : undefined,
      });
    } catch {
      continue;
    }
  }
  return result;
}
export function rankClips(candidates: Highlight[], count: number) {
  const chosen: Highlight[] = [];
  for (const c of [...candidates].sort((a, b) => b.score - a.score || a.start - b.start)) {
    if (
      chosen.every(
        k =>
          (k.end <= c.start || c.end <= k.start) &&
          (!c.hook || c.hook.toLowerCase() !== k.hook?.toLowerCase())
      )
    )
      chosen.push(c);
    if (chosen.length >= (count || 100)) break;
  }
  return chosen;
}
export async function findHighlights(
  ai: AI,
  cues: Cue[],
  limits: Limits,
  count: number,
  progress: (message: string) => void,
  stopped: () => boolean
) {
  const ordered = cues
    .filter(c => c.text.trim() && c.start >= 0 && c.end > c.start && Number.isFinite(c.end))
    .sort((a, b) => a.start - b.start);
  if (!ordered.length || stopped()) return [];
  const builtin = () => {
    progress('Проверяю начало, концовку и повторы…');
    return localHighlights(ordered, limits, count);
  };
  return assisted(
    ai,
    async ask => {
      const blocks = windowsFor(ordered, limits.max);
      const candidates: Highlight[] = [];
      const request =
        'Выбери до 4 лучших самостоятельных историй с интересным началом и законченным выводом. Пропусти рекламу и приветствия. Длительность строго от ' +
        limits.min +
        ' до ' +
        limits.max +
        ' секунд. Реплики [номер, начало в секундах, конец, текст]. first и last — номера реплик включительно. Оцени от 0 до 100. На языке речи верни {"clips":[{"first":0,"last":12,"title":"хук","score":85,"reason":"чем интересно","description":"пост","hashtags":["тема","тема2"]}]}. Если ничего нет, верни {"clips":[]}.';
      for (let i = 0; i < blocks.length; i++) {
        if (stopped()) return [];
        progress('Анализ реплик · ' + (i + 1) + ' из ' + blocks.length);
        const block = blocks[i];
        const raw = await ask(
          request,
          block.map((c, id) => [id, +c.start.toFixed(2), +c.end.toFixed(2), c.text.slice(0, 1200)])
        );
        if (stopped()) return [];
        candidates.push(...validateHighlights(raw, block, limits));
      }
      return rankClips(candidates, count);
    },
    builtin,
    stopped
  );
}
