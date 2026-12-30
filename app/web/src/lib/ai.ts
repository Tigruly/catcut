import { useSyncExternalStore } from 'react';
import { invoke, isTauri } from './tauri';
export const providers = {
  auto: 'Авто',
  off: 'Выкл.',
  ollama: 'Ollama',
  lmstudio: 'LM Studio',
  gigachat: 'GigaChat',
};
export type Provider = keyof typeof providers;
export type AI = { provider: Provider; model: string };
const storage = 'catcut.ai.v1';
export const automatic: AI = { provider: 'auto', model: 'local' };
const initial = automatic;
function read(): AI {
  try {
    const { provider, model } = JSON.parse(localStorage.getItem(storage) ?? '{}');
    if (Object.hasOwn(providers, provider) && typeof model === 'string') return { provider, model };
  } catch {
    /* preferences are optional */
  }
  return initial;
}
let config = read();
const listeners = new Set<() => void>();
export function saveAI(next: AI) {
  config = { model: next.model.trim(), provider: next.provider };
  try {
    localStorage.setItem(storage, JSON.stringify(config));
  } catch {
    /* session only */
  }
  listeners.forEach(f => f());
}
export function useAI() {
  return useSyncExternalStore(
    cb => {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },
    () => config
  );
}
export function parseReply(raw: string) {
  const first = raw.indexOf('{'),
    last = raw.lastIndexOf('}');
  try {
    if (first >= 0 && last > first)
      return JSON.parse(raw.slice(first, last + 1)) as Record<string, unknown>;
  } catch {
    /* show a readable message */
  }
  throw Error(
    'Модель вернула ответ без корректного JSON. Повторите запрос или выберите другую модель.'
  );
}
export const currentAI = () => config;
export type Ask = (instruction: string, input: unknown) => Promise<Record<string, unknown>>;

// Auto checks loaded local models once per operation. Explicit providers never
// silently switch, and a settings change cancels pending automatic requests.
export async function assisted<T>(
  ai: AI,
  run: (ask: Ask) => Promise<T>,
  offline: () => T | Promise<T>,
  stopped = () => false
): Promise<T> {
  const check = () => {
    if (config !== ai || stopped()) throw Error('Поиск остановлен или сменился помощник.');
  };
  check();
  if (ai.provider !== 'auto') return run((q, input) => complete(ai, q, input, check));
  try {
    const local = isTauri() ? await invoke<AI>('ai_running_model') : null;
    check();
    if (local?.model && (local.provider === 'ollama' || local.provider === 'lmstudio')) {
      const result = await run((q, input) => complete(local, q, input, check));
      check();
      return result;
    }
  } catch {
    // A stopped server or invalid JSON should never prevent local editing.
    check();
  }
  return offline();
}

async function complete(ai: AI, instruction: string, input: unknown, check: () => void) {
  if (!isTauri() || ai.provider === 'off' || !ai.model)
    throw Error('Выберите модель в настройках CatCut.');
  check();
  const raw = await invoke<string>('ai_complete', {
    ...ai,
    instruction,
    input: JSON.stringify(input),
  });
  check();
  return parseReply(raw ?? '');
}
