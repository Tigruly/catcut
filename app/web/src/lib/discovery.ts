import { assisted, type AI } from './ai';
import { invoke } from './tauri';
export type Video = {
  id: string;
  title: string;
  description: string;
  channel: string;
  duration: string;
  date: string;
};
export type Candidate = Video & { score: number; reason: string; path?: string };
type Page = { videos: Video[]; next?: string };
export function seconds(value: string) {
  const m = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(value);
  return m ? Number(m[1] || 0) * 3600 + Number(m[2] || 0) * 60 + Number(m[3] || 0) : 0;
}
export function localCopy(paths: string[], id: string) {
  return paths.find(path => {
    const stem =
      path
        .split(/[\\/]/)
        .pop()
        ?.replace(/\.[^.]+$/, '') ?? '';
    return stem === id || stem.endsWith('[' + id + ']');
  });
}
export function evaluate(batch: Video[], reply: Record<string, unknown>, minimum: number) {
  if (!Array.isArray(reply.videos)) throw Error('Модель не вернула список видео.');
  const result: Candidate[] = [];
  for (const entry of reply.videos) {
    if (
      !entry ||
      !Number.isInteger(entry.index) ||
      !batch[entry.index] ||
      !Number.isFinite(entry.score) ||
      entry.score < minimum ||
      entry.score > 100 ||
      typeof entry.reason !== 'string'
    )
      continue;
    if (!result.some(v => v.id === batch[entry.index].id))
      result.push({
        ...batch[entry.index],
        score: Math.round(entry.score),
        reason: entry.reason.slice(0, 200),
      });
  }
  return result.sort((a, b) => b.score - a.score);
}

export function localCandidates(batch: Video[], topic: string) {
  const terms = topic.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [];
  return {
    videos: batch.flatMap(({ title, description, duration }, index) => {
      if (/music video|official video|трейлер|официальный клип|промокод|#shorts/iu.test(title))
        return [];
      const text = (title + ' ' + description).toLowerCase();
      const matches = terms.filter(t => text.includes(t.length > 5 ? t.slice(0, -1) : t));
      const story =
        /интервью|подкаст|истори[яи]|как |почему|эксперимент|разбор|подкаст|interview|podcast|how |why /iu.test(
          title
        );
      if (!matches.length && (!story || terms.length)) return [];
      return [
        {
          index,
          score:
            75 +
            Math.min(matches.length, 3) * 3 +
            (story ? 8 : 0) +
            (seconds(duration) > 300 ? 4 : 0),
          reason: matches.length
            ? 'Совпадение по теме · ' + matches.join(', ')
            : 'Разговорный формат',
        },
      ];
    }),
  };
}

export async function discover(
  ai: AI,
  region: string,
  topic: string,
  paths: string[],
  minSeconds: number,
  history: string[],
  progress: (msg: string) => void,
  stop: () => boolean,
  requireLocal = false
) {
  const seen = new Set(history),
    result: Candidate[] = [];
  let page: string | undefined;
  for (let stage = 0; stage < 3; stage++) {
    if (stage === 1 && !page) continue;
    const label = stage === 2 ? 'Последние видео подписок' : 'Популярное · страница ' + (stage + 1);
    progress(label);
    const data: Page | null = await invoke<Page>('discover_videos', {
      region,
      subscriptions: stage === 2,
      page: page ?? null,
    });
    if (!data) throw Error('Поиск доступен в приложении.');
    if (stop()) return [];
    page = data.next;
    const videos = data.videos.filter(v => {
      if (seen.has(v.id) || seconds(v.duration) < minSeconds) return false;
      if (requireLocal && !localCopy(paths, v.id)) return false;
      seen.add(v.id);
      return true;
    });
    for (let i = 0; i < videos.length; i += 8) {
      if (stop()) return [];
      progress(label + ' · ' + Math.min(i + 8, videos.length) + ' / ' + videos.length);
      const batch = videos.slice(i, i + 8);
      const reply = await assisted(
        ai,
        ask =>
          ask(
            'Оцени потенциал нарезки на самостоятельные короткие истории по названиям и описаниям. Учитывай интересы автора. Избегай рекламы и музыки. Верни {"videos":[{"index":0,"score":84,"reason":"почему резать"}]} с оценкой 0–100 для каждого номера.',
            {
              topic,
              videos: batch.map(({ title, channel, description, duration }, index) => ({
                index,
                title,
                channel,
                description,
                duration,
              })),
            }
          ),
        () => localCandidates(batch, topic),
        stop
      );
      if (stop()) return [];
      const picks = evaluate(batch, reply, 75);
      result.push(...picks.map(v => ({ ...v, path: localCopy(paths, v.id) })));
      if (result.length >= 2) return result.slice(0, 2);
    }
  }
  return result;
}
