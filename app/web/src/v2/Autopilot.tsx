import { Delivery } from './Delivery';
import { readBatch, saveBatch, processBatch, type Rendered } from '@/lib/batch';
import { fmtClock } from '@/lib/format';
import { useRef, useState, useEffect } from 'react';
import { Radar, FolderOpen } from 'lucide-react';
import { useSession } from '@/state';
import { useAI, providers } from '@/lib/ai';
import { discover, type Candidate } from '@/lib/discovery';
import { invoke, isTauri } from '@/lib/tauri';
import { basename } from '@/lib/format';
import type { PickedMedia } from '@/types';

export function Autopilot() {
  const s = useSession(),
    ai = useAI();
  const [batch, setBatch] = useState(readBatch);
  const [automatic, setAutomatic] = useState(false);
  const [folder, setFolder] = useState('');
  const [monitor, setMonitor] = useState(false);
  const [region, setRegion] = useState('US');
  const [topic, setTopic] = useState('Интервью, истории, подкасты');
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const stop = useRef(false);
  const disabled =
    busy ||
    !isTauri() ||
    s.analysis.status === 'running' ||
    s.exportState.status === 'running' ||
    s.transcript.status === 'running';
  const chooseDir = async () => {
    try {
      const dir = await invoke<string>('pick_output_dir');
      if (dir) setFolder(dir);
    } catch (e) {
      setMessage(String(e));
    }
  };
  const cut = async (list: Candidate[], cancel = () => false) => {
    const fresh: Rendered[] = [];
    let current = batch;
    await processBatch(
      list,
      s,
      ai,
      setMessage,
      () => stop.current || cancel(),
      (id, clips) => {
        fresh.push(...clips);
        current = {
          history: [...current.history, id].slice(-2000),
          renders: [...clips, ...current.renders].slice(0, 200),
        };
        setBatch(current);
        saveBatch(current);
      }
    );
    setMessage(stop.current || cancel() ? 'Остановлено.' : 'Новых клипов: ' + fresh.length);
    return stop.current || cancel() ? [] : fresh;
  };
  const pending = candidates.filter(v => !batch.history.includes(v.id));
  const prepare =
    pending.length && pending.every(v => v.path) && ai.provider !== 'off' && ai.model
      ? async (cancel: () => boolean) => {
          setBusy(true);
          stop.current = false;
          try {
            return await cut(pending, cancel);
          } finally {
            setBusy(false);
          }
        }
      : undefined;
  const manualCut = async () => {
    setBusy(true);
    stop.current = false;
    try {
      await cut(candidates.filter(v => !batch.history.includes(v.id)));
    } catch (e) {
      setMessage(String(e));
    } finally {
      setBusy(false);
    }
  };
  const addLocal = async () => {
    try {
      const picked = await invoke<PickedMedia>('pick_source');
      if (!picked) return;
      if (candidates.some(v => v.path === picked.path)) throw Error('Этот файл уже в очереди.');
      setCandidates(old => [
        ...old,
        {
          id: crypto.randomUUID(),
          title: basename(picked.path),
          description: '',
          date: '',
          duration: '',
          channel: 'Локальный файл',
          reason: '',
          score: 0,
          path: picked.path,
        },
      ]);
    } catch (e) {
      setMessage(String(e));
    }
  };
  const search = async () => {
    stop.current = false;
    setBusy(true);
    setMessage('Проверяю источники…');
    try {
      const paths = folder ? await invoke<string[]>('library_videos', { folder }) : [];
      const list = await discover(
        ai,
        region,
        topic,
        paths ?? [],
        Math.max(60, s.length.min),
        batch.history,
        setMessage,
        () => stop.current,
        automatic
      );
      if (stop.current) return;
      setCandidates(list);
      if (automatic && list.length === 2 && list.every(v => v.path)) {
        await cut(list);
        return;
      }
      setMessage(list.length ? 'Отобрано видео: ' + list.length : 'Новых подходящих видео нет.');
    } catch (e) {
      setMonitor(false);
      setMessage(String(e));
    } finally {
      setBusy(false);
    }
  };
  // The timer is active only during this app session and never replaces an unprocessed queue.
  const scanRef = useRef(search);
  scanRef.current = search;
  const paused =
    disabled || pending.some(v => !v.score) || !ai.model || ai.provider === 'off' || !automatic;
  useEffect(() => {
    if (!monitor || paused) return;
    const timer = window.setTimeout(() => void scanRef.current(), 60 * 60 * 1000);
    return () => window.clearTimeout(timer);
  }, [monitor, paused]);
  useEffect(() => {
    setMonitor(false);
  }, [ai.provider, ai.model, topic, region, folder]);
  const attach = async (index: number) => {
    try {
      const picked = await invoke<PickedMedia>('pick_source');
      if (!picked) return;
      if (candidates.some((c, i) => i !== index && c.path === picked.path))
        throw Error('Этот файл уже в очереди.');
      setCandidates(old => old.map((v, i) => (i === index ? { ...v, path: picked.path } : v)));
    } catch (e) {
      setMessage(String(e));
    }
  };
  return (
    <details className="scard cc-radar">
      <summary>
        <Radar size={17} />
        <b>Автопилот</b>
        <span>
          {busy
            ? message
            : monitor
              ? 'Мониторинг YouTube'
              : 'Поиск видео · очередь из двух исходников'}
        </span>
      </summary>
      <div className="sec cc-ai">
        <div className="sec-sub">
          Ищем в популярном и среди последних видео до 100 подписок YouTube. Порог отбора — 75 из
          100.
        </div>
        <div className="cc-row">
          <input
            title="Код страны для популярных видео YouTube"
            aria-label="Регион YouTube"
            style={{ maxWidth: 54 }}
            value={region}
            maxLength={2}
            onChange={e => setRegion(e.target.value.toUpperCase())}
            disabled={busy}
          />
          <input
            aria-label="Интересующие темы"
            placeholder="Темы"
            value={topic}
            maxLength={300}
            onChange={e => setTopic(e.target.value)}
            disabled={busy}
          />
          <button className="chip" disabled={disabled} onClick={() => void chooseDir()}>
            <FolderOpen size={14} />
            {folder ? basename(folder) : 'Папка исходников'}
          </button>
        </div>
        <div className="sec-sub">
          Используйте свои или лицензированные оригиналы. Для привязки укажите файл или назовите его
          «Название [ID].mp4».
        </div>
        <div className="cc-row">
          <button
            className="btn-accent"
            disabled={disabled || ai.provider === 'off' || !ai.model || region.length !== 2}
            onClick={() => void search()}
          >
            Найти два видео {ai.provider !== 'off' && '· ' + providers[ai.provider]}
          </button>
          {busy && (
            <button
              className="chip"
              onClick={() => {
                stop.current = true;
                setMonitor(false);
                setMessage('Останавливаю после текущего запроса…');
              }}
            >
              Стоп
            </button>
          )}
          {ai.provider === 'gigachat' && (
            <span className="sec-sub">Темы и описания будут отправлены в GigaChat.</span>
          )}
        </div>
        <div className="cc-row">
          <button
            className="chip"
            disabled={disabled || candidates.length >= 2}
            onClick={() => void addLocal()}
          >
            + Локальный файл
          </button>
          <label className="sec-sub">
            <input
              type="checkbox"
              style={{ width: 'auto' }}
              disabled={busy || !folder}
              checked={automatic}
              onChange={e => {
                setAutomatic(e.target.checked);
                setMonitor(false);
              }}
            />{' '}
            Искать только в папке и нарезать найденную пару
          </label>
        </div>
        {automatic && (
          <label className="sec-sub">
            <input
              type="checkbox"
              style={{ width: 'auto' }}
              checked={monitor}
              disabled={!ai.model || ai.provider === 'off'}
              onChange={e => setMonitor(e.target.checked)}
            />{' '}
            Проверять каждый час, пока открыт CatCut. Добавленные вручную файлы ставят поиск на
            паузу.
          </label>
        )}
        <div className="cc-row">
          <button className="chip" disabled={disabled} onClick={() => void s.pickBanner()}>
            {s.banner ? 'Заменить баннер' : '+ Баннер PNG'}
          </button>
          {s.banner && (
            <label className="sec-sub">
              <input
                type="checkbox"
                style={{ width: 'auto' }}
                disabled={disabled}
                checked={s.banner.enabled}
                onChange={e => s.patchBanner({ enabled: e.target.checked })}
              />{' '}
              На все клипы · {basename(s.banner.path)}
            </label>
          )}
        </div>
        <div className="cc-steps">
          <span>
            <b>01</b> Речь · {candidates.filter(c => c.path).length}/2
          </span>
          <span>
            <b>02</b> Отбор · {s.length.min}–{s.length.max} с
          </span>
          <span>
            <b>03</b> MP4 · {s.format}
          </span>
        </div>
        <div className="sec-sub">
          {ai.provider === 'off' || !ai.model
            ? 'Выберите модель в настройках, чтобы начать поиск и нарезку. '
            : ''}
          {monitor ? (paused ? 'Мониторинг на паузе. ' : 'Мониторинг включён. ') : ''}
          Экспорт с обычным кадрированием.{' '}
          {s.banner?.enabled && (
            <strong>На всех клипах будет баннер «{basename(s.banner.path)}». </strong>
          )}
          {ai.provider === 'gigachat' ? 'Текст будет отправлен в GigaChat.' : ''}
        </div>
        {message && (
          <div role="status" className="sec-sub">
            {message}
          </div>
        )}
        {candidates.map((v, i) => (
          <div className="cc-result" key={v.id}>
            <div className="sec-note">
              {v.channel} {v.score > 0 ? ' · ' + v.score + '/100 · ' + v.id : ''}
            </div>
            <b>{v.title}</b>
            <div className="sec-sub">{v.reason}</div>
            <div className="cc-row">
              {v.score > 0 && (
                <button
                  className="chip"
                  onClick={() =>
                    void invoke('open_url', {
                      url: 'https://www.youtube.com/watch?v=' + v.id,
                    }).catch(e => setMessage(String(e)))
                  }
                >
                  YouTube
                </button>
              )}
              <button
                className="chip"
                disabled={busy}
                onClick={() => setCandidates(old => old.filter(c => c.id !== v.id))}
              >
                Убрать
              </button>
              <button disabled={disabled} className="chip" onClick={() => void attach(i)}>
                {v.path ? basename(v.path) : 'Указать оригинал'}
              </button>
            </div>
          </div>
        ))}
        {candidates.length > 0 && (
          <button
            className="btn-accent"
            disabled={
              disabled ||
              !ai.model ||
              ai.provider === 'off' ||
              candidates.some(v => !v.path) ||
              candidates.every(v => batch.history.includes(v.id))
            }
            onClick={() => void manualCut()}
          >
            Нарезать очередь
          </button>
        )}
        <Delivery files={batch.renders} prepare={prepare} locked={disabled} />
        {batch.renders.length > 0 && (
          <details>
            <summary>Готовые клипы · {batch.renders.length}</summary>
            {batch.renders.map(r => (
              <div key={r.path} className="cc-result">
                <b>
                  {fmtClock(r.moment.start)} – {fmtClock(r.moment.end)} · {r.moment.hook}
                </b>
                <div className="sec-sub">
                  {r.moment.description} {r.moment.hashtags?.join(' ')}
                </div>
                <button
                  className="chip"
                  onClick={() =>
                    void invoke('open_folder', { path: r.folder }).catch(e => setMessage(String(e)))
                  }
                >
                  Открыть папку
                </button>
              </div>
            ))}
          </details>
        )}
      </div>
    </details>
  );
}
