import {Delivery} from './Delivery';
import { AiPost } from './AiPost';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Film,
  FolderOpen,
  Pause,
  Play,
  Shield,
  Sparkles,
  TriangleAlert,
  Upload as UploadIcon,
} from 'lucide-react';

import { clipKeys, correctedX } from '@/lib/cropKeys';
import { CompositionPlayer, type CompositionPlayerHandle } from '@/components/CompositionPlayer';
import { useAssetUrl } from '@/hooks/useAssetUrl';
import { calcSecondOffset, resolveClipHook } from '@/lib/export';
import { findActiveCue, subtitlePreviewStyle } from '@/lib/subtitles';
import { copyText } from '@/lib/clipboard';
import {
  composePost,
  PLATFORM_TAGS,
  mergeTag,
  platformById,
  POST_PLATFORMS,
  topicTags,
  type PostPlatformId,
} from '@/lib/post';
import { invoke, isTauri } from '@/lib/tauri';
import { useSession } from '@/state';
import { fmtBytes, fmtClock, plural } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { Format, Moment } from '@/types';
import { HookBadge, LiveCaption } from './V2App';
import { PostsDialog } from './PostsDialog';
import { useMomentFrame } from './useMomentFrame';

const IS_WIN =
  typeof navigator !== 'undefined' && /win/i.test(navigator.platform || navigator.userAgent);

/** Куда CatCut пишет по умолчанию — та же логика, что в export.rs. */
function defaultOutputRoot(): string {
  return IS_WIN ? '~/Videos/CatCut' : '~/Movies/CatCut';
}

const PLATFORMS: { id: string; label: string; note: string; format: Format }[] = [
  { id: 'tiktok', label: 'TikTok', note: '9:16 · 1080×1920', format: '9:16' },
  { id: 'reels', label: 'Reels', note: '9:16 · 1080×1920', format: '9:16' },
  { id: 'shorts', label: 'Shorts', note: '9:16 · 1080×1920', format: '9:16' },
  { id: 'vk', label: 'VK Клипы', note: '9:16 · 1080×1920', format: '9:16' },
  { id: 'ig45', label: 'Лента 4:5', note: '4:5 · 1080×1350', format: '4:5' },
];

