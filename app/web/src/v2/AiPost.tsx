import { useState } from 'react';
import { Sparkles } from 'lucide-react';
import { useSession } from '@/state';
import { providers, useAI } from '@/lib/ai';
import { makePost, clipText, type Draft } from '@/lib/aiPost';
import type { Moment } from '@/types';
export function AiPost({ moment }: { moment: Moment }) {
  const ai = useAI(),
    s = useSession();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (ai.provider === 'off') return null;
  const text = clipText(s.cues, moment);
  const generate = async () => {
    setBusy(true);
    setError('');
    setDraft(null);
    try {
      setDraft(await makePost(ai, text));
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="cc-ai" style={{ marginBottom: 10 }}>
      {text ? (
        <button className="chip on" disabled={busy} onClick={() => void generate()}>
          <Sparkles size={13} />
          {busy ? 'Пишу…' : 'Описание и теги · ' + providers[ai.provider]}
        </button>
      ) : (
        <button
          className="chip"
          disabled={s.transcript.status === 'running'}
          onClick={() => void s.transcribe({ full: true })}
        >
          Распознать речь для поста
        </button>
      )}
      {error && <div className="sec-sub">{error}</div>}
      {draft && (
        <div className="post-preview">
          <div style={{ whiteSpace: 'pre-wrap', fontSize: 12 }}>{draft.description}</div>
          <div className="post-preview-tags">{draft.hashtags.join(' ')}</div>
          <div className="cc-row">
            <button
              className="chip on"
              onClick={() => {
                s.updateMomentPost(moment.id, draft.description, draft.hashtags);
                setDraft(null);
              }}
            >
              Применить
            </button>
            <button className="chip" onClick={() => setDraft(null)}>
              Отмена
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
