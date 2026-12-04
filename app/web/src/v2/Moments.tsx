import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Clapperboard,
  Download,
  Layers,
  Pause,
  Play,
  Copy,
  Hash,
  Plus,
  RefreshCw,
  Scissors,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';

import { CompositionPlayer, type CompositionPlayerHandle } from '@/components/CompositionPlayer';
import { useSession } from '@/state';
import { fmtClock, fmtScore, plural, resampleWaveform, scoreOf10 } from '@/lib/format';
import { useMomentFrame } from './useMomentFrame';
import type { Moment } from '@/types';
import { cn } from '@/lib/utils';

type FilterId = 'all' | 'hot' | 'speech' | 'short' | 'manual';

/** Текст поста: описание и хэштеги, готовые к вставке в площадку. */
function postText(m: Moment): string {
  const description = (m.description ?? m.hook ?? '').trim();
  const tags = (m.hashtags ?? []).join(' ').trim();
  return [description, tags].filter(Boolean).join('\n\n');
}

async function copyPost(m: Moment): Promise<boolean> {
  const text = postText(m);
  if (!text) return false;
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export function MomentsStage({
  onCompose,
  onEditor,
}: {
  onCompose: (id: number) => void;
  onEditor: () => void;
}) {
  const s = useSession();
  const total = s.source?.info.duration ?? 0;
  const [filter, setFilter] = useState<FilterId>('all');
  const [order, setOrder] = useState<'score' | 'time'>('score');

  const filtered = useMemo(() => {
    return s.moments.filter(m => {
      if (filter === 'hot') return scoreOf10(m.score) >= 7;
      if (filter === 'speech') return m.speechRatio >= 0.6;
      if (filter === 'short') return m.duration <= 35;
      if (filter === 'manual') return m.basis === 'manual';
      return true;
    });
  }, [s.moments, filter]);

  const ordered = useMemo(() => {
    const list = [...filtered];
    if (order === 'score') {
      list.sort((a, b) => b.score - a.score || a.start - b.start);
    } else {
      list.sort((a, b) => a.start - b.start);
    }
    return list;
  }, [filtered, order]);

  const chosenInView = ordered.filter(moment => s.selected.has(moment.id)).length;

  const focus = s.moments.find(m => m.id === s.focusId) ?? filtered[0] ?? s.moments[0] ?? null;

  return (
    <>
      <div className="stagebar">
        <div className="pill">
          <b>{filtered.length}</b> {plural(filtered.length, 'момент', 'момента', 'моментов')} ·{' '}
          {fmtClock(total)} · {s.selected.size} в пачке
        </div>
        <button
          className="chip"
          onClick={() =>
            s.selectMany(
              ordered.map(moment => moment.id),
              chosenInView < ordered.length
            )
          }
          title="Отметить все моменты в текущем фильтре"
        >
          {chosenInView < ordered.length ? 'Выбрать все' : 'Снять все'}
        </button>
        <div className="chips" style={{ marginLeft: 6 }}>
          {(
            [
              { id: 'all', label: 'Все' },
              { id: 'hot', label: '7+ баллов' },
              { id: 'speech', label: 'С речью' },
              { id: 'short', label: 'До 35 с' },
              { id: 'manual', label: `Ручные (${s.manualCount})` },
            ] as { id: FilterId; label: string }[]
          ).map(chip => (
            <button
              key={chip.id}
              className={cn('chip', filter === chip.id && 'on')}
              onClick={() => setFilter(chip.id)}
            >
              {chip.label}
            </button>
          ))}
        </div>
        <div className="sb-right">
          {s.analysis.status === 'running' ? (
            <span className="sec-note">
              {s.analysis.message || 'анализ…'} {Math.round(s.analysis.percent)}%
            </span>
          ) : (
            <span className="sec-note">
              найдено {s.found} · показано {s.returned}
            </span>
          )}
          <button
            className="btn sm"
            onClick={() => setOrder(current => (current === 'score' ? 'time' : 'score'))}
            title="Порядок моментов в списке"
          >
            {order === 'score' ? '↓ по оценке' : '↓ по времени'}
          </button>
          <button className="btn sm" onClick={onEditor} disabled={!s.source}>
            <Scissors size={13} />
            Свой момент
          </button>
          <button
            className="btn sm"
            onClick={() => void s.runAnalysis()}
            disabled={!s.source || s.analysis.status === 'running'}
          >
            <RefreshCw size={13} />
            {s.source ? 'Пересчитать' : 'Нужен источник'}
          </button>
        </div>
      </div>

      {filtered.length ? (
        <div className="mbody" style={{ overflowY: 'auto' }}>
          {ordered.map((m, i) => (
            <MomentCard
              key={m.id}
              m={m}
              i={i}
              path={s.source?.path ?? null}
              active={focus?.id === m.id}
              chosen={s.selected.has(m.id)}
              basis={m.basis || s.basis}
              onFocus={() => s.focus(m.id)}
              onDoubleClick={() => {
                s.focus(m.id);
                onCompose(m.id);
              }}
              onToggle={() => s.toggle(m.id)}
            />
          ))}
        </div>
      ) : (
        <div
          style={{
            flex: 1,
            display: 'grid',
            placeItems: 'center',
            color: 'var(--v2-text3)',
            fontSize: 12,
          }}
        >
          <div style={{ textAlign: 'center', display: 'grid', gap: 10 }}>
            <Clapperboard size={26} style={{ margin: '0 auto', opacity: 0.5 }} />
            {s.moments.length
              ? 'По этому фильтру нет моментов — переключите на «Все»'
              : s.source
                ? 'Моменты ещё не искали — нажмите «Пересчитать» или вырежьте свой в редакторе'
                : 'Сначала выберите источник на первом шаге'}
          </div>
        </div>
      )}

      <SourceMap
        moments={s.moments}
        total={total}
        focusId={focus?.id ?? null}
        waveform={s.waveform}
        onFocus={id => s.focus(id)}
        onCompose={id => {
          s.focus(id);
          onCompose(id);
        }}
      />
    </>
  );
}

export function MomentsInspector({
  active,
  onCompose,
  onEditor,
  onExport,
}: {
  active: boolean;
  onCompose: (id: number) => void;
  onEditor: (id: number) => void;
  onExport: () => void;
}) {
  const s = useSession();
  const index = s.moments.findIndex(m => m.id === (s.focusId ?? s.moments[0]?.id));
  const m = index >= 0 ? s.moments[index] : null;
  const playerRef = useRef<CompositionPlayerHandle | null>(null);
  const [playing, setPlaying] = useState(false);
  const [playTime, setPlayTime] = useState(0);

  useEffect(() => {
    setPlayTime(m?.start ?? 0);
  }, [m?.id, m?.start]);

  if (!m) {
    return (
      <div className="panels">
        <div className="panel" style={{ display: 'flex' }}>
          <div className="sec">
            <div className="sec-t">Момент не выбран</div>
            <div className="sec-sub" style={{ marginTop: 6 }}>
              После анализа здесь появятся живой предпросмотр, оценка, причины и границы.
            </div>
          </div>
        </div>
      </div>
    );
  }

  const clipElapsed = Math.max(0, Math.min(m.duration, playTime - m.start));
  const progressPct = m.duration > 0 ? Math.min(100, (clipElapsed / m.duration) * 100) : 0;

  const bars = [
    { label: 'Оценка', value: scoreOf10(m.score), top: true },
    { label: 'Плотность речи', value: m.speechRatio * 10, top: false },
    {
      label: 'Энергия',
      value: Math.min(10, Math.max(0, ((m.loudness ?? -25) + 45) / 4)),
      top: false,
    },
  ];

  const activeCue = s.cues.find(c => playTime >= c.start && playTime <= c.end);

  return (
    <div className="panels">
      <div className="panel" style={{ display: 'flex', overflowY: 'auto' }}>
        <div className="ph">
          <div className="ph-top">
            <span className="eyebrow">
              {m.basis === 'manual'
                ? 'Ручной клип'
                : `Момент ${String(index + 1).padStart(2, '0')}`}{' '}
              · из {s.moments.length}
            </span>
            <span className="score-big">
              {fmtScore(m.score)}
              <small>/ 10</small>
            </span>
          </div>
          <div className="insp-title">
            Отрезок {fmtClock(m.start)} — {fmtClock(m.end)}
          </div>
          <div className="insp-meta">
            {fmtClock(m.duration)} · {Math.round(m.speechRatio * 100)}% речи · {m.basis || s.basis}
          </div>
        </div>

        {/* Живой предпросмотр выбранного момента */}
        {s.source ? (
          <div className="sec" style={{ paddingBottom: 12 }}>
            <div className="sec-h" style={{ marginBottom: 8 }}>
              <div className="sec-t">Предпросмотр</div>
              <span className="sec-note">
                {fmtClock(clipElapsed)} / {fmtClock(m.duration)}
              </span>
            </div>
            <div
              style={{
                position: 'relative',
                aspectRatio: '16 / 9',
                borderRadius: 9,
                overflow: 'hidden',
                border: '1px solid #2E3644',
                background: '#05060A',
                cursor: 'pointer',
              }}
              onClick={() => playerRef.current?.togglePlay()}
            >
              <CompositionPlayer
                ref={playerRef}
                path={s.source.path}
                codec={s.source.info.videoCodec}
                layout="clean"
                format="16:9"
                start={m.start}
                end={m.end}
                active={active}
                onTime={setPlayTime}
                onPlayingChange={setPlaying}
                className="absolute inset-0"
              />
              {activeCue ? (
                <div
                  style={{
                    position: 'absolute',
                    left: 10,
                    right: 10,
                    bottom: 28,
                    textAlign: 'center',
                    fontSize: 11,
                    fontWeight: 700,
                    color: '#fff',
                    textShadow: '0 1px 6px rgba(0,0,0,.95)',
                    pointerEvents: 'none',
                  }}
                >
                  {activeCue.text}
                </div>
              ) : null}
              <button
                type="button"
                className="play"
                aria-label={playing ? 'Пауза' : 'Смотреть'}
                onClick={e => {
                  e.stopPropagation();
                  playerRef.current?.togglePlay();
                }}
                style={{
                  position: 'absolute',
                  left: '50%',
                  top: '50%',
                  transform: 'translate(-50%, -50%)',
                  opacity: playing ? 0.25 : 0.92,
                  transition: 'opacity .15s',
                }}
              >
                {playing ? <Pause size={13} /> : <Play size={13} />}
              </button>
              <div
                style={{
                  position: 'absolute',
                  left: 0,
                  right: 0,
                  bottom: 0,
                  height: 6,
                  background: 'rgba(255,255,255,.18)',
                  cursor: 'ew-resize',
                }}
                onClick={e => {
                  e.stopPropagation();
                  const rect = e.currentTarget.getBoundingClientRect();
                  const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                  playerRef.current?.seek(m.start + ratio * m.duration);
                }}
              >
                <div
                  style={{
                    width: `${progressPct}%`,
                    height: '100%',
                    background: 'var(--v2-accent)',
                  }}
                />
              </div>
            </div>
          </div>
        ) : null}

        <div className="sec">
          <div className="sec-h">
            <div className="sec-t">Почему выбран</div>
            <span className="sec-note">{m.basis === 'manual' ? 'вручную' : 'оценка'}</span>
          </div>
          <div className="bars">
            {bars.map(b => (
              <div key={b.label} className={cn('bar-row', b.top && 'top')}>
                <span className="bn">{b.label}</span>
                <span className="bar">
                  <i style={{ width: `${Math.min(100, Math.max(4, b.value * 10))}%` }} />
                </span>
                <b>{b.value.toFixed(1)}</b>
              </div>
            ))}
          </div>
          {m.reason ? (
            <div className="sec-sub" style={{ marginTop: 8, color: 'var(--v2-text2)' }}>
              {m.reason}
            </div>
          ) : null}
        </div>

        <div className="sec">
          <div className="sec-h">
            <div className="sec-t">Границы</div>
            <span className="sec-note">длина {fmtClock(m.duration)}</span>
          </div>
          <div className="bounds">
            <div className="bound">
              <div className="bl">Начало</div>
              <div className="bf">{fmtClock(m.start)}</div>
            </div>
            <div className="bound">
              <div className="bl">Конец</div>
              <div className="bf">{fmtClock(m.end)}</div>
            </div>
          </div>
          <div className="nudges" style={{ flexWrap: 'wrap' }}>
            <button
              className="nudge"
              onClick={() => s.editBounds(m.id, Math.max(0, m.start - 1), m.end)}
            >
              Нач −1с
            </button>
            <button className="nudge" onClick={() => s.editBounds(m.id, m.start + 1, m.end)}>
              Нач +1с
            </button>
            <button className="nudge" onClick={() => s.editBounds(m.id, m.start, m.end - 1)}>
              Кон −1с
            </button>
            <button className="nudge" onClick={() => s.editBounds(m.id, m.start, m.end + 1)}>
              Кон +1с
            </button>
            <button
              className="nudge"
              onClick={() => s.editBounds(m.id, Math.max(0, m.start - 0.2), m.end)}
            >
              Нач −0.2с
            </button>
            <button className="nudge" onClick={() => s.editBounds(m.id, m.start + 0.2, m.end)}>
              Нач +0.2с
            </button>
            <button className="nudge" onClick={() => s.editBounds(m.id, m.start, m.end - 0.2)}>
              Кон −0.2с
            </button>
            <button className="nudge" onClick={() => s.editBounds(m.id, m.start, m.end + 0.2)}>
              Кон +0.2с
            </button>
          </div>
        </div>

        <div className="sec">
          <div className="sec-h">
            <div className="sec-t">Заголовок-хук клипа</div>
            <div
              className="switch-row"
              style={{ cursor: 'pointer', fontSize: 10.5 }}
              onClick={() => s.patchHookConfig({ enabled: !s.hookConfig.enabled })}
              title="Показывать плашку-хук в первые секунды ролика"
            >
              <span className={cn('sw', s.hookConfig.enabled && 'on')} />В кадре
            </div>
          </div>
          <input
            type="text"
            value={m.hook ?? ''}
            placeholder="Например: Вот почему 90% сливают бюджет…"
            onChange={e => s.updateMomentHook(m.id, e.target.value)}
            style={{
              width: '100%',
              padding: '6px 9px',
              borderRadius: 7,
              border: '1px solid #2A303B',
              background: '#101319',
              color: 'var(--v2-text)',
              fontSize: 11.5,
            }}
          />
        </div>

        <div className="sec">
          <div className="sec-h">
            <div className="sec-t">Пост для публикации</div>
            <span className="sec-note">{Math.round((m.description ?? m.hook ?? '').length)} симв.</span>
          </div>
          <textarea
            value={m.description ?? ''}
            placeholder="Описание: хук + короткая мысль из клипа"
            onChange={e => s.updateMomentPost(m.id, e.target.value, m.hashtags ?? [])}
            rows={3}
            style={{
              width: '100%',
              padding: '6px 9px',
              borderRadius: 7,
              border: '1px solid #2A303B',
              background: '#101319',
              color: 'var(--v2-text)',
              fontSize: 11.5,
              resize: 'vertical',
              fontFamily: 'inherit',
            }}
          />
          <div className="range-top" style={{ marginTop: 8 }}>
            <span>
              <Hash size={11} style={{ display: 'inline', verticalAlign: '-1px' }} /> Хэштеги
            </span>
            <b>{(m.hashtags ?? []).length}</b>
          </div>
          <input
            type="text"
            value={(m.hashtags ?? []).join(' ')}
            placeholder="#shorts #reels #tiktok"
            onChange={e => {
              const tags = e.target.value
                .split(/[\s,]+/)
                .map(tag => tag.trim())
                .filter(Boolean)
                .map(tag => (tag.startsWith('#') ? tag : `#${tag}`));
              s.updateMomentPost(m.id, m.description ?? m.hook ?? '', tags);
            }}
            style={{
              width: '100%',
              padding: '6px 9px',
              borderRadius: 7,
              border: '1px solid #2A303B',
              background: '#101319',
              color: 'var(--v2-text)',
              fontSize: 11.5,
            }}
          />
          <div className="row" style={{ display: 'flex', gap: 6, marginTop: 6 }}>
            <button className="btn-accent btn-wide" onClick={() => void copyPost(m)}>
              <Copy size={13} />
              Скопировать пост
            </button>
            <button
              className="btn btn-wide"
              onClick={() => void navigator.clipboard.writeText((m.hashtags ?? []).join(' '))}
              disabled={!m.hashtags?.length}
            >
              Хэштеги
            </button>
          </div>
        </div>

        <div className="insp-foot">
          <div className="row" style={{ display: 'flex', gap: 6, marginBottom: 6 }}>
            <button className="btn btn-wide" onClick={() => onEditor(m.id)}>
              <Scissors size={13} />
              Редактор
            </button>
            <button className="btn btn-wide" onClick={() => onCompose(m.id)}>
              <Layers size={13} />
              Композиция
            </button>
          </div>
          <div className="row" style={{ display: 'flex', gap: 6 }}>
            <button className="btn-accent btn-wide" onClick={() => s.toggle(m.id)}>
              {s.selected.has(m.id) ? 'Убрать из пачки' : 'В пачку'}
            </button>
            <button className="btn btn-wide" onClick={onExport}>
              Экспорт
            </button>
          </div>
          <div className="row" style={{ display: 'flex', gap: 6, marginTop: 6 }}>
            <button
              className="btn btn-wide"
              onClick={() => {
                void s.startExport({ ids: [m.id] });
                onExport();
              }}
            >
              <Download size={13} />
              Скачать только этот клип
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function MomentCard({
  m,
  i,
  path,
  active,
  chosen,
  basis,
  onFocus,
  onDoubleClick,
  onToggle,
}: {
  m: Moment;
  i: number;
  path: string | null;
  active: boolean;
  chosen: boolean;
  basis: string;
  onFocus: () => void;
  onDoubleClick: () => void;
  onToggle: () => void;
}) {
  /* Кадр грузим только когда карточка реально видна: 20 ffmpeg-вызовов подряд
     на старте экрана давали лишний всплеск CPU. */
  const cardRef = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const element = cardRef.current;
    if (!element) return;
    const observer = new IntersectionObserver(
      entries => {
        if (entries.some(entry => entry.isIntersecting)) setVisible(true);
      },
      { rootMargin: '240px' }
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const frame = useMomentFrame(visible ? path : null, m.start + Math.min(1.5, m.duration / 3));
  return (
    <div
      ref={cardRef}
      className={cn('mcard', active && 'on')}
      onClick={onFocus}
      onDoubleClick={onDoubleClick}
    >
      <div
        className="mthumb"
        style={
          frame
            ? {
                backgroundImage: `url(${frame})`,
                backgroundSize: 'cover',
                backgroundPosition: '50% 35%',
              }
            : { background: `linear-gradient(150deg, hsl(${(i * 37) % 360} 18% 26%), #12151B)` }
        }
      >
        <span className={cn('sc', scoreOf10(m.score) >= 8 && 'hot')}>
          {basis === 'manual' ? 'РУЧН' : fmtScore(m.score)}
        </span>
        <span className="du">{fmtClock(m.duration)}</span>
      </div>
      <div className="mtxt">
        <div className="mtitle">
          {m.hook
            ? m.hook
            : `${basis === 'manual' ? 'Ручной' : 'Момент'} ${String(i + 1).padStart(2, '0')} · ${fmtClock(m.start)}`}
        </div>
        <div className="mmeta">
          {basis === 'manual' ? (
            <span className="mtag g">свободный</span>
          ) : basis === 'speech' ? (
            <span className="mtag g">речь + хук</span>
          ) : basis === 'audio' ? (
            <span className="mtag">звук</span>
          ) : (
            <span className="mtag">движение</span>
          )}
          <span className="mtag">
            {fmtClock(m.start)}–{fmtClock(m.end)}
          </span>
          <span className="mtag">{Math.round(m.speechRatio * 100)}%</span>
        </div>
        {m.reason ? (
          <div className="mreason" title={m.reason}>
            {m.reason}
          </div>
        ) : null}
        {m.description ? (
          <div className="mdesc" title={`${m.description}\n\n${(m.hashtags ?? []).join(' ')}`}>
            {m.description}
          </div>
        ) : null}
        <div className="mmeta" style={{ color: chosen ? '#7BE3AE' : 'var(--v2-text3)' }}>
          {chosen ? 'в пачке' : 'не в пачке'}
        </div>
      </div>
      <span
        className="mcopy"
        role="button"
        title="Скопировать описание и хэштеги"
        onClick={e => {
          e.stopPropagation();
          void copyPost(m);
        }}
      >
        <Copy size={12} />
      </span>
      <span
        className={cn('madd', chosen && 'in')}
        onClick={e => {
          e.stopPropagation();
          onToggle();
        }}
      >
        {chosen ? <Check size={13} /> : <Plus size={13} />}
      </span>
    </div>
  );
}

/** Шаг шкалы времени: ровные секунды/минуты вместо дробных значений. */
function tickStep(total: number, zoom: number): number {
  const steps = [1, 2, 5, 10, 15, 30, 60, 90, 120, 180, 300, 600, 900, 1800, 3600];
  const wanted = total / Math.max(4, Math.min(60, Math.round(7 * zoom)));
  return steps.find(step => step >= wanted) ?? 3600;
}

/** Жадная раскладка по дорожкам: перекрывающиеся моменты уходят на отдельный ряд. */
function layoutLanes(moments: Moment[]): { laneOf: Map<number, number>; lanes: number } {
  const ends: number[] = [];
  const laneOf = new Map<number, number>();
  for (const moment of [...moments].sort((a, b) => a.start - b.start)) {
    let lane = ends.findIndex(end => end <= moment.start + 0.001);
    if (lane === -1) {
      lane = ends.length;
      ends.push(moment.end);
    } else {
      ends[lane] = moment.end;
    }
    laneOf.set(moment.id, lane);
  }
  return { laneOf, lanes: Math.max(1, ends.length) };
}

/**
 * Карта исходника с зумом: все моменты на общей шкале времени.
 *
 * Перекрывающиеся моменты раскладываются по дорожкам (иначе они рисуются друг
 * поверх друга), а зум даёт разглядеть границы рядом стоящих клипов.
 * ⌘/Ctrl + колесо или +/− — зум, обычное колесо — прокрутка, перетаскивание — сдвиг.
 */
function SourceMap({
  moments,
  total,
  focusId,
  waveform,
  onFocus,
  onCompose,
}: {
  moments: Moment[];
  total: number;
  focusId: number | null;
  waveform: number[];
  onFocus: (id: number) => void;
  onCompose: (id: number) => void;
}) {
  const [zoom, setZoom] = useState(1);
  const [dragging, setDragging] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ x: number; left: number } | null>(null);
  const pendingRef = useRef<{ frac: number; anchor: number } | null>(null);

  const { laneOf, lanes } = useMemo(() => layoutLanes(moments), [moments]);
  const laneHeight = 22;
  const mapHeight = Math.max(74, 16 + lanes * laneHeight);
  const bars = useMemo(
    () => resampleWaveform(waveform, Math.round(Math.min(2600, 180 * zoom))),
    [waveform, zoom]
  );
  const step = tickStep(total, zoom);
  const ticks = useMemo(() => {
    if (!total) return [0];
    const out: number[] = [];
    for (let t = 0; t <= total + 0.01; t += step) out.push(Math.min(t, total));
    return out;
  }, [total, step]);

  const zoomTo = (next: number, anchor?: number) => {
    const el = scrollRef.current;
    const clamped = Math.max(1, Math.min(40, next));
    if (!el) {
      setZoom(clamped);
      return;
    }
    const at = anchor ?? el.clientWidth / 2;
    pendingRef.current = { frac: (el.scrollLeft + at) / Math.max(1, el.scrollWidth), anchor: at };
    setZoom(clamped);
  };

  useLayoutEffect(() => {
    const el = scrollRef.current;
    const pending = pendingRef.current;
    if (!el || !pending) return;
    pendingRef.current = null;
    el.scrollLeft = Math.max(0, pending.frac * el.scrollWidth - pending.anchor);
  }, [zoom]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const rect = el.getBoundingClientRect();
      zoomTo(zoom * (event.deltaY < 0 ? 1.2 : 1 / 1.2), event.clientX - rect.left);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoom]);

  /* Пинч на тачпаде: WKWebView присылает gesture*, колесо с ⌘ — запасной путь. */
  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    let startZoom = 1;
    const onGestureStart = (event: Event) => {
      event.preventDefault();
      startZoom = zoom;
    };
    const onGestureChange = (event: Event) => {
      const detail = event as unknown as { scale?: number; clientX?: number };
      if (!detail.scale || !Number.isFinite(detail.scale)) return;
      event.preventDefault();
      const rect = element.getBoundingClientRect();
      zoomTo(startZoom * detail.scale, (detail.clientX ?? rect.left + rect.width / 2) - rect.left);
    };
    const onGestureEnd = (event: Event) => event.preventDefault();
    element.addEventListener('gesturestart', onGestureStart as EventListener);
    element.addEventListener('gesturechange', onGestureChange as EventListener);
    element.addEventListener('gestureend', onGestureEnd as EventListener);
    return () => {
      element.removeEventListener('gesturestart', onGestureStart as EventListener);
      element.removeEventListener('gesturechange', onGestureChange as EventListener);
      element.removeEventListener('gestureend', onGestureEnd as EventListener);
    };
  }, [zoom]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.closest('input, textarea, select') || target.isContentEditable)) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === '+' || event.key === '=') {
        event.preventDefault();
        zoomTo(zoom * 1.5);
      } else if (event.key === '-' || event.key === '_') {
        event.preventDefault();
        zoomTo(zoom / 1.5);
      } else if (event.key === '0') {
        event.preventDefault();
        zoomTo(1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [zoom]);

  const focusOne = (id: number) => {
    onFocus(id);
    const el = scrollRef.current;
    const moment = moments.find(m => m.id === id);
    if (!el || !moment || !total) return;
    const center = ((moment.start + moment.duration / 2) / total) * el.scrollWidth;
    if (center < el.scrollLeft || center > el.scrollLeft + el.clientWidth) {
      el.scrollTo({ left: Math.max(0, center - el.clientWidth / 2), behavior: 'smooth' });
    }
  };

  return (
    <div className="smap">
      <div className="smap-h">
        <span>
          <b>Карта исходника</b> · {fmtClock(total)} · {moments.length}{' '}
          {plural(moments.length, 'момент', 'момента', 'моментов')}
          {waveform.length > 0 ? ' · реальная волна звука' : ''}
        </span>
        <div className="smap-tools">
          <span className="smap-hint">пинч или ⌘ + колесо — зум · перетаскивание — сдвиг</span>
          <button
            className="iconbtn sm"
            title="Отдалить"
            onClick={() => zoomTo(zoom / 1.5)}
            disabled={zoom <= 1}
          >
            <ZoomOut size={13} />
          </button>
          <button className="smap-zoom" title="Сбросить масштаб" onClick={() => zoomTo(1)}>
            {zoom < 1.05 ? 'вся длина' : `${Math.round(zoom * 100)}%`}
          </button>
          <button
            className="iconbtn sm"
            title="Приблизить"
            onClick={() => zoomTo(zoom * 1.5)}
            disabled={zoom >= 40}
          >
            <ZoomIn size={13} />
          </button>
        </div>
      </div>

      <div
        ref={scrollRef}
        className={cn('map-scroll', dragging && 'drag')}
        onPointerDown={event => {
          if ((event.target as HTMLElement).closest('button')) return;
          const el = scrollRef.current;
          if (!el) return;
          dragRef.current = { x: event.clientX, left: el.scrollLeft };
          setDragging(true);
          el.setPointerCapture(event.pointerId);
        }}
        onPointerMove={event => {
          const drag = dragRef.current;
          const el = scrollRef.current;
          if (!drag || !el) return;
          el.scrollLeft = Math.max(0, drag.left - (event.clientX - drag.x));
        }}
        onPointerUp={() => {
          dragRef.current = null;
          setDragging(false);
        }}
        onPointerCancel={() => {
          dragRef.current = null;
          setDragging(false);
        }}
      >
        <div className="map-inner" style={{ width: `${zoom * 100}%` }}>
          <div className="map" style={{ height: mapHeight }}>
            <div className="wave" style={{ padding: '10px 0', gap: zoom > 8 ? 0 : 1 }}>
              {bars.map((h, i) => (
                <i key={i} style={{ height: `${h}%` }} />
              ))}
            </div>
            {moments.map(m => {
              const left = total ? (m.start / total) * 100 : 0;
              const width = total ? Math.max(0.35, (m.duration / total) * 100) : 1;
              const lane = laneOf.get(m.id) ?? 0;
              const active = focusId === m.id;
              return (
                <button
                  key={m.id}
                  className={cn('mrange', active && 'on', m.basis === 'manual' && 'manual')}
                  style={{ left: `${left}%`, width: `${width}%`, top: 8 + lane * laneHeight }}
                  onClick={() => focusOne(m.id)}
                  onDoubleClick={() => {
                    onFocus(m.id);
                    onCompose(m.id);
                  }}
                  title={`${fmtClock(m.start)} – ${fmtClock(m.end)} · ${fmtScore(m.score)}/10`}
                >
                  {zoom >= 2 || width >= 4 || active
                    ? m.basis === 'manual'
                      ? '★'
                      : fmtScore(m.score)
                    : ''}
                </button>
              );
            })}
            {focusId !== null && total
              ? (() => {
                  const focus = moments.find(m => m.id === focusId);
                  if (!focus) return null;
                  return <div className="mline" style={{ left: `${(focus.start / total) * 100}%` }} />;
                })()
              : null}
          </div>
          <div className="map-ruler">
            {ticks.map(t => (
              <span
                key={t}
                style={{ position: 'absolute', left: `${total ? (t / total) * 100 : 0}%` }}
              >
                {fmtClock(t)}
              </span>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
