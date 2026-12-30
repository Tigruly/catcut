import { it, expect, vi, beforeEach } from 'vitest';
import { currentAI, saveAI, automatic } from './ai';
import { findHighlights } from './highlights';
import { localCandidates } from './discovery';
import { localHighlights, localPost } from './localHighlights';
import { invoke } from './tauri';
vi.mock('./tauri', () => ({ isTauri: () => true, invoke: vi.fn() }));
beforeEach(() => {
  vi.mocked(invoke).mockReset();
  saveAI(automatic);
});
const rows = [
  'Всем привет!',
  'Спонсор выпуска предлагает скидку по промокоду.',
  'Почему аккумулятор разрядился за 5 минут?',
  'Камера стояла на морозе.',
  'В итоге выручила тёплая куртка.',
  'Ссылка в описании.',
  'Как снять северное сияние?',
  'Понадобится штатив.',
  'Поэтому выдержку сократили до двух секунд.',
].map((text, i) => ({ text, start: i * 5, end: (i + 1) * 5 }));
const limits = { min: 15, max: 20 };
const run = () => findHighlights(currentAI(), rows, limits, 4, vi.fn(), () => false);
it('selects separate answers, skipping ad breaks and greetings without any server', async () => {
  vi.mocked(invoke).mockResolvedValue(null);
  const result = await run();
  expect(invoke).toHaveBeenCalledTimes(1);
  expect(invoke).toHaveBeenCalledWith('ai_running_model');
  expect(result.map(r => [r.start, r.end])).toEqual([
    [10, 25],
    [30, 45],
  ]);
  expect(result[0].description).toContain('куртка');
  expect(result[0].description).not.toContain('промокод');
  expect(result[0].hashtags).toContain('#аккумулятор');
  expect(result[1].reason).toContain('вывод');
});
it('never joins a hard silence or repeats the same story', () => {
  const a = rows.slice(2, 5);
  expect(localHighlights(a.slice(0, 2).concat({ ...a[2], start: 25, end: 26 }), limits, 3)).toEqual(
    []
  );
  expect(
    localHighlights(
      a.concat(a.map(c => ({ ...c, start: c.start + 50, end: c.end + 50 }))),
      limits,
      0
    )
  ).toHaveLength(1);
  expect(localHighlights(a, limits, 1)[0].duration).toBe(15);
  expect(localPost(a[0].text).description).toBe(a[0].text);
});
it('recognizes loaded local providers, rejects accidental cloud selection and handles bad JSON', async () => {
  vi.mocked(invoke)
    .mockResolvedValueOnce({ provider: 'ollama', model: 'test' })
    .mockResolvedValueOnce('bad response');
  expect(await run()).toHaveLength(2);
  expect(invoke).toHaveBeenLastCalledWith(
    'ai_complete',
    expect.objectContaining({ provider: 'ollama', model: 'test' })
  );
  vi.mocked(invoke).mockClear().mockResolvedValueOnce({ provider: 'gigachat', model: 'test' });
  expect(await run()).toHaveLength(2);
  expect(invoke).toHaveBeenCalledTimes(1);
});
it('uses a valid local reply and respects cancellation', async () => {
  vi.mocked(invoke)
    .mockResolvedValueOnce({ provider: 'lmstudio', model: 'running' })
    .mockResolvedValueOnce(
      JSON.stringify({
        clips: [
          {
            first: 2,
            last: 4,
            score: 91,
            title: 'Холод',
            description: 'Камера замёрзла',
            hashtags: ['камера'],
          },
        ],
      })
    );
  expect(await run()).toMatchObject([{ basis: 'ИИ', start: 10, end: 25, hook: 'Холод' }]);
  vi.mocked(invoke).mockClear();
  expect(await findHighlights(currentAI(), rows, limits, 4, vi.fn(), () => true)).toEqual([]);
  expect(invoke).not.toHaveBeenCalled();
});
it('matches titles to topics without a language model', () => {
  const list = ['Северное сияние: как снять', 'Трейлер про сияние', 'Наука'].map((title, i) => ({
    id: String(i),
    title,
    channel: '',
    description: '',
    date: '',
    duration: 'PT8M',
  }));
  expect(localCandidates(list, 'сияние').videos.map(r => r.index)).toEqual([0]);
});
it('groups topic phrases and skips common verbs', () => {
  const draft = localPost('Как мы сняли северное сияние в Исландии? В первую ночь было холодно.');
  expect(draft.hashtags).toContain('#северноесияние');
  expect(draft.hashtags).not.toContain('#сняли');
  expect(draft.hashtags).not.toContain('#северное');
});
