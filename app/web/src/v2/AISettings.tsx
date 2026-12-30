import { useState } from 'react';
import { Sparkles } from 'lucide-react';
import { automatic, providers, saveAI, useAI, type Provider } from '@/lib/ai';
import { invoke, isTauri } from '@/lib/tauri';

export function AISettings() {
  const ai = useAI();
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [state, setState] = useState('');
  const [models, setModels] = useState<string[]>([]);
  const cloud = ai.provider === 'gigachat';
  const connect = async (clear = false) => {
    if (!isTauri()) return;
    setBusy(true);
    setState('');
    try {
      const names =
        (await invoke<string[]>('ai_models', {
          provider: ai.provider,
          key: clear ? '' : cloud && key.trim() ? key.trim() : null,
        })) ?? [];
      setKey('');
      setModels(names);
      if (!clear && !names.includes(ai.model)) saveAI({ ...ai, model: names[0] ?? '' });
      setState(clear ? 'Ключ удалён из памяти.' : 'Подключено · доступно моделей: ' + names.length);
    } catch (e) {
      setState(String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="sec cc-ai">
      <div className="sec-h">
        <div className="sec-t">
          <Sparkles size={14} /> Помощник монтажа
        </div>
        <span className="sec-note">{cloud ? 'облако' : 'локально'}</span>
      </div>
      <div className="chips">
        {(Object.keys(providers) as Provider[]).map(p => (
          <button
            key={p}
            disabled={busy}
            className={'chip ' + (ai.provider === p ? 'on' : '')}
            onClick={() => {
              if (p === ai.provider) return;
              setState('');
              setModels([]);
              setKey('');
              saveAI(
                p === 'auto'
                  ? automatic
                  : { provider: p, model: p === 'gigachat' ? 'GigaChat' : '' }
              );
            }}
          >
            {providers[p]}
          </button>
        ))}
      </div>
      {ai.provider === 'auto' ? (
        <div className="sec-sub">
          Откройте видео. CatCut сам распознает речь и подготовит клипы с описаниями и тегами. Если
          в Ollama или LM Studio уже загружена локальная модель, она поможет с отбором. Без неё
          CatCut оценит фразы, паузы и концовки на этом устройстве. Ключи не нужны.
        </div>
      ) : ai.provider === 'off' ? (
        <div className="sec-sub">Базовый поиск моментов и субтитры работают без ИИ-помощника.</div>
      ) : (
        <>
          <div className="sec-sub">
            {cloud
              ? 'По вашей команде текст реплик или данные о видео отправляются в GigaChat. Ключ для физических лиц хранится в памяти до выхода из CatCut.'
              : ai.provider === 'ollama'
                ? 'Запустите Ollama с локальной моделью на порту 11434. Для офлайн-работы выберите скачанную модель.'
                : 'Запустите локальный сервер LM Studio на порту 1234 и загрузите модель.'}
          </div>
          {cloud && (
            <input
              type="password"
              autoComplete="off"
              disabled={busy || !isTauri()}
              placeholder="Ключ авторизации GigaChat API"
              value={key}
              onChange={e => setKey(e.target.value)}
            />
          )}
          <div className="cc-row">
            <input
              aria-label="Модель"
              placeholder="Название модели"
              disabled={busy}
              list="cc-models"
              value={ai.model}
              onChange={e => saveAI({ ...ai, model: e.target.value })}
            />
            <datalist id="cc-models">
              {models.map(m => (
                <option key={m} value={m} />
              ))}
            </datalist>
            <button
              className="chip on"
              disabled={!isTauri() || busy}
              onClick={() => void connect()}
            >
              {busy ? 'Проверяю…' : 'Проверить и найти модели'}
            </button>
            {cloud && (
              <button className="chip" disabled={busy} onClick={() => void connect(true)}>
                Забыть ключ
              </button>
            )}
          </div>
          {state && (
            <div role="status" className="sec-sub">
              {state}
            </div>
          )}
        </>
      )}
    </section>
  );
}
