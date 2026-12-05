import type { Moment } from '@/types';

/** Площадки и лимиты описания. Платформенный тег добавляется при копировании. */
export const POST_PLATFORMS = [
  { id: 'tiktok', label: 'TikTok', tag: '#tiktok', limit: 2200 },
  { id: 'reels', label: 'Reels', tag: '#reels', limit: 2200 },
  { id: 'shorts', label: 'Shorts', tag: '#shorts', limit: 5000 },
] as const;

export type PostPlatformId = (typeof POST_PLATFORMS)[number]['id'];

/** Платформенные теги не храним в данных: их добавляет выбранная площадка. */
export const PLATFORM_TAGS = new Set([
  '#shorts',
  '#reels',
  '#tiktok',
  '#рек',
  '#fyp',
  '#foryou',
]);

export function platformById(id: PostPlatformId) {
  return POST_PLATFORMS.find(item => item.id === id) ?? POST_PLATFORMS[0];
}

/** Тематические теги клипа без платформенных. */
export function topicTags(moment: Moment): string[] {
  return (moment.hashtags ?? []).filter(tag => !PLATFORM_TAGS.has(tag.toLowerCase()));
}

/** Готовый пост: описание клипа + его теги + тег площадки. */
export function composePost(moment: Moment, platformTag: string, fallback?: string): string {
  const caption = (moment.description ?? '').trim() || (fallback ?? '').trim();
  const tags = topicTags(moment);
  const all = [...tags, platformTag].filter((tag, i, arr) => arr.indexOf(tag) === i);
  return [caption, all.join(' ')].filter(Boolean).join('\n\n');
}

/** Все посты пачки одним текстом — по одному блоку на клип. */
export function composeAllPosts(
  list: Moment[],
  platformTag: string,
  fallbackFor?: (moment: Moment, index: number) => string
): string {
  return list
    .map((moment, index) => composePost(moment, platformTag, fallbackFor?.(moment, index)))
    .join('\n\n———\n\n');
}

/** Добавляет тег в список без дублей и платформенных повторов. */
export function mergeTag(tags: string[], raw: string): string[] {
  const next = [...tags];
  for (const part of raw.split(/[\s,]+/)) {
    const value = part.trim();
    if (!value) continue;
    const tag = value.startsWith('#') ? value : `#${value}`;
    if (PLATFORM_TAGS.has(tag.toLowerCase())) continue;
    if (!next.includes(tag)) next.push(tag);
  }
  return next;
}
