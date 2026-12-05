import { useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Hash,
  Loader2,
  Plus,
  RefreshCw,
  Sparkles,
  X,
} from 'lucide-react';

import { copyText } from '@/lib/clipboard';
import { fmtClock, plural } from '@/lib/format';
import {
  POST_PLATFORMS,
  composePost,
  mergeTag,
  platformById,
  topicTags,
  type PostPlatformId,
} from '@/lib/post';
import { invoke, isTauri } from '@/lib/tauri';
import { useSession } from '@/state';
import { cn } from '@/lib/utils';
import type { Moment } from '@/types';

type Suggestion = { id: number; description: string; hashtags: string[] };

/**
 * «Посты пачки»: у каждого клипа собственное описание и собственные теги.
 * Ничего не общее — правка одного клипа не трогает остальные.
 */
export function PostsDialog({ clips, onClose }: { clips: Moment[]; onClose: () => void }) {
  const s = useSession();
  const [platform, setPlatform] = useState<PostPlatformId>('tiktok');
  const [open, setOpen] = useState<Set<number>>(() => new Set(clips.slice(0, 1).map(m => m.id)));
  const [busy, setBusy] = useState<'all' | 'empty' | number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [copied, setCopied] = useState<number | null>(null);

  const conf = platformById(platform);
  /** Свежие моменты: после правок берём их из сессии, а не из снимка при открытии. */
  const live = useMemo(
    () => clips.map(m => s.moments.find(item => item.id === m.id) ?? m),
    [clips, s.moments]
  );

  const toggle = (id: number) =>
    setOpen(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const compose = async (targets: Moment[], mode: 'all' | 'empty' | number) => {
    if (!isTauri()) return;
    if (!s.cues.length) {
      setNotice('Нет распознанной речи — посты пока не из чего собрать. Сначала сделайте субтитры.');
      return;
    }
    setBusy(mode);
    setNotice(null);
    try {
      const suggestions = await invoke<Suggestion[]>('compose_posts', {
        clips: targets.map(m => ({
          id: m.id,
          hook: m.hook ?? null,
          start: m.start,
          end: m.end,
        })),
        cues: s.cues,
      });
      for (const post of suggestions ?? []) {
        s.updateMomentPost(post.id, post.description, post.hashtags);
      }
      setNotice(
        suggestions?.length
          ? `Готово: ${suggestions.length} ${suggestions.length === 1 ? 'пост' : 'постов'} — у каждого клипа свой текст.`
          : 'Не удалось собрать посты — в клипах нет реплик.'
      );
    } catch (e) {
      setNotice(`Не удалось собрать посты: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(null);
    }
  };

  const fillEmpty = () => {
    const targets = live.filter(m => !(m.description ?? '').trim());
    if (!targets.length) {
      setNotice('У всех клипов уже есть описание — можно пересобрать кнопкой «Пересобрать все».');
      return;
    }
    void compose(targets, 'empty');
  };

  const rebuildAll = () => {
    if (!window.confirm('Пересобрать посты всех клипов? Текущие описания и теги заменятся.')) return;
    void compose(live, 'all');
  };

  const copyOne = (moment: Moment, index: number) => {
    const text = composePost(moment, conf.tag);
    void copyText(text).then(ok => {
      if (!ok) {
        setNotice('Буфер обмена недоступен — выделите текст вручную.');
        return;
      }
      setCopied(moment.id);
      window.setTimeout(() => setCopied(current => (current === moment.id ? null : current)), 1500);
      setNotice(`Скопирован пост ${index + 1} из ${live.length}.`);
    });
  };

  return (
    <div className="posts-backdrop" onClick={onClose}>
      <div className="posts-modal" onClick={e => e.stopPropagation()}>
        <div className="posts-head">
          <div style={{ minWidth: 0 }}>
            <div className="posts-title">
              <Sparkles size={15} /> Посты пачки
            </div>
            <div className="posts-sub">
              У каждого клипа своё описание и свои теги — собраны по репликам именно этого
              фрагмента. Платформенный тег добавляется при копировании.
            </div>
          </div>
          <button className="iconbtn" title="Закрыть" onClick={onClose}>
            <X size={14} />
          </button>
        </div>

        <div className="posts-bar">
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
          <div className="posts-bar-actions">
            <button className="btn sm" disabled={busy !== null} onClick={fillEmpty}>
              {busy === 'empty' ? <Loader2 size={12} className="spin" /> : <Plus size={12} />}
              Собрать пустые
            </button>
            <button className="btn sm" disabled={busy !== null} onClick={rebuildAll}>
              {busy === 'all' ? <Loader2 size={12} className="spin" /> : <RefreshCw size={12} />}
              Пересобрать все
            </button>
          </div>
        </div>

        {notice ? <div className="posts-notice">{notice}</div> : null}

        <div className="posts-list">
          {live.map((moment, index) => {
            /* Пока пользователь ничего не выбрал, первый клип раскрыт. */
            const expanded = open.size === 0 ? index === 0 : open.has(moment.id);
            const tags = topicTags(moment);
            const caption = (moment.description ?? '').trim();
            const over = caption.length > conf.limit;
            return (
              <div key={moment.id} className={cn('post-card', expanded && 'open')}>
                <div
                  className="post-card-head"
                  role="button"
                  tabIndex={0}
                  onClick={() => toggle(moment.id)}
                  onKeyDown={e => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      toggle(moment.id);
                    }
                  }}
                >
                  <span className="post-num">{String(index + 1).padStart(2, '0')}</span>
                  {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                  <span className="post-card-hook">
                    {caption.split('\n').find(line => line.trim()) || moment.hook || `Клип ${index + 1}`}
                  </span>
                  <span className="post-card-meta">
                    {fmtClock(moment.duration)} · {tags.length + 1}{' '}
                    {plural(tags.length + 1, 'тег', 'тега', 'тегов')}
                  </span>
                  <span
                    className={cn('post-card-copy', copied === moment.id && 'ok')}
                    title="Скопировать пост этого клипа"
                    role="button"
                    tabIndex={0}
                    onClick={e => {
                      e.stopPropagation();
                      copyOne(moment, index);
                    }}
                    onKeyDown={e => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        e.stopPropagation();
                        copyOne(moment, index);
                      }
                    }}
                  >
                    {copied === moment.id ? <Check size={12} /> : <Copy size={12} />}
                  </span>
                </div>
                {expanded ? (
                  <div className="post-card-body">
                    <textarea
                      className={cn('post-caption', over && 'over')}
                      rows={4}
                      value={moment.description ?? ''}
                      placeholder="Хук в первой строке, дальше — мысль клипа"
                      onChange={e =>
                        s.updateMomentPost(moment.id, e.target.value, moment.hashtags ?? [])
                      }
                    />
                    <div className="post-card-count">
                      <span className={cn(over && 'over')}>
                        {caption.length} / {conf.limit}
                      </span>
                      <div className="post-card-tools">
                        <button
                          className="iconbtn"
                          title="Пересобрать только этот пост по его репликам"
                          disabled={busy !== null}
                          onClick={() => void compose([moment], moment.id)}
                        >
                          {busy === moment.id ? (
                            <Loader2 size={12} className="spin" />
                          ) : (
                            <RefreshCw size={12} />
                          )}
                        </button>
                        <button
                          className="btn sm"
                          onClick={() => copyOne(moment, index)}
                          title="Скопировать описание и теги этого клипа"
                        >
                          <Copy size={11} /> Скопировать
                        </button>
                      </div>
                    </div>

                    <div className="post-tags">
                      {[...tags, conf.tag].map(tag => {
                        const platformTag = tag === conf.tag;
                        return (
                          <span
                            key={tag}
                            className={cn('post-tag', platformTag && 'auto')}
                            title={platformTag ? 'Добавится автоматически' : 'Убрать тег'}
                          >
                            {tag}
                            {!platformTag ? (
                              <button
                                className="post-tag-x"
                                title="Убрать"
                                onClick={() =>
                                  s.updateMomentPost(
                                    moment.id,
                                    moment.description ?? '',
                                    tags.filter(item => item !== tag)
                                  )
                                }
                              >
                                ×
                              </button>
                            ) : null}
                          </span>
                        );
                      })}
                    </div>

                    <TagInput
                      onAdd={raw =>
                        s.updateMomentPost(
                          moment.id,
                          moment.description ?? '',
                          mergeTag(tags, raw).slice(0, 8)
                        )
                      }
                    />
                  </div>
                ) : null}
              </div>
            );
          })}
          {!live.length ? (
            <div className="sec-sub">В пачке нет клипов — выберите моменты на экране «Моменты».</div>
          ) : null}
        </div>

        <div className="posts-foot">
          <span className="sec-note">
            {live.length} клипов · у каждого свой пост · платформа {conf.label}
          </span>
          <button className="btn" onClick={onClose}>
            Готово
          </button>
        </div>
      </div>
    </div>
  );
}

function TagInput({ onAdd }: { onAdd: (raw: string) => void }) {
  const [draft, setDraft] = useState('');
  const add = () => {
    if (!draft.trim()) return;
    onAdd(draft);
    setDraft('');
  };
  return (
    <div className="post-tag-row">
      <Hash size={12} style={{ opacity: 0.55 }} />
      <input
        type="text"
        value={draft}
        placeholder="свой тег"
        onChange={e => setDraft(e.target.value)}
        onKeyDown={e => {
          if (e.key === 'Enter') {
            e.preventDefault();
            add();
          }
        }}
      />
      <button className="btn sm" onClick={add} disabled={!draft.trim()}>
        + Тег
      </button>
    </div>
  );
}
