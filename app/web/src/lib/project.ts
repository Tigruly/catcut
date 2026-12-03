import type {
  BannerState,
  ClipLook,
  Composition,
  CropState,
  Cue,
  Format,
  HookState,
  Moment,
  MusicState,
  SecondVideo,
  Source,
  SubsState,
  TranscriptState,
} from '@/types';

import { invoke, isTauri } from '@/lib/tauri';

export const PROJECT_VERSION = 1;

/* Старое хранилище: проекты лежали в localStorage. Оставляем только для миграции
   и для работы интерфейса в браузере (vite dev без ядра). */
const LEGACY_KEY_PREFIX = 'vc.project.v1:';
const LEGACY_INDEX = 'vc.projects.v1';

export type SavedProject = {
  version: number;
  id: string;
  name: string;
  updatedAt: number;
  source: Source;
  analysisShown: Moment[];
  manual: Moment[];
  pool: Moment[];
  found: number;
  returned: number;
  basis: string;
  selected: number[];
  count: number;
  length: { id: string; min: number; max: number };
  format: Format;
  composition: Composition;
  second: SecondVideo | null;
  banner: BannerState | null;
  subs: SubsState;
  safe: boolean;
  clipLooks: Record<number, Partial<ClipLook>>;
  transcript: TranscriptState;
  focusId: number | null;
  cues?: Cue[];
  hookConfig?: HookState;
  secondRandomOffset?: boolean;
  outputDir?: string | null;
  speed?: number;
  trimSilence?: boolean;
  namedFiles?: boolean;
  generateCovers?: boolean;
  music?: MusicState;
  crop?: CropState;
};

export type RecentProject = {
  id: string;
  name: string;
  title: string;
  path: string;
  updatedAt: number;
  clips?: number;
  duration?: number;
};

/** Новый идентификатор проекта (безопасный для имени файла). */
export function newProjectId(): string {
  const uuid = globalThis.crypto?.randomUUID?.();
  return `p-${uuid ?? Math.random().toString(36).slice(2, 12)}`;
}

/** Список проектов держим в памяти: экран «Проекты» не должен ждать диск. */
let cache: RecentProject[] = [];
let hydrated = false;

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function legacyKey(id: string): string {
  return `${LEGACY_KEY_PREFIX}${id}`;
}

function legacyIndex(): RecentProject[] {
  const store = storage();
  if (!store) return [];
  try {
    const raw = store.getItem(LEGACY_INDEX);
    const parsed = raw ? (JSON.parse(raw) as RecentProject[]) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function legacySave(project: SavedProject): void {
  const store = storage();
  if (!store) return;
  try {
    store.setItem(legacyKey(project.id), JSON.stringify(project));
    const entry: RecentProject = {
      id: project.id,
      name: project.name,
      title: project.source.title || project.source.path.split(/[\\/]/).pop() || project.name,
      path: project.source.path,
      updatedAt: project.updatedAt,
      clips: project.selected.length,
      duration: project.source.info?.duration ?? 0,
    };
    store.setItem(
      LEGACY_INDEX,
      JSON.stringify([entry, ...legacyIndex().filter(item => item.id !== project.id)].slice(0, 40))
    );
  } catch {
    /* квота или приватный режим */
  }
}

function sortByDate(list: RecentProject[]): RecentProject[] {
  return [...list].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

/** Переносит проекты из localStorage на диск (один раз). */
async function migrateLegacy(): Promise<void> {
  const entries = legacyIndex();
  if (!entries.length) return;
  for (const entry of entries) {
    const store = storage();
    const raw = store?.getItem(legacyKey(entry.id));
    if (!raw) continue;
    /* Старые id — это путь к файлу (слэши, пробелы): даём проекту нормальный id. */
    const id = newProjectId();
    try {
      const parsed = JSON.parse(raw) as SavedProject;
      await invoke('project_save', { id, json: JSON.stringify({ ...parsed, id }) });
      store?.removeItem(legacyKey(entry.id));
    } catch {
      /* один битый проект не должен ломать миграцию остальных */
    }
  }
  try {
    storage()?.removeItem(LEGACY_INDEX);
  } catch {
    /* ignore */
  }
}

/** Загружает список проектов один раз при старте приложения. */
export async function hydrateProjects(): Promise<RecentProject[]> {
  if (hydrated) return cache;
  hydrated = true;
  if (!isTauri()) {
    cache = sortByDate(legacyIndex());
    return cache;
  }
  try {
    await migrateLegacy();
    const list = await invoke<RecentProject[]>('projects_list');
    cache = Array.isArray(list) ? sortByDate(list) : [];
  } catch {
    cache = [];
  }
  return cache;
}

/** Перечитывает список с диска (после внешних изменений). */
export async function refreshProjects(): Promise<RecentProject[]> {
  if (!isTauri()) {
    cache = sortByDate(legacyIndex());
    return cache;
  }
  try {
    const list = await invoke<RecentProject[]>('projects_list');
    cache = Array.isArray(list) ? sortByDate(list) : [];
  } catch {
    /* оставляем прежний кэш */
  }
  return cache;
}

export function listProjects(): RecentProject[] {
  return sortByDate(cache);
}

/* Записи проектов сериализуем: две параллельные save на один файл не нужны. */
let saveChain: Promise<unknown> = Promise.resolve();

export async function saveProject(project: SavedProject): Promise<void> {
  const entry: RecentProject = {
    id: project.id,
    name: project.name,
    title: project.source.title || project.source.path.split(/[\\/]/).pop() || project.name,
    path: project.source.path,
    updatedAt: project.updatedAt,
    clips: project.selected.length,
    duration: project.source.info?.duration ?? 0,
  };
  cache = sortByDate([entry, ...cache.filter(item => item.id !== project.id)]).slice(0, 60);

  if (!isTauri()) {
    legacySave(project);
    return;
  }
  const payload = JSON.stringify(project);
  const run = saveChain.then(() =>
    invoke('project_save', { id: project.id, json: payload }).catch(() => undefined)
  );
  saveChain = run.catch(() => undefined);
  await run;
}

export async function loadProject(id: string): Promise<SavedProject | null> {
  let raw: string | null = null;
  if (isTauri()) {
    raw = await invoke<string>('project_load', { id }).catch(() => null);
  }
  if (!raw) {
    raw = storage()?.getItem(legacyKey(id)) ?? null;
  }
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as SavedProject;
    if (!parsed || parsed.version !== PROJECT_VERSION) return null;
    if (!parsed.source || typeof parsed.source.path !== 'string') return null;
    if (!Array.isArray(parsed.analysisShown) || !Array.isArray(parsed.manual)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function deleteProject(id: string): void {
  cache = cache.filter(item => item.id !== id);
  if (isTauri()) {
    void invoke('project_delete', { id }).catch(() => undefined);
  }
  try {
    storage()?.removeItem(legacyKey(id));
  } catch {
    /* ignore */
  }
}
