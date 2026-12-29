import { expect, it } from 'vitest';
import { parseReply } from './ai';
import { clipText, postFrom } from './aiPost';
it('rejects malformed posts, strips platform tags and removes duplicates', () => {
  expect(() => parseReply('error')).toThrow();
  expect(() => postFrom({ description: 'test', hashtags: [] })).toThrow();
  expect(
    postFrom(
      parseReply('Ответ {"description":" Пример ","hashtags":["#Тема","Тема","tiktok","А Б"]}')
    )
  ).toEqual({ description: 'Пример', hashtags: ['#Тема', '#АБ'] });
});
it('uses only spoken words inside the clip', () => {
  expect(
    clipText(
      [
        {
          start: 0,
          end: 2,
          text: 'раз два',
          words: [
            { word: 'раз', start: 0, end: 1 },
            { word: 'два', start: 1, end: 2 },
          ],
        },
      ],
      { start: 1, end: 3 }
    )
  ).toBe('два');
});
