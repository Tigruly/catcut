import { Diamond, Trash2 } from 'lucide-react';
import { nearKey, putKey, keyLimit, type CropKey } from '@/lib/cropKeys';
import type { Moment } from '@/types';

type Props = {
  clip: Moment;
  keys: CropKey[];
  time: number;
  x: number;
  auto: boolean;
  pause: () => void;
  seek: (t: number) => void;
  save: (keys: CropKey[]) => void;
};

export function CameraKeys({ clip, keys, time, x, auto, pause, seek, save }: Props) {
  const t = Math.min(clip.end, Math.max(time, clip.start));
  const here = keys.find(k => nearKey(k.t, t));
  const full = !here && keys.length >= keyLimit;
  const set = (value: number) => {
    pause();
    save(putKey(keys, here?.t ?? t, value));
  };
  return (
    <section className="sec camera-keys">
      <div className="sec-h">
        <div className="sec-t">Поправки камеры</div>
        <span className="sec-note">
          {(t - clip.start).toFixed(2)} с · X {Math.round(x)}%
        </span>
      </div>
      <div className="sec-sub">
        {auto
          ? 'Перетащите кадр по горизонтали. За пределами правки камера снова следит за лицом.'
          : 'Перетащите кадр в двух точках клипа, чтобы камера плавно сменила положение.'}
      </div>
      <input
        aria-label="Положение камеры в текущей точке"
        type="range"
        min="0"
        max="100"
        step="0.5"
        value={here?.xPercent ?? x}
        disabled={full}
        onPointerDown={pause}
        onChange={e => set(Number(e.target.value))}
      />
      <div className="camera-actions">
        <button
          disabled={full}
          onClick={() => (here ? save(keys.filter(k => k !== here)) : set(x))}
        >
          <Diamond size={13} fill={here ? 'currentColor' : 'none'} />
          {here ? 'Удалить точку' : full ? 'Лимит точек' : 'Поставить точку'}
        </button>
        {keys.length > 0 && (
          <button title="Убрать все поправки этого клипа" onClick={() => save([])}>
            <Trash2 size={13} />
            Сбросить
          </button>
        )}
      </div>
      {keys.length > 0 && (
        <div className="camera-stops">
          {keys.map(k => (
            <button
              key={k.t}
              aria-pressed={k === here}
              title={'X ' + Math.round(k.xPercent) + '%'}
              onClick={() => {
                pause();
                seek(k.t);
              }}
            >
              {(k.t - clip.start).toFixed(2)} с
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
