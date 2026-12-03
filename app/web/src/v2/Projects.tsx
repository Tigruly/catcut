import { useEffect, useState } from 'react';
import { Check, Clock, FolderOpen, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react';

import { fmtClock, plural } from '@/lib/format';
import {
  deleteProject,
  listProjects,
  loadProject,
  refreshProjects,
  saveProject,
  type RecentProject,
} from '@/lib/project';
import { useSession } from '@/state';
import { cn } from '@/lib/utils';
import { useMomentFrame } from './useMomentFrame';

function when(ts: number): string {
  if (!ts) return '—';
  try {
    return new Intl.DateTimeFormat('ru-RU', {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ts));
  } catch {
    return '—';
  }
}

/** Карточка проекта: миниатюра кадра, имя, исходник и быстрые действия. */
function ProjectCard({
  item,
  editing,
  draft,
  onDraft,
  onStartRename,
  onCommitRename,
  onCancelRename,
  onOpen,
  onRemove,
}: {
  item: RecentProject;
  editing: boolean;
  draft: string;
  onDraft: (value: string) => void;
  onStartRename: () => void;
  onCommitRename: () => void;
  onCancelRename: () => void;
  onOpen: () => void;
  onRemove: () => void;
}) {
  /* Миниатюра берётся тем же кэшем, что и кадры моментов: лишних ffmpeg-вызовов нет. */
  /* Кадр из начала часто оказывается интро/заставкой: берём ~10% длины. */
  const thumbTime = Math.min(Math.max((item.duration || 0) * 0.1, 5), 120);
  const frame = useMomentFrame(item.path ? item.path : null, thumbTime);
  return (
    <div
      className="proj-card"
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={event => {
        if (event.key === 'Enter') onOpen();
      }}
    >
      <div
        className="proj-thumb"
        style={
          frame
            ? { backgroundImage: `url(${frame})` }
            : { background: 'linear-gradient(150deg,#1a2029,#10141a)' }
        }
      >
        {!frame ? <FolderOpen size={22} style={{ opacity: 0.35 }} /> : null}
      </div>
      <div className="proj-head">
        {editing ? (
          <input
            className="proj-rename"
            autoFocus
            value={draft}
            onChange={event => onDraft(event.target.value)}
            onClick={event => event.stopPropagation()}
            onBlur={onCommitRename}
            onKeyDown={event => {
              if (event.key === 'Enter') onCommitRename();
              if (event.key === 'Escape') onCancelRename();
            }}
          />
        ) : (
          <span className="proj-name">{item.name || item.title}</span>
        )}
        {editing ? (
          <button
            className="iconbtn"
            title="Сохранить имя"
            onClick={event => {
              event.stopPropagation();
              onCommitRename();
            }}
          >
            <Check size={12} />
          </button>
        ) : (
          <button
            className="iconbtn"
            title="Переименовать проект"
            onClick={event => {
              event.stopPropagation();
              onStartRename();
            }}
          >
            <Pencil size={12} />
          </button>
        )}
        <button
          className="iconbtn"
          title="Удалить проект"
          onClick={event => {
            event.stopPropagation();
            onRemove();
          }}
        >
          <Trash2 size={12} />
        </button>
      </div>
      <div className="proj-source" title={item.path}>
        {item.title || item.path.split('/').pop()}
      </div>
      <div className="proj-meta">
        <span className="proj-chip">
          <Clock size={11} />
          {when(item.updatedAt)}
        </span>
        {item.duration ? <span className="proj-chip">{fmtClock(item.duration)}</span> : null}
        <span className={cn('proj-chip', Boolean(item.clips) && 'on')}>
          {item.clips ?? 0} {plural(item.clips ?? 0, 'клип', 'клипа', 'клипов')}
        </span>
      </div>
      <div className="proj-foot">
        <span className="proj-open">Открыть →</span>
      </div>
    </div>
  );
}

/** Экран «Проекты»: создать новый или вернуться к любому сохранённому. */
export function ProjectsStage({
  active,
  onCreate,
  onOpen,
}: {
  active: boolean;
  onCreate: () => void;
  onOpen: (id: string, hasClips: boolean) => void;
}) {
  const [items, setItems] = useState<RecentProject[]>(() => listProjects());
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState('');

  useEffect(() => {
    if (!active) return;
    let alive = true;
    setBusy(true);
    void refreshProjects()
      .then(list => {
        if (alive) setItems(list);
      })
      .finally(() => {
        if (alive) setBusy(false);
      });
    return () => {
      alive = false;
    };
  }, [active]);

  const needle = query.trim().toLowerCase();
  const visible = needle
    ? items.filter(item =>
        `${item.name} ${item.title} ${item.path}`.toLowerCase().includes(needle)
      )
    : items;

  const reload = () => {
    setBusy(true);
    void refreshProjects()
      .then(list => setItems(list))
      .finally(() => setBusy(false));
  };

  const remove = (item: RecentProject) => {
    if (!window.confirm(`Удалить проект «${item.name}»? Файл проекта будет стёрт.`)) return;
    deleteProject(item.id);
    setItems(listProjects());
  };

  const startRename = (item: RecentProject) => {
    setEditing(item.id);
    setDraft(item.name || item.title);
  };

  const commitRename = async (item: RecentProject) => {
    const name = draft.trim();
    setEditing(null);
    if (!name || name === item.name) return;
    const project = await loadProject(item.id);
    if (!project) return;
    project.name = name;
    await saveProject(project);
    setItems(await refreshProjects());
  };

  return (
    <>
      <div className="stagebar">
        <div className="pill">
          <FolderOpen size={13} />
          <b>{items.length}</b> {plural(items.length, 'проект', 'проекта', 'проектов')}
        </div>
        <div className="sb-right">
          <input
            className="proj-search"
            value={query}
            placeholder="Поиск по проектам…"
            onChange={event => setQuery(event.target.value)}
          />
          {busy ? <span className="sec-note">обновляю…</span> : null}
          <button className="btn sm" onClick={reload}>
            <RefreshCw size={13} />
            Обновить
          </button>
          <button className="btn-accent" onClick={onCreate}>
            <Plus size={14} />
            Новый проект
          </button>
        </div>
      </div>

      <div className="proj-body">
        {visible.length ? (
          <div className="proj-grid">
            {visible.map(item => (
              <ProjectCard
                key={item.id}
                item={item}
                editing={editing === item.id}
                draft={draft}
                onDraft={setDraft}
                onStartRename={() => startRename(item)}
                onCommitRename={() => void commitRename(item)}
                onCancelRename={() => setEditing(null)}
                onOpen={() => onOpen(item.id, Boolean(item.clips))}
                onRemove={() => remove(item)}
              />
            ))}
          </div>
        ) : items.length ? (
          <div className="proj-empty">
            <FolderOpen size={30} style={{ opacity: 0.5 }} />
            <div className="proj-empty-title">Ничего не найдено</div>
            <div className="proj-empty-note">По запросу «{query}» проектов нет.</div>
          </div>
        ) : (
          <div className="proj-empty">
            <FolderOpen size={30} style={{ opacity: 0.5 }} />
            <div className="proj-empty-title">Пока нет проектов</div>
            <div className="proj-empty-note">
              Создайте проект, выберите видео — CatCut сохранит разметку, субтитры и настройки
              автоматически.
            </div>
            <button className="btn-accent" onClick={onCreate}>
              <Plus size={14} />
              Новый проект
            </button>
          </div>
        )}
      </div>
    </>
  );
}

/** Правая колонка экрана «Проекты»: как это работает и быстрые действия. */
export function ProjectsInspector() {
  const s = useSession();
  return (
    <div className="panels">
      <div className="panel" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div className="sec">
          <div className="sec-t">Как устроены проекты</div>
          <div className="sec-sub" style={{ marginTop: 6, lineHeight: 1.55 }}>
            Каждый проект — отдельный файл в данных приложения: источник, найденные моменты,
            границы, субтитры, музыка, баннер и настройки рендера. Проекты не мешают друг другу:
            можно сделать несколько версий одного видео.
          </div>
        </div>
        <div className="sec">
          <div className="sec-t">Текущий</div>
          <div className="sec-sub" style={{ marginTop: 6 }}>
            {s.source
              ? `${s.settings.project || 'без имени'} · ${fmtClock(s.source.info.duration)}`
              : 'ничего не открыто'}
          </div>
          {s.source ? (
            <div className="sec-sub" style={{ marginTop: 4 }}>
              {s.moments.length} моментов · {s.selected.size} в пачке
            </div>
          ) : null}
        </div>
        <div className="sec">
          <div className="sec-t">Автосохранение</div>
          <div className="sec-sub" style={{ marginTop: 6 }}>
            Изменения пишутся через пару секунд после правки. Закрывать приложение «на всякий
            случай» не нужно — проект уже на диске.
          </div>
        </div>
      </div>
    </div>
  );
}
