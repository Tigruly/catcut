import { useRef, useState } from 'react';
import { deliver, labels, keyFor, type Destination, type Output } from '@/lib/delivery';
import { basename } from '@/lib/format';
import { isTauri } from '@/lib/tauri';

type Props = {
  files: Output[];
  prepare?: (stop: () => boolean) => Promise<Output[]>;
  locked?: boolean;
};
export function Delivery({ files, prepare, locked = false }: Props) {
  const [targets, setTargets] = useState<Destination[]>([]);
  const [paths, setPaths] = useState<string[]>([]);
  const [privacy, setPrivacy] = useState('private');
  const [account, setAccount] = useState('');
  const [meta, setMeta] = useState('');
  const [tiktok, setTiktok] = useState('');
  const [delay, setDelay] = useState(5);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const stop = useRef(false);
  if (!files.length && !prepare && !busy && !message) return null;
  const uploads = files
    .filter(f => paths.includes(f.path))
    .flatMap(file => targets.map(destination => ({ file, destination })))
    .filter(u => !localStorage.getItem(keyFor(u)));
  const missing =
    (targets.includes('reels') && (!account.trim() || !meta.trim())) ||
    (targets.includes('tiktok') && !tiktok.trim());
  const run = async (afterCut = false) => {
    setBusy(true);
    stop.current = false;
    try {
      setMessage(afterCut ? 'Жду завершения монтажа…' : 'Подготовка очереди…');
      const queue =
        afterCut && prepare
          ? (await prepare(() => stop.current)).flatMap(file =>
              targets.map(destination => ({ file, destination }))
            )
          : uploads;
      const sent = await deliver(
        queue,
        { account, privacy, meta, tiktok },
        delay,
        () => stop.current,
        setMessage
      );
      setMessage((stop.current ? 'Остановлено' : 'Готово') + ' · отправлено: ' + sent);
      setPaths([]);
      setMeta('');
      setTiktok('');
    } catch (e) {
      setMessage(String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <details className="sec cc-radar">
      <summary>
        <b>Очередь публикаций</b>
      </summary>
      <div className="sec cc-ai">
        <div className="cc-row">
          {(Object.keys(labels) as Destination[]).map(d => (
            <button
              className={'chip ' + (targets.includes(d) ? 'on' : '')}
              key={d}
              disabled={busy}
              onClick={() =>
                setTargets(prev => (prev.includes(d) ? prev.filter(t => t !== d) : [...prev, d]))
              }
            >
              {labels[d]}
            </button>
          ))}
        </div>
        {targets.includes('shorts') && (
          <select
            aria-label="Видимость YouTube"
            disabled={busy}
            value={privacy}
            onChange={e => setPrivacy(e.target.value)}
          >
            <option value="private">YouTube · приватно</option>
            <option value="unlisted">YouTube · по ссылке</option>
            <option value="public">YouTube · публично</option>
          </select>
        )}
        {targets.includes('reels') && (
          <>
            <div className="sec-sub">
              Публикация Reels в профессиональном аккаунте через Facebook Login. Нужен доступ
              instagram_content_publish.
            </div>
            <input
              disabled={busy}
              placeholder="Instagram ID"
              value={account}
              onChange={e => setAccount(e.target.value)}
            />
            <input
              disabled={busy}
              autoComplete="off"
              type="password"
              placeholder="Токен Meta"
              value={meta}
              onChange={e => setMeta(e.target.value)}
            />
          </>
        )}
        {targets.includes('tiktok') && (
          <>
            <div className="sec-sub">
              После загрузки откройте входящие TikTok, добавьте описание и подтвердите публикацию.
            </div>
            <input
              disabled={busy}
              autoComplete="off"
              type="password"
              placeholder="Токен TikTok · video.upload"
              value={tiktok}
              onChange={e => setTiktok(e.target.value)}
            />
          </>
        )}
        {files.length > 0 && (
          <>
            <div className="cc-row">
              <button
                disabled={busy}
                className="chip"
                onClick={() => setPaths(files.map(f => f.path))}
              >
                Выбрать все
              </button>
              <button disabled={busy} className="chip" onClick={() => setPaths([])}>
                Снять
              </button>
            </div>
            <div style={{ maxHeight: 190, overflowY: 'auto' }}>
              {files.map(file => {
                const sent = (Object.keys(labels) as Destination[]).filter(destination =>
                  localStorage.getItem(keyFor({ file, destination }))
                );
                return (
                  <label
                    key={file.path}
                    className="sec-sub"
                    style={{ display: 'block', marginBottom: 8 }}
                  >
                    <input
                      style={{ width: 'auto' }}
                      type="checkbox"
                      disabled={busy}
                      checked={paths.includes(file.path)}
                      onChange={e =>
                        setPaths(
                          e.target.checked
                            ? [...paths, file.path]
                            : paths.filter(p => p !== file.path)
                        )
                      }
                    />{' '}
                    {basename(file.path)}
                    {sent.length > 0 && <div>✓ {sent.map(t => labels[t]).join(', ')}</div>}
                  </label>
                );
              })}
            </div>
          </>
        )}
        <label className="cc-row sec-sub">
          Пауза между отправками, с
          <input
            type="number"
            disabled={busy}
            min={5}
            max={3600}
            value={delay}
            onChange={e => setDelay(Math.min(3600, Math.max(5, Number(e.target.value))))}
          />
        </label>
        {prepare && !busy && (
          <>
            <div className="sec-sub">
              Будут отправлены все новые клипы из выбранных исходников. Старые файлы в эту отправку
              не входят.
            </div>
            <button
              className="btn-accent"
              disabled={locked || missing || !targets.length || !isTauri()}
              onClick={() => void run(true)}
            >
              Нарезать и отправить{' '}
              {targets.length ? '· ' + targets.map(d => labels[d]).join(', ') : ''}
            </button>
          </>
        )}
        {busy ? (
          <button
            className="chip"
            onClick={() => {
              stop.current = true;
            }}
          >
            Остановить после текущей операции
          </button>
        ) : (
          <button
            className="btn-accent"
            disabled={locked || missing || !uploads.length || !isTauri()}
            onClick={() => void run()}
          >
            Отправить выбранные · {uploads.length}
          </button>
        )}
        {message && (
          <div role="status" className="sec-sub">
            {message}
          </div>
        )}
      </div>
    </details>
  );
}
