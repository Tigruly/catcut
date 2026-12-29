import { vi, it, expect } from 'vitest';
import { deliver, type Output, type Accounts } from './delivery';
import { invoke } from './tauri';
vi.mock('./tauri', () => ({ invoke: vi.fn(async () => ({ url: 'ok' })) }));
it('waits between uploads, persists successful sends and skips duplicates', async () => {
  vi.useFakeTimers();
  const receipts = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => receipts.get(k),
    setItem: (k: string, v: string) => receipts.set(k, v),
  });
  try {
    const files = ['one.mp4', 'two.mp4'].map(path => ({
      file: { path, moment: { hook: 'x' } } as Output,
      destination: 'shorts' as const,
    }));
    const go = () => deliver(files, {} as Accounts, 5, () => false, vi.fn());
    const work = go();
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(4999);
    expect(invoke).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(await work).toBe(2);
    expect(await go()).toBe(0);
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
