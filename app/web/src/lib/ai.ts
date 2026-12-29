import { useSyncExternalStore } from 'react';
import { invoke, isTauri } from './tauri';
export const providers = {
  off: 'Выкл.',
  ollama: 'Ollama',
  lmstudio: 'LM Studio',
  gigachat: 'GigaChat',
};
export type Provider = keyof typeof providers;
export type AI = { provider: Provider; model: string };
const storage = 'catcut.ai.v1';
const initial: AI = { provider: 'off', model: '' };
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
export async function complete(ai: AI, instruction: string, input: unknown) {
  if (!isTauri() || ai.provider === 'off' || !ai.model)
    throw Error('Выберите модель в настройках CatCut.');
  if (config !== ai) throw Error('Модель была изменена. Повторите запрос.');
  const raw = await invoke<string>('ai_complete', {
    ...ai,
    instruction,
    input: JSON.stringify(input),
  });
  return parseReply(raw ?? '');
}
