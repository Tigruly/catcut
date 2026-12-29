import { invoke } from './tauri';
import { awaitJobDone } from './jobs';
import { findHighlights } from './highlights';
import type { AI } from './ai';
import type { Candidate } from './discovery';
import { stemOf, toCoreMoment } from './export';
import type { SessionValue } from '@/state/sessionTypes';
import type { Cue, Moment } from '@/types';

export type Rendered = { path: string; folder: string; moment: Moment; source: string };
export type Batch = { history: string[]; renders: Rendered[] };
const storage = 'catcut.renders.v1';
export function readBatch(): Batch {
  try {
    const b = JSON.parse(localStorage.getItem(storage) ?? 'null');
    if (Array.isArray(b?.history) && Array.isArray(b?.renders)) return b;
  } catch {
    /* empty history */
  }
  return { history: [], renders: [] };
}
export function saveBatch(b: Batch) {
  localStorage.setItem(storage, JSON.stringify(b));
}

export async function processBatch(
  input: Candidate[],
  s: SessionValue,
  ai: AI,
  status: (text: string) => void,
  stop: () => boolean,
  save: (source: string, clips: Rendered[]) => void
) {
  const prepared = [];
  if (
    !input.length ||
    input.some(v => !v.path) ||
    new Set(input.map(v => v.path)).size !== input.length
  )
    throw Error('Для каждого видео нужен отдельный файл.');
  for (const v of input) {
    if (stop()) return;
    status('Распознавание · ' + (prepared.length + 1) + ' / ' + input.length);
    await invoke('start_transcribe', {
      path: v.path,
      lang: s.subsLang,
      force: false,
      windows: null,
      resourcePercent: s.settings.limit,
    });
    const job = await awaitJobDone();
    if (stop()) return;
    if (job.error || !job.subs?.srtPath) throw Error(job.error || 'Не удалось распознать речь.');
    const srt = job.subs.srtPath;
    prepared.push({ v, srt });
  }
  for (const [index, { v, srt }] of prepared.entries()) {
    if (stop()) return;
    const prefix = index + 1 + ' / ' + prepared.length + ' · ';
    const cues = await invoke<Cue[]>('subtitle_cues', { path: srt });
    if (!cues?.length) throw Error('Нет реплик в ' + v.title);
    const picks = await findHighlights(ai, cues, s.length, s.count, t => status(prefix + t), stop);
    if (stop()) return;
    if (!picks.length) {
      status(prefix + 'Нет подходящих клипов');
      continue;
    }
    const moments = picks.map((m, i) => ({ ...m, id: i + 1 }));
    // Separate output even when two videos have the same title or the same generated hook.
    const project =
      'CatCut-' +
      Date.now() +
      '-' +
      (index + 1) +
      '-' +
      stemOf(v.path!)
        .replace(/[^\p{L}\p{N} _-]/gu, '_')
        .slice(0, 40)
        .trim();
    const options = {
      input: v.path,
      project,
      format: s.format,
      composition: 'clean',
      moments: moments.map(m => ({
        ...toCoreMoment(m),
        description: m.description,
        hashtags: m.hashtags,
        reason: m.reason,
      })),
      outputDir: s.outputDir ? s.outputDir.replace(/[\\/]+$/, '') + '/' + project : null,
      subs: {
        enabled: s.subs.enabled,
        srt,
        lang: s.subsLang,
        size: s.subs.size,
        font: s.subs.font,
        uppercase: !!s.subs.uppercase,
        xPercent: s.subs.x,
        yPercent: s.subs.y,
        styleId: s.subs.style,
        color: s.subs.color,
        outline: s.subs.outline,
      },
      resourcePercent: s.settings.limit,
      encoder: s.settings.encoder,
      cropTrack: s.crop.track,
      cropZoom: s.crop.zoom,
      cropX: s.crop.panX,
      cropY: s.crop.panY,
      cropSmooth: s.crop.smooth,
      cropDeadZone: s.crop.dead,
      hookEnabled: s.hookConfig.enabled,
      hookDuration: s.hookConfig.duration,
      hookY: s.hookConfig.y,
      trimSilence: s.trimSilence,
      speed: s.speed,
      namedFiles: s.namedFiles,
      generateCovers: s.generateCovers,
    };
    status(prefix + 'Монтаж и экспорт · ' + moments.length);
    await invoke('start_export', { options });
    const job = await awaitJobDone();
    const result = job.export;
    if (job.error || !result || result.files.length !== moments.length)
      throw Error(job.error || 'Не все файлы сохранены.');
    save(
      v.id,
      result.files.map((file, i) => ({
        path: file.path,
        folder: result.folder,
        moment: moments[i],
        source: v.id,
      }))
    );
  }
}
