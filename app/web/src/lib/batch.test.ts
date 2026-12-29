import { expect, vi, it } from 'vitest';
import { processBatch } from './batch';
import type { Candidate } from './discovery';
import type { SessionValue } from '@/state/sessionTypes';
const { actions } = vi.hoisted(() => ({ actions: [] as string[] }));
vi.mock('./tauri', () => ({
  invoke: async (cmd: string, args: { path: string; options?: { input: string } }) => {
    actions.push(cmd + ':' + (args.options?.input ?? args.path));
    return [{ text: 'speech' }];
  },
}));
vi.mock('./jobs', () => ({
  awaitJobDone: async () => ({
    subs: { srtPath: 'text' },
    export: { files: [{ path: 'output' }] },
  }),
}));
vi.mock('./highlights', () => ({ findHighlights: async () => [{ start: 1, end: 8, score: 90 }] }));
it('transcribes both files before selecting and rendering each in turn', async () => {
  const saved = vi.fn();
  await processBatch(
    [
      { path: 'a', id: '1' },
      { path: 'b', id: '2' },
    ] as Candidate[],
    { settings: {}, subs: {}, crop: {}, hookConfig: {} } as SessionValue,
    { provider: 'ollama', model: 'test' },
    vi.fn(),
    () => false,
    saved
  );
  expect(actions).toEqual([
    'start_transcribe:a',
    'start_transcribe:b',
    'subtitle_cues:text',
    'start_export:a',
    'subtitle_cues:text',
    'start_export:b',
  ]);
  expect(saved).toHaveBeenCalledTimes(2);
});
