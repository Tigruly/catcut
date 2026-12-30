import { useEffect, useRef, useState } from 'react';
import { Sparkles } from 'lucide-react';
import { useSession } from '@/state';
import { providers, useAI } from '@/lib/ai';
import { findHighlights } from '@/lib/highlights';

export function HighlightSearch({ onDone }: { onDone?: () => void }) {
  const s = useSession(),
    ai = useAI();
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const seq = useRef(0);
  useEffect(
    () => () => {
      seq.current++;
    },
    []
  );
  if (!s.source || ai.provider === 'off') return null;
  const disabled =
    s.analysis.status === 'running' ||
    s.transcript.status === 'running' ||
    s.exportState.status === 'running' ||
    !ai.model;
  const start = async () => {
    const run = ++seq.current;
    const stopped = () => run !== seq.current;
    setBusy(true);
    try {
      setMessage('Подготовка текста…');
      const partial = /(^|[\\/])clips-[^-]+-[a-f0-9]+\.srt$/i.test(s.transcript.srtPath ?? '');
      const cues = s.cues.length && !partial ? s.cues : await s.transcribe({ full: true });
      if (stopped()) return;
      if (!cues?.length)
        throw Error('Не удалось получить речь. Проверьте звуковую дорожку или импортируйте SRT.');
      const picks = await findHighlights(ai, cues, s.length, s.count, setMessage, stopped);
      if (stopped()) return;
      if (!picks.length) {
        setMessage('Нет подходящих фрагментов. Попробуйте изменить длину клипа.');
        return;
      }
      s.applyHighlights(picks);
      setMessage('Выбрано клипов: ' + picks.length);
      onDone?.();
    } catch (e) {
      if (!stopped()) setMessage(String(e));
    } finally {
      if (!stopped()) setBusy(false);
    }
  };
  return (
    <section className="sec cc-ai">
      <div className="sec-h">
        <div className="sec-t">
          <Sparkles size={14} />
          {ai.provider === 'auto' ? 'Подбор по речи' : 'Поиск по смыслу'}
        </div>
        <span className="sec-note">{providers[ai.provider]}</span>
      </div>
      <div className="sec-sub">
        {ai.provider === 'auto' &&
          'При открытии видео с включённым поиском по речи подбор начнётся автоматически. '}
        {ai.provider === 'gigachat' ? 'Текст будет отправлен в GigaChat. ' : ''}В пачку войдут
        лучшие моменты длиной {s.length.min}–{s.length.max} с. Для каждого подготовим пост.
        Остальные клипы останутся в проекте.
      </div>
      {busy ? (
        <button
          className="chip"
          onClick={() => {
            seq.current++;
            setBusy(false);
            setMessage('Поиск остановлен.');
          }}
        >
          Остановить поиск
        </button>
      ) : (
        <button className="btn-accent btn-wide" disabled={disabled} onClick={() => void start()}>
          {ai.provider === 'auto' ? 'Подобрать по репликам' : 'Подобрать клипы'}
        </button>
      )}
      {message && (
        <div role="status" className="sec-sub">
          {message}
        </div>
      )}
    </section>
  );
}
