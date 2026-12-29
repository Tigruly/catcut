import { invoke } from './tauri';
import { composePost, topicTags } from './post';
import type { Moment } from '@/types';
export type Destination = 'shorts' | 'reels' | 'tiktok';
export type Output = { path: string; moment: Moment };
export type Upload = { file: Output; destination: Destination };
export type Accounts = { privacy: string; account: string; meta: string; tiktok: string };
export const labels = { shorts: 'YouTube', reels: 'Instagram Reels', tiktok: 'TikTok · черновик' };
export function keyFor({ file, destination }: Upload) {
  return 'catcut.sent.v1.' + JSON.stringify([file.path, destination]);
}
async function send({ file: { path, moment }, destination }: Upload, accounts: Accounts) {
  if (destination === 'shorts') {
    const result = await invoke<{ url: string }>('publish_upload', {
      path,
      privacy: accounts.privacy,
      title: moment.hook?.trim() || moment.description?.trim().split('\n')[0] || 'CatCut',
      description: composePost(moment, '#shorts'),
      tags: topicTags(moment),
    });
    return result?.url;
  }
  return invoke<string>('social_upload', {
    platform: destination,
    path,
    token: destination === 'tiktok' ? accounts.tiktok : accounts.meta,
    account: destination === 'reels' ? accounts.account : '',
    caption: composePost(moment, '#' + destination),
  });
}
const active = new Set<string>();
export async function deliver(
  uploads: Upload[],
  accounts: Accounts,
  delay: number,
  stop: () => boolean,
  update: (s: string) => void
) {
  let sent = 0;
  for (const u of uploads) {
    if (stop()) return sent;
    const key = keyFor(u);
    if (active.has(key) || localStorage.getItem(key)) continue;
    active.add(key);
    try {
      if (sent) await new Promise(r => setTimeout(r, delay * 1000));
      if (stop()) return sent;
      update('Отправка · ' + labels[u.destination] + ' · ' + (sent + 1) + ' / ' + uploads.length);
      const result = await send(u, accounts);
      if (!result) throw Error('Нет подтверждения приёма. Проверьте аккаунт перед повтором.');
      localStorage.setItem(key, result);
      sent++;
      update(result);
    } finally {
      active.delete(key);
    }
  }
  return sent;
}
