import { mergeTag } from './post';
import { localPost } from './localHighlights';
import { assisted, type AI } from './ai';
import type { Cue, Moment } from '@/types';

export type Draft = { description: string; hashtags: string[] };
export function postFrom(value: unknown): Draft {
  const v = value as Partial<Draft> | null;
  if (typeof v?.description !== 'string' || !v.description.trim() || !Array.isArray(v.hashtags))
    throw Error('Модель пропустила описание или теги.');
  const tags = v.hashtags
    .filter(t => typeof t === 'string')
    .map(t => t.replace(/[^\p{L}\p{N}_]/gu, '').slice(0, 30))
    .join(' ');
  const hashtags = mergeTag([], tags).slice(0, 5);
  if (!hashtags.length) throw Error('Нет подходящих тегов.');
  return { description: v.description.trim().slice(0, 1000), hashtags };
}

export function clipText(cues: Cue[], clip: Pick<Moment, 'start' | 'end'>) {
  return cues
    .filter(c => c.start < clip.end && c.end > clip.start)
    .map(c =>
      c.words?.length
        ? c.words
            .filter(w => w.start < clip.end && w.end > clip.start)
            .map(w => w.word)
            .join(' ')
        : c.text
    )
    .join(' ')
    .trim();
}
export async function makePost(ai: AI, text: string) {
  return assisted(
    ai,
    async ask =>
      postFrom(
        await ask(
          'Напиши короткий пост по речи из одного клипа на языке спикера. Первая строка должна заинтересовать. Затем одна конкретная мысль, без выдуманных цитат. Верни {"description":"текст без тегов","hashtags":["тема"]} с 3–5 тематическими тегами.',
          text
        )
      ),
    () => localPost(text)
  );
}
