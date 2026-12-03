import { useEffect, useState } from 'react';

import { invoke, isTauri } from '@/lib/tauri';

/**
 * Кадры моментов: ffmpeg-вызовы идут не более двух одновременно, результат
 * кэшируется по LRU. Раньше три параллельных ffmpeg на 20 карточек давали
 * заметный всплеск CPU и памяти при каждом открытии экрана.
 */
const CACHE_LIMIT = 48;
const PARALLEL = 2;
const cache = new Map<string, string>();
let running = 0;
const queue: Array<() => void> = [];

function remember(key: string, value: string) {
  cache.delete(key);
  cache.set(key, value);
  while (cache.size > CACHE_LIMIT) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

function lookup(key: string): string | undefined {
  const hit = cache.get(key);
  if (hit !== undefined) {
    cache.delete(key);
    cache.set(key, hit);
  }
  return hit;
}

function pump() {
  while (running < PARALLEL && queue.length) {
    const job = queue.shift();
    if (!job) break;
    running += 1;
    job();
  }
}

export function useMomentFrame(path: string | null, time: number) {
  const key = path ? `${path}@${time.toFixed(2)}` : '';
  const [url, setUrl] = useState<string | null>(() => (key ? (lookup(key) ?? null) : null));

  useEffect(() => {
    if (!path || !isTauri()) return;
    const cached = lookup(key);
    if (cached) {
      setUrl(cached);
      return;
    }
    let alive = true;
    const sourcePath: string = path;
    queue.push(() => {
      if (!alive) {
        running -= 1;
        pump();
        return;
      }
      void invoke<string>('preview_frame', { path: sourcePath, time })
        .then(data => {
          if (!data) return;
          remember(key, data);
          if (alive) setUrl(data);
        })
        .catch(() => undefined)
        .finally(() => {
          running -= 1;
          pump();
        });
    });
    pump();
    return () => {
      alive = false;
    };
  }, [key, path, time]);

  return url;
}
