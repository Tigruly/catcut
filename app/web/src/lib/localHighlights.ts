import type { Cue } from '@/types';
import type { Highlight } from './highlights';

const finish = /[.!?…][»"'”)]*$/;
const opening =
  /^(почему|зачем|когда|как |что (если|будет)|никогда|представ|главн|вот (как|что|почему)|самая|самый|ошибка|однажды|how |why |what if |imagine |the biggest)/iu;
const payoff =
  /(?:поэтому|в итоге|оказал[оа]сь|так что|вывод|теперь|в результате|на самом деле|finally|it turns out|that's why|as a result)/iu;
const fragment = /^(?:а |и |то есть |в общем |ну |как я говорил|потому что |and |so |because )/iu;
export const ad =
  /(?:по промокоду|промокод|ссылк[аиуе] (?:под видео|в описании)|спонсор (?:выпуска|этого)|партн[её]р выпуска|ставьте лайк|подписывайтесь на|скидк[ау] по|sponsored by|use (?:my |the )?code|link in (?:the )?description|like and subscribe)/iu;
const greeting =
  /^(?:всем привет|привет, друзья|здравствуйте|добро пожаловать|welcome back|hi everyone)/iu;
const filler = new Set(
  'когда здесь сейчас чтобы потому потом вообще который которая которые можно нужно просто этот этого тогда только будет другой очень почему через всегда должны конечно значит после ничего взять делать никогда такой такая такую хотели может долго снова бывают вместе пошли решили утром второй первую третий спустя всего поэтому например итоге самое будто самом больше именно первый сначала there right going their would about these which could think really something because should'.split(
    ' '
  )
);

function keywords(text: string) {
  return (text.toLowerCase().match(/[\p{L}]{5,}/gu) ?? []).filter(w => !filler.has(w));
}

// Group common adjective + noun pairs, without joining across punctuation.
function topicWords(text: string) {
  const counts = new Map<string, number>();
  const verb = /(?:[аяие]ли|лись|лась|лось|[ияа]ть|ется|ются|[ая]ет|[ая]ют|ала|ила|ало)$/u;
  const adjective = /(?:ное|ная|ные|ный|ское|ская|ский|ские|овое|овая|овый|евые|евый|евое|евая)$/u;
  for (const phrase of text.toLowerCase().split(/[^\p{L}\s]+/u)) {
    const words = phrase.trim().split(/\s+/);
    for (let i = 0; i < words.length; i++) {
      let word = words[i];
      if (word.length < 5 || filler.has(word) || verb.test(word)) continue;
      const next = words[i + 1];
      let weight = 1;
      if (
        adjective.test(word) &&
        next?.length >= 4 &&
        !filler.has(next) &&
        !verb.test(next) &&
        word.length + next.length <= 30
      ) {
        word += next;
        weight = 2;
        i++;
      }
      counts.set(word, (counts.get(word) ?? 0) + weight);
    }
  }
  return [...counts]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([w]) => '#' + w.slice(0, 30));
}

export function localPost(text: string) {
  const plain = text.trim().replace(/\s+/g, ' ');
  if (!plain) throw Error('В клипе нет реплик.');
  const sentences = plain.split(/(?<=[.!?…])\s+/u);
  const first = sentences[0];
  const last = sentences.slice(1).find(s => payoff.test(s)) ?? sentences[1];
  const summary = last && last !== first ? first + '\n' + last : first;
  const tags = topicWords(plain);
  return {
    description:
      summary.length > 270 ? summary.slice(0, 267).replace(/\s+\S*$/, '') + '…' : summary,
    hashtags: tags.length ? tags : ['#видео'],
  };
}

// Rank complete spans of speech, bounded by the requested duration. Never
// bridge ad breaks or long silences. Derive all text from the chosen span.
export function localHighlights(cues: Cue[], limits: { min: number; max: number }, count: number) {
  const rows = cues.map((c, i) => {
    const text = c.text.trim();
    const pause = i + 1 === cues.length ? Infinity : cues[i + 1].start - c.end;
    return {
      text,
      pause,
      closed: finish.test(text) || pause >= 0.65,
      skip: ad.test(text) || greeting.test(text),
      question: text.includes('?'),
      hook: opening.test(text),
      detail: /\d|%|₽|тысяч|миллион/iu.test(text),
      result: payoff.test(text),
      weak: fragment.test(text),
    };
  });
  const hasStops = rows.some((r, i) => r.closed && i < rows.length - 1);
  const spans: { i: number; j: number; score: number; reason: string; speechRatio: number }[] = [];
  for (let i = 0; i < cues.length; i++) {
    const a = rows[i];
    if (
      a.skip ||
      (hasStops &&
        i > 0 &&
        !rows[i - 1].closed &&
        !rows[i - 1].skip &&
        !a.hook &&
        !a.question &&
        rows[i - 1].pause < 0.22)
    )
      continue;
    let speech = 0,
      detail = false,
      result = false,
      best = 0;
    for (let j = i; j < cues.length; j++) {
      const b = rows[j];
      const duration = cues[j].end - cues[i].start;
      if (b.skip || duration > limits.max || (j > i && rows[j - 1].pause > 4)) break;
      speech += cues[j].end - cues[j].start;
      detail ||= b.detail;
      result ||= j > i && b.result;
      if (
        duration < limits.min ||
        (hasStops && !b.closed && b.pause < 0.28) ||
        (b.question && !result)
      )
        continue;
      const speechRatio = Math.min(1, speech / duration);
      if (speechRatio < 0.42) continue;
      const score = Math.round(
        36 +
          speechRatio * 18 +
          (a.question ? 14 : a.hook ? 11 : 0) +
          (detail ? 7 : 0) +
          (result ? 12 : 0) +
          (b.closed ? 8 : 0) -
          (a.weak ? 13 : 0) -
          Math.min(10, Math.abs(duration - 40) * 0.18)
      );
      if (score <= best) continue;
      best = score;
      const reason = [
        a.question ? 'Вопрос в начале' : a.hook ? 'Сильное начало' : 'Плотная речь',
        detail && 'конкретные детали',
        result ? 'вывод' : b.closed ? 'конец фразы' : hasStops ? 'пауза' : 'граница реплики',
      ]
        .filter(Boolean)
        .join(' · ');
      spans.push({ i, j, score, reason, speechRatio });
    }
  }
  const clips: Highlight[] = [];
  const topics: Set<string>[] = [];
  for (const { i, j, score, reason, speechRatio } of spans.sort(
    (a, b) => b.score - a.score || a.i - b.i
  )) {
    const start = cues[i].start,
      end = cues[j].end;
    if (clips.some(c => start < c.end && end > c.start)) continue;
    const text = rows
      .slice(i, j + 1)
      .map(c => c.text)
      .join(' ');
    const words = new Set(keywords(text));
    if (
      topics.some(
        t =>
          words.size >= 4 &&
          t.size >= 4 &&
          [...words].filter(w => t.has(w)).length / Math.min(words.size, t.size) > 0.76
      )
    )
      continue;
    const hook = text.split(/(?<=[.!?…])\s+/u)[0].slice(0, 90);
    if (clips.some(c => c.hook === hook)) continue;
    topics.push(words);
    clips.push({
      start,
      end,
      duration: end - start,
      score,
      speechRatio,
      reason,
      hook,
      basis: 'speech',
      ...localPost(text),
    });
    if (clips.length >= (count || 100)) break;
  }
  return clips;
}