export function ExportStage({
  active = true,
  onOpenSubs,
}: {
  active?: boolean;
  onOpenSubs?: () => void;
}) {
  const s = useSession();
  const [platform, setPlatform] = useState('tiktok');
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [watchRendered, setWatchRendered] = useState(true);
  const playerRef = useRef<CompositionPlayerHandle | null>(null);

  const selectedList = useMemo(
    () => s.moments.filter(m => s.selected.has(m.id)),
    [s.moments, s.selected]
  );
  const previewClip = selectedList.find(m => m.id === s.activeClipId) ?? selectedList[0] ?? null;
  const previewIndex = Math.max(
    0,
    selectedList.findIndex(m => m.id === previewClip?.id)
  );
  const exportedClip = useMemo(() => {
    const id = previewClip?.id;
    if (id === undefined) return null;
    const idx = s.exportState.ids.indexOf(id);
    return (idx >= 0 ? s.exportState.files[idx] : null) ?? null;
  }, [previewClip?.id, s.exportState.ids, s.exportState.files]);
  const showingRenderedMp4 = Boolean(watchRendered && exportedClip?.path);

  /* Как только появился готовый MP4 — автоматически включаем показ реального файла. */
  useEffect(() => {
    if (exportedClip?.path) setWatchRendered(true);
  }, [exportedClip?.path]);

  const previewSecondOffset = useMemo(() => {
    if (!s.secondRandomOffset || !s.second || !previewClip) return 0;
    return calcSecondOffset(previewIndex, previewClip.id, previewClip.start, s.second.duration);
  }, [s.secondRandomOffset, s.second, previewIndex, previewClip]);
  const previewHookText = useMemo(
    () => resolveClipHook(previewClip, previewIndex, s.cues),
    [previewClip, previewIndex, s.cues]
  );
  const clipElapsed = previewClip ? Math.max(0, time - previewClip.start) : 0;
  const clipOutElapsed = clipElapsed / Math.max(0.8, s.speed || 1);
  const count = selectedList.length;
  const running = s.exportState.status === 'running';
  const done = s.exportState.status === 'done';
  const pct = Math.round(s.exportState.percent);

  const previewW =
    s.format === '16:9' ? 320 : s.format === '1:1' ? 240 : s.format === '4:5' ? 216 : 198;
  const previewH =
    s.format === '16:9' ? 180 : s.format === '1:1' ? 240 : s.format === '4:5' ? 270 : 352;
  const bannerUrl = useAssetUrl(s.banner?.path ?? null);

  const { cue: previewCue, live: isLiveCue } = findActiveCue(
    s.cues,
    time,
    previewClip?.start,
    previewClip?.end,
    playing
  );
  const subCss = subtitlePreviewStyle(s.subs, previewH, previewW);

  return (
    <>
      <div className="stagebar">
        <div className="pill">
          <Download size={13} />
          <b>Экспорт</b> · {count} {plural(count, 'клип', 'клипа', 'клипов')}
        </div>
        <div className="sb-right">
          <span className="sec-note">локально · H.264 + AAC · −14 LUFS · 1:1 с предпросмотром</span>
        </div>
      </div>

      <div
        style={{
          flex: 1,
          padding: '14px 16px',
          display: 'grid',
          gap: 14,
          alignContent: 'start',
          overflowY: 'auto',
        }}
      >
        <div className="chips" style={{ gap: 8 }}>
          {PLATFORMS.map(p => (
            <button
              key={p.id}
              className={cn('chip', platform === p.id && 'on')}
              style={{
                height: 40,
                flexDirection: 'column',
                alignItems: 'flex-start',
                justifyContent: 'center',
                gap: 2,
                padding: '0 12px',
              }}
              onClick={() => {
                setPlatform(p.id);
                s.setFormat(p.format);
              }}
            >
              <span style={{ fontWeight: 650, fontSize: 11.5 }}>{p.label}</span>
              <span style={{ fontSize: 9, opacity: 0.75 }}>{p.note}</span>
            </button>
          ))}
        </div>

        <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'flex-start' }}>
          {/* Живой контрольный предпросмотр 1:1 ИЛИ просмотр уже отрендеренного .mp4 */}
          {s.source && previewClip ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, alignItems: 'center' }}>
              {exportedClip?.path ? (
                <div className="chips" style={{ gap: 4 }}>
                  <button
                    className={cn('chip', showingRenderedMp4 && 'on')}
                    style={{ height: 22, fontSize: 10, padding: '0 8px' }}
                    onClick={() => setWatchRendered(true)}
                  >
                    <CheckCircle2 size={11} />
                    Готовый MP4
                  </button>
                  <button
                    className={cn('chip', !showingRenderedMp4 && 'on')}
                    style={{ height: 22, fontSize: 10, padding: '0 8px' }}
                    onClick={() => setWatchRendered(false)}
                  >
                    Макет
                  </button>
                </div>
              ) : null}
              <div
                className="frame"
                style={{
                  width: previewW,
                  height: previewH,
                  position: 'relative',
                  cursor: 'pointer',
                }}
                onClick={() => playerRef.current?.togglePlay()}
              >
                {showingRenderedMp4 && exportedClip ? (
                  <CompositionPlayer
                    ref={playerRef}
                    path={exportedClip.path}
                    codec="h264"
                    layout="clean"
                    format={s.format}
                    start={0}
                    active={active}
                    onTime={setTime}
                    onPlayingChange={setPlaying}
                  />
                ) : (
                  <CompositionPlayer
                    ref={playerRef}
                    path={s.source.path}
                    codec={s.source.info.videoCodec}
                    second={s.second?.path ?? null}
                    secondOffset={previewSecondOffset}
                    layout={s.composition}
                    format={s.format}
                    start={previewClip.start}
                    end={previewClip.end}
                    speed={s.speed}
                    musicPath={s.music.enabled ? s.music.path : null}
                    musicVolume={s.music.volume}
                    musicDucking={s.music.ducking}
                    duckNow={isLiveCue}
                    cropX={correctedX(clipKeys(previewClip), time, s.crop.panX, false)}
                    cropY={s.crop.panY}
                    cropZoom={s.crop.zoom}
                    active={active}
                    onTime={setTime}
                    onPlayingChange={setPlaying}
                  />
                )}
                {!playing ? (
                  <button
                    type="button"
                    className="play"
                    onClick={e => {
                      e.stopPropagation();
                      playerRef.current?.togglePlay();
                    }}
                    style={{
                      position: 'absolute',
                      left: '50%',
                      top: !showingRenderedMp4 && s.composition === 'dual' ? '25%' : '50%',
                      transform: 'translate(-50%, -50%)',
                      zIndex: 5,
                    }}
                  >
                    <Play size={13} />
                  </button>
                ) : null}
                {!showingRenderedMp4 && s.banner?.enabled ? (
                  <div
                    style={{
                      position: 'absolute',
                      left: `${s.banner.x}%`,
                      top: `${s.banner.y}%`,
                      transform: 'translate(-50%, -50%)',
                      width: `${s.banner.scale ?? 40}%`,
                      zIndex: 6,
                      pointerEvents: 'none',
                    }}
                  >
                    {bannerUrl ? (
                      <img src={bannerUrl} alt="" style={{ width: '100%', display: 'block' }} />
                    ) : null}
                  </div>
                ) : null}
                {!showingRenderedMp4 &&
                s.hookConfig.enabled &&
                previewHookText &&
                (!playing || clipOutElapsed <= s.hookConfig.duration) ? (
                  <div
                    style={{
                      position: 'absolute',
                      left: '50%',
                      top: `${s.hookConfig.y}%`,
                      transform: 'translate(-50%, -50%)',
                      maxWidth: '88%',
                      width: 'max-content',
                      zIndex: 8,
                      pointerEvents: 'none',
                    }}
                  >
                    <HookBadge text={previewHookText} frameW={previewW} frameH={previewH} />
                  </div>
                ) : null}
                {!showingRenderedMp4 && s.subs.enabled ? (
                  <div
                    style={{
                      position: 'absolute',
                      left: `${s.subs.x}%`,
                      top: `${s.subs.y}%`,
                      transform: 'translate(-50%, -50%)',
                      maxWidth: '86%',
                      width: 'max-content',
                      zIndex: 7,
                      pointerEvents: 'none',
                    }}
                  >
                    <LiveCaption
                      cue={previewCue}
                      hasAnyCues={s.cues.length > 0}
                      playing={playing}
                      time={time}
                      isLive={isLiveCue}
                      subs={s.subs}
                      frameW={previewW}
                      frameH={previewH}
                      style={subCss}
                    />
                  </div>
                ) : null}
              </div>
              <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <button className="btn sm" onClick={() => playerRef.current?.togglePlay()}>
                  {playing ? <Pause size={12} /> : <Play size={12} />}
                  {playing
                    ? 'Пауза'
                    : showingRenderedMp4
                      ? 'Смотреть готовый MP4'
                      : 'Проверить со звуком'}
                </button>
                {onOpenSubs ? (
                  <button className="link" onClick={onOpenSubs}>
                    Субтитры →
                  </button>
                ) : null}
              </div>
            </div>
          ) : null}

          <div style={{ flex: 1, minWidth: 260, display: 'grid', gap: 12 }}>
            {s.subs.enabled && s.cues.length === 0 && s.source ? (
              <div
                className="callout"
                style={{ marginTop: 0, alignItems: 'center', justifyContent: 'space-between' }}
              >
                <p>
                  Текст субтитров ещё не распознан. Нажмите кнопку справа, чтобы сразу увидеть
                  реальные фразы в предпросмотре до экспорта.
                </p>
                <button
                  className="btn sm"
                  disabled={s.transcript.status === 'running'}
                  onClick={() => void s.transcribe({ force: true })}
                >
                  <Sparkles size={12} />
                  {s.transcript.status === 'running'
                    ? `${Math.round(s.transcript.percent)}%…`
                    : 'Распознать сейчас'}
                </button>
              </div>
            ) : null}

            <div className="sec" style={{ padding: 0, borderBottom: 0 }}>
              <div className="sec-h">
                <div className="sec-t">Параметры пачки</div>
                <span className="sec-note">{s.format}</span>
              </div>
              <div className="avail">
                <span>Формат</span>
                <span className="st ok">{s.format}</span>
              </div>
              <div className="avail">
                <span>Композиция</span>
                <span className="st ok">
                  {s.composition === 'dual'
                    ? 'два видео 50/50'
                    : s.composition === 'blur'
                      ? 'весь кадр + размытие'
                      : s.composition === 'pip'
                        ? 'PiP'
                        : 'чистая'}
                </span>
              </div>
              <div className="avail">
                <span>Баннер</span>
                <span className={cn('st', s.banner?.enabled ? 'ok' : 'no')}>
                  {s.banner?.enabled ? 'включён' : 'выключен'}
                </span>
              </div>
              <div className="avail">
                <span>Субтитры</span>
                <span className="st ok">
                  {s.subs.enabled
                    ? `${s.subs.style || 'classic'} · ${s.subs.font || 'Montserrat'} · ${s.cues.length ? `${s.cues.length} реплик` : 'авто при рендере'}`
                    : 'выкл'}
                </span>
              </div>
              <div className="avail">
                <span>Заголовок-хук</span>
                <span className={cn('st', s.hookConfig.enabled ? 'ok' : 'no')}>
                  {s.hookConfig.enabled ? `вкл · ${s.hookConfig.duration.toFixed(1)}с` : 'выключен'}
                </span>
              </div>
              <div className="avail">
                <span>Музыка и темп</span>
                <span className="st ok">
                  {s.music.enabled ? `музыка ${Math.round(s.music.volume)}% · ` : 'без музыки · '}
                  {s.speed}×
                </span>
              </div>
              <div className="avail">
                <span>Кодирование</span>
                <span className="st ok">{s.settings.encoder || 'auto'}</span>
              </div>
            </div>

            <div className="sec" style={{ padding: 0, borderBottom: 0 }}>
              <div className="sec-h">
                <div className="sec-t">Упаковка под публикацию</div>
                <span className="sec-note">+ ПАСПОРТ_ПАЧКИ.txt</span>
              </div>
              <div
                className="avail"
                style={{ cursor: 'pointer' }}
                onClick={() => s.setNamedFiles(!s.namedFiles)}
              >
                <span>Понятные имена файлов по хуку (01_Заголовок.mp4)</span>
                <span className={cn('sw', s.namedFiles && 'on')} />
              </div>
              <div
                className="avail"
                style={{ cursor: 'pointer' }}
                onClick={() => s.setGenerateCovers(!s.generateCovers)}
              >
                <span>Сохранять вертикальные обложки (*_cover.jpg)</span>
                <span className={cn('sw', s.generateCovers && 'on')} />
              </div>
              <div
                className="avail"
                style={{ cursor: 'pointer' }}
                onClick={() => s.setTrimSilence(!s.trimSilence)}
              >
                <span>Автовырезка длинных пауз тишины (&gt; 0.6 с)</span>
                <span className={cn('sw', s.trimSilence && 'on')} />
              </div>
            </div>

            <div className="sec" style={{ padding: 0, borderBottom: 0 }}>
              <div className="sec-h">
                <div className="sec-t">Куда сохраняются файлы</div>
                <div style={{ display: 'flex', gap: 8 }}>
                  {s.outputDir ? (
                    <button className="link" onClick={s.clearOutputDir}>
                      Сбросить
                    </button>
                  ) : null}
                  <button className="link" onClick={() => void s.pickOutputDir()}>
                    Выбрать папку…
                  </button>
                </div>
              </div>
              <div
                className="folder-row"
                style={{ height: 34, cursor: 'pointer' }}
                onClick={() => void s.pickOutputDir()}
                title="Нажмите, чтобы выбрать свою папку для сохранения роликов"
              >
                <FolderOpen size={14} />
                <span
                  style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                >
                  {s.exportState.folder ??
                    s.outputDir ?? `${defaultOutputRoot()}/${s.settings.project || 'проект'}/`}
                </span>
              </div>
            </div>
          </div>
        </div>

        {s.exportState.status === 'error' ? (
          <div className="sec" style={{ padding: 0, borderBottom: 0 }}>
            <div className="sec-h">
              <div className="sec-t">Экспорт не удался</div>
            </div>
            <div className="src-note" style={{ color: '#FFB0A0' }}>
              <TriangleAlert size={14} />
              <span>{s.exportState.error || 'неизвестная ошибка'}</span>
            </div>
            <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
              <button className="btn" onClick={() => void s.startExport()}>
                Повторить
              </button>
              <button
                className="btn"
                onClick={() => {
                  s.patchSubs({ enabled: false });
                  void s.startExport();
                }}
              >
                Без субтитров
              </button>
            </div>
          </div>
        ) : null}

        {running || done ? (
          <div className="sec" style={{ padding: 0, borderBottom: 0 }}>
            <div className="sec-h">
              <div className="sec-t">{done ? 'Экспорт завершён' : 'Рендер пачки'}</div>
              <span className="sec-note">
                {done ? `${s.exportState.files.length} файлов` : `${pct}%`}
              </span>
            </div>
            <div className="progress">
              <i style={{ width: `${done ? 100 : pct}%` }} />
            </div>
            <div className="sec-sub" style={{ marginTop: 6 }}>
              {s.exportState.message}
            </div>
            {running ? (
              <button
                className="btn sm"
                style={{ marginTop: 8 }}
                onClick={() => void s.cancelJob()}
              >
                Остановить экспорт
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    </>
  );
}

export function ExportInspector() {
  const s = useSession();
  const list = s.moments.filter(m => s.selected.has(m.id));
  const count = list.length;
  const running = s.exportState.status === 'running';
  const done = s.exportState.status === 'done';
  const [copiedId, setCopiedId] = useState<number | null>(null);

  const fileFor = (id: number) => {
    const idx = s.exportState.ids.indexOf(id);
    return idx >= 0 ? s.exportState.files[idx] : undefined;
  };

  const textFor = (m: (typeof list)[number], idx: number): string => {
    const stored = [
      m.description ?? '',
      (m.hashtags ?? [])
        .filter(tag => !PLATFORM_TAGS.has(tag.toLowerCase()))
        .join(' '),
    ]
      .map(part => part.trim())
      .filter(Boolean);
    if (stored.length) return stored.join('\n\n');
    return (() => {
        const hook = resolveClipHook(m, idx, s.cues);
        const lines = s.cues
          .filter(c => c.end > m.start + 0.1 && c.start < m.end)
          .slice(0, 3)
          .map(c => c.text)
          .join(' ');
        return `${hook}${lines ? `\n\n«${lines}»` : ''}\n\n#shorts #reels #tiktok #рек`;
      })();
  };

  const copyPostText = (m: (typeof list)[number], idx: number, exportedDesc?: string) => {
    const text = exportedDesc || textFor(m, idx);
    void navigator.clipboard.writeText(text).then(() => {
      setCopiedId(m.id);
      window.setTimeout(() => setCopiedId(curr => (curr === m.id ? null : curr)), 1800);
    });
  };

  const activeIndex = Math.max(
    0,
    list.findIndex(m => m.id === s.activeClipId)
  );
  const postM = list[activeIndex] ?? list[0];
  const [showPosts, setShowPosts] = useState(
    () => new URLSearchParams(window.location.search).get('posts') === '1'
  );

  return (
    <div className="panels">
      <div className="panel" style={{ display: 'flex', overflowY: 'auto' }}>
        {postM ? (
          <PostPanel
            moment={postM}
            index={activeIndex}
            count={list.length}
            list={list}
            textFor={textFor}
            onPrev={() => {
              const prev = list[activeIndex - 1];
              if (prev) s.setActiveClipId(prev.id);
            }}
            onNext={() => {
              const next = list[activeIndex + 1];
              if (next) s.setActiveClipId(next.id);
            }}
            onOpenAll={() => setShowPosts(true)}
          />
        ) : null}
        {done && <Delivery files={list.flatMap(moment=>{
          const file=fileFor(moment.id);
          return file?[{path:file.path,moment}]:[];
        })}/>}
        {postM ? <PublishPanel moment={postM} file={fileFor(postM.id)} /> : null}
        <div className="sec" style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
          <div className="sec-h">
            <div className="sec-t">Очередь клипов</div>
            <span className="sec-note">{list.length || '—'} в пачке</span>
          </div>
          {list.map((m, i) => {
            const exported = fileFor(m.id);
            const position = s.exportState.ids.indexOf(m.id);
            const isCurrent = running && position >= 0 && position === s.exportState.clipIndex;
            const isDone = Boolean(exported) || (running && position >= 0 && position < s.exportState.clipIndex);
            return (
              <div
                key={m.id}
                className="exp-row"
                style={{
                  padding: '6px 6px',
                  cursor: 'pointer',
                  borderRadius: 7,
                  background: s.activeClipId === m.id ? 'rgba(34,211,238,.10)' : 'transparent',
                }}
                onClick={() => s.setActiveClipId(m.id)}
                title={
                  exported
                    ? 'Нажмите, чтобы воспроизвести готовый MP4 слева'
                    : 'Нажмите, чтобы проверить клип в предпросмотре слева'
                }
              >
                <span className="exp-n">{String(i + 1).padStart(2, '0')}</span>
                <ClipThumb moment={m} exported={Boolean(exported)} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="exp-name">{m.hook || resolveClipHook(m, i, s.cues)}</div>
                  <div className="exp-meta">
                    {fmtClock(m.duration)} ·{' '}
                    {exported
                      ? fmtBytes(exported.sizeBytes)
                      : s.composition === 'dual'
                        ? '50/50'
                        : s.composition === 'blur'
                          ? 'blur'
                          : 'одно'}
                    {exported?.coverPath ? ' · обложка' : ''}
                  </div>
                </div>
                <button
                  className="iconbtn"
                  style={{ width: 24, height: 24 }}
                  title="Скачать только этот клип"
                  disabled={running}
                  onClick={e => {
                    e.stopPropagation();
                    s.setActiveClipId(m.id);
                    void s.startExport({ ids: [m.id] });
                  }}
                >
                  <Download size={12} />
                </button>
                <button
                  className="iconbtn"
                  style={{ width: 24, height: 24 }}
                  title="Скопировать готовое описание и хэштеги для публикации"
                  onClick={e => {
                    e.stopPropagation();
                    copyPostText(m, i, exported?.description);
                  }}
                >
                  {copiedId === m.id ? (
                    <CheckCircle2 size={12} style={{ color: '#7BE3AE' }} />
                  ) : (
                    <Copy size={12} />
                  )}
                </button>
                <span className={cn('exp-st', isDone ? 'ok' : isCurrent ? 'run' : 'q')}>
                  {isDone
                    ? 'готов'
                    : isCurrent
                      ? `${Math.round(s.exportState.clipPercent)}%`
                      : 'в очереди'}
                </span>
              </div>
            );
          })}
          {!list.length && (
            <div className="sec-sub">
              В пачке нет клипов — выберите моменты или добавьте в редакторе.
            </div>
          )}
        </div>

        <div className="insp-foot">
          <div className="foot-note">
            <Shield size={13} />
            Без водяного знака, без облака и без лимитов.
          </div>
          {done ? (
            <div style={{ display: 'grid', gap: 6 }}>
              <button className="btn-accent btn-wide" onClick={() => void s.openExportFolder()}>
                <FolderOpen size={14} />
                Открыть папку с клипами
              </button>
              <button className="btn btn-wide" onClick={() => void s.startExport()}>
                Пересобрать пачку
              </button>
            </div>
          ) : (
            <button
              className="btn-accent btn-wide"
              disabled={running || !count}
              onClick={() => void s.startExport()}
            >
              <Download size={14} />
              {running
                ? `Рендер ${Math.round(s.exportState.percent)}%`
                : `Экспортировать ${count} ${plural(count, 'клип', 'клипа', 'клипов')}`}
            </button>
          )}
        </div>
      </div>
      {showPosts ? (
        <PostsDialog clips={list} onClose={() => setShowPosts(false)} />
      ) : null}
    </div>
  );
}

function ClipThumb({ moment, exported }: { moment: Moment; exported: boolean }) {
  const s = useSession();
  /* Кадр просим только когда миниатюра реально видна: очередь из 20 клипов
     больше не запускает 20 ffmpeg-вызовов при открытии экспорта. */
  const ref = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    if (typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      entries => {
        if (entries.some(entry => entry.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: '120px' }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const frame = useMomentFrame(
    visible ? (s.source?.path ?? null) : null,
    moment.start + Math.min(1.5, moment.duration / 3)
  );
  return (
    <div className="exp-thumb" ref={ref}>
      {frame ? (
        <img src={frame} alt="" loading="lazy" />
      ) : (
        <span className="exp-thumb-empty">
          <Film size={12} />
        </span>
      )}
      {exported ? (
        <span className="exp-thumb-done">
          <Play size={8} />
        </span>
      ) : null}
    </div>
  );
}

function PostPanel({
  moment,
  index,
  count,
  list,
  textFor,
  onPrev,
  onNext,
  onOpenAll,
}: {
  moment: Moment;
  index: number;
  count: number;
  list: Moment[];
  textFor: (m: Moment, idx: number) => string;
  onPrev: () => void;
  onNext: () => void;
  onOpenAll: () => void;
}) {
  const s = useSession();
  const [platform, setPlatform] = useState<PostPlatformId>('tiktok');
  const [tagDraft, setTagDraft] = useState('');
  const [copied, setCopied] = useState(false);
  const conf = platformById(platform);
  const tags = topicTags(moment);
  const caption = (moment.description ?? '').trim();
  const full = composePost(moment, conf.tag, textFor(moment, index));
  const over = caption.length > conf.limit;
  const firstLine = caption.split('\n').find(line => line.trim()) ?? '';
  const frame = useMomentFrame(
    s.source?.path ?? null,
    moment.start + Math.min(1.5, moment.duration / 3)
  );

  const copy = () => {
    void copyText(full).then(ok => {
      if (!ok) return;
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    });
  };

  const addTag = () => {
    const next = mergeTag(tags, tagDraft).slice(0, 8);
    if (next.length === tags.length) {
      setTagDraft('');
      return;
    }
    s.updateMomentPost(moment.id, moment.description ?? '', next);
    setTagDraft('');
  };

  return (
    <div className="sec post-panel">
      <div className="post-head">
        <div className="post-head-thumb">
          {frame ? <img src={frame} alt="" /> : <Film size={15} style={{ opacity: 0.5 }} />}
        </div>
        <div className="post-head-info">
          <div className="post-head-title">
            Клип {index + 1} из {count}
            <span className="post-head-dot" />
            {fmtClock(moment.duration)}
          </div>
          <div className="post-head-hook">
            {moment.hook || firstLine || 'Описание появится после анализа речи'}
          </div>
        </div>
        <div className="post-head-nav">
          <button
            className="iconbtn"
            title="Предыдущий клип"
            onClick={onPrev}
            disabled={index <= 0}
          >
            <ChevronLeft size={13} />
          </button>
          <button
            className="iconbtn"
            title="Следующий клип"
            onClick={onNext}
            disabled={index >= count - 1}
          >
            <ChevronRight size={13} />
          </button>
        </div>
      </div>

      <div className="sec-h" style={{ marginTop: 2 }}>
        <div className="sec-t">Пост к ролику</div>
        <span className="sec-note">
          {caption.length} / {conf.limit} симв. · {tags.length + 1} тег
        </span>
      </div>

      <AiPost key={JSON.stringify([s.source?.path,moment.id,moment.start,moment.end])} moment={moment}/>
      <div className="post-platforms">
        {POST_PLATFORMS.map(item => (
          <button
            key={item.id}
            className={cn('chip', platform === item.id && 'on')}
            onClick={() => setPlatform(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>

      <div className="sec-sub" style={{ margin: '2px 0 7px' }}>
        У этого клипа собственные описание и теги. Первая строка — хук, дальше мысль из нарезки и
        3–5 тегов: тема + платформа. Хотите править всю пачку — «Все посты».
      </div>

      <textarea
        value={moment.description ?? ''}
        placeholder={'Хук в первой строке\n\nКоротко, о чём клип и почему досмотреть'}
        onChange={e => s.updateMomentPost(moment.id, e.target.value, moment.hashtags ?? [])}
        rows={5}
        className={cn('post-caption', over && 'over')}
      />
      {over ? (
        <div className="note-warn" style={{ marginTop: 6 }}>
          <TriangleAlert size={12} />
          <span>
            {caption.length - conf.limit} символов лишних для {conf.label} — площадка обрежет.
          </span>
        </div>
      ) : null}

      <div className="post-tags">
        {[...tags, conf.tag].map(tag => {
          const platformTag = tag === conf.tag;
          return (
            <span
              key={tag}
              className={cn('post-tag', platformTag && 'auto')}
              title={platformTag ? 'Добавится автоматически' : 'Убрать'}
            >
              {tag}
              {!platformTag ? (
                <button
                  className="post-tag-x"
                  onClick={() =>
                    s.updateMomentPost(
                      moment.id,
                      moment.description ?? '',
                      tags.filter(item => item !== tag)
                    )
                  }
                  title="Убрать тег"
                >
                  ×
                </button>
              ) : null}
            </span>
          );
        })}
      </div>

      <div className="post-tag-row">
        <input
          type="text"
          value={tagDraft}
          placeholder="#тема"
          onChange={e => setTagDraft(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter') {
              e.preventDefault();
              addTag();
            }
          }}
        />
        <button className="btn sm" onClick={addTag} disabled={!tagDraft.trim()}>
          + Тег
        </button>
      </div>

      <div className="post-preview">
        <div className="post-preview-label">Предпросмотр · {conf.label}</div>
        <div className="post-preview-hook">{firstLine || 'Первая строка появится здесь'}</div>
        <div className="post-preview-rest">
          {caption.split('\n').slice(1).join(' ').trim().slice(0, 90) || '…ещё'}
        </div>
        <div className="post-preview-tags">{[...tags, conf.tag].join(' ')}</div>
      </div>

      <div className="row" style={{ display: 'flex', gap: 6, marginTop: 8 }}>
        <button className="btn-accent btn-wide" onClick={copy}>
          <Copy size={13} />
          {copied ? 'Скопировано' : 'Скопировать пост'}
        </button>
        <button
          className="btn btn-wide"
          disabled={!list.length}
          title="Все клипы пачки: у каждого свой пост — откроется список"
          onClick={onOpenAll}
        >
          Все посты · {list.length}
        </button>
      </div>
    </div>
  );
}

type PublishStatus = { configured: boolean; connected: boolean };
type DeviceLogin = { userCode: string; verificationUrl: string; expiresIn: number; interval: number };

export function PublishPanel({
  moment,
  file,
}: {
  moment?: Moment;
  file?: { path: string; description?: string };
}) {
  const [status, setStatus] = useState<PublishStatus | null>(null);
  const [subscriptions, setSubscriptions] = useState(false);
  const [setup, setSetup] = useState(false);
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [login, setLogin] = useState<DeviceLogin | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploaded, setUploaded] = useState<string | null>(null);
  const [privacy, setPrivacy] = useState<'unlisted' | 'public' | 'private'>('unlisted');

  const refreshStatus = () => {
    if (!isTauri()) return;
    void invoke<PublishStatus>('publish_status')
      .then(setStatus)
      .catch(() => setStatus(null));
  };
  useEffect(refreshStatus, []);

  /* Опрос Google, пока пользователь подтверждает код в браузере. */
  useEffect(() => {
    if (!login) return;
    const timer = window.setInterval(() => {
      void invoke<{ status: string; message: string }>('publish_login_poll')
        .then(res => {
          if (!res) return;
          if (res.status === 'connected') {
            setLogin(null);
            setSetup(false);
            setError(null);
            refreshStatus();
          }
        })
        .catch(e => {
          setLogin(null);
          setError(String(e));
        });
    }, Math.max(5, login.interval) * 1000);
    return () => window.clearInterval(timer);
  }, [login]);

  const startLogin = () => {
    setBusy(true);
    setError(null);
    void invoke<DeviceLogin>('publish_login_start', {
      clientId,
      clientSecret,
      subscriptions,
    })
      .then(res => {
        setLogin(res);
        setBusy(false);
      })
      .catch(e => {
        setBusy(false);
        setError(String(e));
      });
  };

  const disconnect = () => {
    void invoke('publish_disconnect').then(refreshStatus).catch(() => undefined);
  };

  const publish = () => {
    if (!file || !moment) return;
    setUploading(true);
    setError(null);
    setUploaded(null);
    void invoke<{ url: string }>('publish_upload', {
      path: file.path,
      title: moment.hook ?? moment.description ?? '',
      description: [moment.description ?? '', (moment.hashtags ?? []).join(' ')]
        .map(part => part.trim())
        .filter(Boolean)
        .join('\n\n'),
      tags: moment.hashtags ?? [],
      privacy,
    })
      .then(res => {
        setUploading(false);
        if (res) setUploaded(res.url);
      })
      .catch(e => {
        setUploading(false);
        setError(String(e));
      });
  };

  return (
    <div className="sec">
      <div className="sec-h">
        <div className="sec-t">Публикация</div>
        <span className="sec-note">
          {status?.connected ? 'YouTube подключён' : status?.configured ? 'нужен вход' : 'не настроено'}
        </span>
      </div>

      {status?.connected ? (
        <>
          {moment && <>
          <div className="sec-sub" style={{ marginBottom: 7 }}>
            Здесь можно отправить один клип. Для нескольких роликов и других площадок откройте очередь публикаций.
          </div>
          <div className="row" style={{ display: 'flex', gap: 6 }}>
            <select
              value={privacy}
              onChange={e => setPrivacy(e.target.value as typeof privacy)}
              style={{
                padding: '8px 9px',
                borderRadius: 7,
                border: '1px solid #2A303B',
                background: '#101319',
                color: 'var(--v2-text)',
                fontSize: 11.5,
              }}
            >
              <option value="unlisted">По ссылке</option>
              <option value="public">Публично</option>
              <option value="private">Приватно</option>
            </select>
            <button
              className="btn-accent btn-wide"
              style={{ flex: 1 }}
              disabled={!file || uploading}
              title={file ? 'Загрузить готовый MP4 на YouTube' : 'Сначала экспортируйте этот клип'}
              onClick={publish}
            >
              <UploadIcon size={13} />
              {uploading ? 'Загружаю…' : file ? 'Опубликовать на YouTube' : 'Сначала экспорт'}
            </button>
          </div>
          {uploaded ? (
            <div className="report-ok" style={{ marginTop: 8 }}>
              <CheckCircle2 size={12} style={{ color: '#7BE3AE' }} />
              <span title={uploaded}>{uploaded}</span>
              <button
                className="btn sm"
                style={{ flex: 'none' }}
                onClick={() => void invoke('open_url', { url: uploaded }).catch(() => undefined)}
              >
                Открыть
              </button>
            </div>
          ) : null}
          </>}
          <button className="btn sm" style={{ marginTop: 8 }} onClick={disconnect}>
            Отключить YouTube
          </button>
        </>
      ) : (
        <>
          <div className="sec-sub" style={{ marginBottom: 7 }}>
            Нужен свой OAuth-клиент Google: Console → APIs & Services → Credentials → Create
            credentials → OAuth client ID → тип <b>TVs and Limited Input devices</b>. Включите
            YouTube Data API v3. Вставьте client ID и секрет — они останутся на этом Mac.
          </div>
          {setup ? (
            <>
              <label className="sec-sub"><input type="checkbox" checked={subscriptions}
                onChange={e=>setSubscriptions(e.target.checked)}/> Чтение подписок для поиска видео</label>
              <input
                type="text"
                value={clientId}
                placeholder="…apps.googleusercontent.com"
                onChange={e => setClientId(e.target.value)}
                style={inputStyle}
              />
              <input
                type="password"
                value={clientSecret}
                placeholder="client secret"
                onChange={e => setClientSecret(e.target.value)}
                style={{ ...inputStyle, marginTop: 6 }}
              />
              <div className="row" style={{ display: 'flex', gap: 6, marginTop: 7 }}>
                <button className="btn-accent btn-wide" disabled={busy} onClick={startLogin}>
                  {busy ? 'Запрашиваю код…' : 'Получить код'}
                </button>
                <button className="btn btn-wide" onClick={() => setSetup(false)}>
                  Отмена
                </button>
              </div>
            </>
          ) : (
            <button className="btn-accent btn-wide" style={{ width: '100%' }} onClick={() => setSetup(true)}>
              <UploadIcon size={13} />
              Подключить YouTube
            </button>
          )}
          {login ? (
            <div className="cookies" style={{ marginTop: 8, alignItems: 'flex-start' }}>
              <span>
                Код <b style={{ letterSpacing: 1.2 }}>{login.userCode}</b> — введите на{' '}
                <button
                  className="btn sm"
                  style={{ flex: 'none' }}
                  onClick={() => void invoke('open_url', { url: login.verificationUrl }).catch(() => undefined)}
                >
                  {login.verificationUrl}
                </button>
              </span>
            </div>
          ) : null}
        </>
      )}
      {error ? (
        <div className="note-warn" style={{ marginTop: 8 }}>
          <TriangleAlert size={12} />
          <span>{error}</span>
        </div>
      ) : null}
    </div>
  );
}

const inputStyle = {
  width: '100%',
  padding: '7px 9px',
  borderRadius: 7,
  border: '1px solid #2A303B',
  background: '#101319',
  color: 'var(--v2-text)',
  fontSize: 11.5,
} as const;
