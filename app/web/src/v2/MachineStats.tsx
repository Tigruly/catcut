import { useSystemStats } from '@/hooks/useSystemStats';
import { cn } from '@/lib/utils';

/**
 * Блоки с нагрузкой машины живут отдельными компонентами: раньше `stats`
 * обновлялся раз в 2,5 с прямо в `V2App` и перерисовывал всё дерево
 * (включая скрытые экраны с десятками карточек) — это заметно жгло CPU.
 */

function HudRow({
  label,
  value,
  pct,
  warm,
  title,
}: {
  label: string;
  value: string;
  pct: number;
  warm?: boolean;
  title?: string;
}) {
  return (
    <div className="hud-row" title={title}>
      <span>{label}</span>
      <div className="hud-bar">
        <i
          className={cn(warm && 'warm')}
          style={{ width: `${Math.max(0, Math.min(100, pct))}%` }}
        />
      </div>
      <b>{value}</b>
    </div>
  );
}

/** Короткая строка CPU/RAM/диск в верхней панели процесса. */
export function MachineBar() {
  const { stats } = useSystemStats(false);
  const diskLow = stats ? stats.diskFreeGb < 10 : false;
  return (
    <div className="jsys">
      <span>
        CPU <b>{stats ? `${Math.round(stats.cpuPercent)}%` : '—'}</b>
      </span>
      <span>
        RAM{' '}
        <b>
          {stats
            ? `${(stats.ramUsedMb / 1024).toFixed(1).replace('.', ',')} / ${Math.round(stats.ramTotalMb / 1024)} ГБ`
            : '—'}
        </b>
      </span>
      <span
        className={cn(diskLow && 'warn')}
        title={
          stats
            ? `Свободно на диске: ${stats.diskFreeGb.toFixed(1)} ГБ из ${Math.round(stats.diskTotalGb)} ГБ`
            : undefined
        }
      >
        Диск своб. <b>{stats ? `${Math.round(stats.diskFreeGb)} ГБ` : '—'}</b>
      </span>
    </div>
  );
}

/** Подробный HUD нагрузки в окне композиции. */
export function HardwareHud({
  process,
}: {
  process: { label: string; message: string; percent: number } | null;
}) {
  const { stats } = useSystemStats(false);
  const diskUsedPct =
    stats && stats.diskTotalGb > 0
      ? Math.max(
          0,
          Math.min(100, ((stats.diskTotalGb - stats.diskFreeGb) / stats.diskTotalGb) * 100)
        )
      : 0;
  const diskLow = stats ? stats.diskFreeGb < 10 : false;
  return (
    <div className="hud" style={{ display: 'block' }}>
      <div className="hud-h">
        <span className="dot" />
        Нагрузка системы
      </div>
      <HudRow
        label="CPU"
        value={stats ? `${Math.round(stats.cpuPercent)}%` : '—'}
        pct={stats?.cpuPercent ?? 0}
      />
      <HudRow
        label="GPU"
        value={stats?.gpuPercent != null ? `${Math.round(stats.gpuPercent)}%` : 'н/д'}
        pct={stats?.gpuPercent ?? 0}
      />
      <HudRow
        label="RAM"
        value={
          stats
            ? `${(stats.ramUsedMb / 1024).toFixed(1).replace('.', ',')} / ${Math.round(stats.ramTotalMb / 1024)}`
            : '—'
        }
        pct={stats?.ramPercent ?? 0}
      />
      <HudRow
        label="Диск"
        value={stats ? `своб. ${Math.round(stats.diskFreeGb)} ГБ` : '—'}
        pct={diskUsedPct}
        warm={diskLow}
        title={
          stats
            ? `Свободно ${stats.diskFreeGb.toFixed(1)} ГБ из ${Math.round(stats.diskTotalGb)} ГБ (занято ${Math.round(diskUsedPct)}%)`
            : undefined
        }
      />
      <div
        className={cn('hud-op', !process && 'idle')}
        title={process ? `${process.label}: ${process.message}` : 'Активных процессов нет'}
      >
        <span className="dot" />
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {process ? `${process.label} · ${process.percent}%` : 'Готов · простой'}
        </span>
      </div>
    </div>
  );
}
