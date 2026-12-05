import { useState } from 'react';
import {
  ArrowUpRight,
  Check,
  ClipboardCopy,
  FileText,
  FolderOpen,
  LifeBuoy,
  Loader2,
  TriangleAlert,
} from 'lucide-react';

import { copyText } from '@/lib/clipboard';
import { invoke } from '@/lib/tauri';
import { useSession } from '@/state';

const TG_USER = 'tigruly11';

type Status = {
  kind: 'ok' | 'error';
  message: string;
  folder?: string;
};

/**
 * Единая форма «сообщить об ошибке»: без ботов и токенов.
 * Человек копирует отчёт или логи и отправляет их в Telegram @tigruly11.
 * Отчёт всегда содержит железо (CPU, GPU, память, диск) и хвост логов.
 */
export function ErrorReport({
  onClose,
  compact = false,
}: {
  onClose?: () => void;
  compact?: boolean;
}) {
  const s = useSession();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState<'report' | 'logs' | null>(null);
  const [status, setStatus] = useState<Status | null>(null);
  const [folder, setFolder] = useState<string | null>(null);

  const copyReport = async () => {
    setBusy('report');
    setStatus(null);
    try {
      const report = await s.reportIssue(text);
      if (!report) {
        setStatus({ kind: 'error', message: 'Не удалось собрать отчёт.' });
        return;
      }
      const ok = await copyText(report.text);
      setFolder(report.folder);
      setStatus({
        kind: ok ? 'ok' : 'error',
        message: ok
          ? `Отчёт скопирован · ${report.logLines} строк лога. Вставьте его в чат.`
          : 'Отчёт сохранён, но буфер обмена недоступен — откройте папку и пришлите файлы.',
        folder: report.folder,
      });
    } finally {
      setBusy(null);
    }
  };

  const copyLogs = async () => {
    setBusy('logs');
    setStatus(null);
    try {
      const logs = (await invoke<string>('logs_text')) ?? '';
      const ok = await copyText(logs);
      const lines = logs.split('\n').length;
      setStatus({
        kind: ok ? 'ok' : 'error',
        message: ok
          ? `Логи скопированы · ${lines} строк. Можно вставить в чат или сохранить в файл.`
          : 'Не удалось скопировать логи — откройте папку с логами.',
      });
      if (!ok) await s.openLogs();
    } catch (e) {
      setStatus({
        kind: 'error',
        message: `Не удалось собрать логи: ${e instanceof Error ? e.message : String(e)}`,
      });
    } finally {
      setBusy(null);
    }
  };

  const openTelegram = () => {
    void invoke('open_url', { url: `https://t.me/${TG_USER}` }).catch(() => {
      window.open(`https://t.me/${TG_USER}`, '_blank', 'noopener');
    });
  };

  return (
    <div className="err-report">
      <div className="err-hero">
        <div className="err-hero-icon">
          <LifeBuoy size={18} />
        </div>
        <div style={{ minWidth: 0 }}>
          <div className="err-title">Нашли ошибку или что-то не работает?</div>
          <div className="err-sub">
            Напишите мне в Telegram <b>@{TG_USER}</b> — приложите описание и отчёт. В отчёте уже
            есть версия приложения, процессор, видеокарта, память, диск и последние логи, так что
            причину видно сразу.
          </div>
        </div>
      </div>

      <textarea
        className="report-text err-text"
        autoFocus
        rows={compact ? 3 : 4}
        value={text}
        placeholder="Что случилось: шаги, что ожидали, что получилось. Можно коротко."
        onChange={e => setText(e.target.value)}
        onKeyDown={e => {
          if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !busy) {
            e.preventDefault();
            void copyReport();
          }
        }}
      />

      <div className="err-actions">
        <button className="btn-accent" disabled={busy !== null} onClick={() => void copyReport()}>
          {busy === 'report' ? (
            <Loader2 size={13} className="spin" />
          ) : (
            <ClipboardCopy size={13} />
          )}
          {busy === 'report' ? 'Собираю…' : 'Скопировать отчёт'}
        </button>
        <button className="btn" disabled={busy !== null} onClick={() => void copyLogs()}>
          {busy === 'logs' ? <Loader2 size={13} className="spin" /> : <FileText size={13} />}
          Скопировать логи
        </button>
        <button className="btn" onClick={openTelegram} title={`Открыть чат @${TG_USER}`}>
          <ArrowUpRight size={13} /> @{TG_USER}
        </button>
      </div>

      {status ? (
        <div className={status.kind === 'ok' ? 'err-status ok' : 'err-status bad'}>
          {status.kind === 'ok' ? <Check size={12} /> : <TriangleAlert size={12} />}
          <span>{status.message}</span>
          {status.folder ? (
            <button
              className="err-link"
              onClick={() => void invoke('open_folder', { path: status.folder })}
            >
              <FolderOpen size={11} /> Папка отчёта
            </button>
          ) : null}
        </div>
      ) : null}

      <div className="err-hints">
        <span>CPU и GPU</span>
        <span>память и диск</span>
        <span>500 строк логов</span>
        <span>версия сборки</span>
      </div>

      {folder && status?.kind === 'error' ? (
        <div className="err-foot">
          <button className="btn sm" onClick={() => void invoke('open_folder', { path: folder })}>
            <FolderOpen size={12} /> Открыть папку отчёта
          </button>
          <span className="sec-note">report.txt · logs.txt · system.txt</span>
        </div>
      ) : null}

      {onClose ? (
        <div className="report-actions">
          <button className="btn" onClick={onClose} disabled={busy !== null}>
            Закрыть
          </button>
        </div>
      ) : null}
    </div>
  );
}
