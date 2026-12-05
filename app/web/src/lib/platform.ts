/** Подписи горячих клавиш под текущую ОС: ⌘ на macOS, Ctrl на Windows/Linux. */
const UA = typeof navigator !== 'undefined' ? navigator.platform || navigator.userAgent : '';

export type Shortcuts = {
  mod: string;
  modShift: string;
  modEnter: string;
  zoomHint: string;
  zoomHintShort: string;
  isMac: boolean;
  isWin: boolean;
};

/** Чистая функция — её удобно проверять тестом для Win32 и MacIntel. */
export function shortcutSet(ua: string): Shortcuts {
  const isMac = /mac|iphone|ipad/i.test(ua);
  const isWin = /win/i.test(ua);
  return {
    isMac,
    isWin,
    mod: isMac ? '⌘' : 'Ctrl',
    modShift: isMac ? '⌘⇧' : 'Ctrl+Shift',
    modEnter: isMac ? '⌘↵' : 'Ctrl+Enter',
    zoomHint: isMac ? 'пинч или ⌘ + колесо' : 'Ctrl + колесо',
    zoomHintShort: isMac ? 'пинч' : 'Ctrl + колесо',
  };
}

const current = shortcutSet(UA);

export const IS_MAC = current.isMac;
export const IS_WIN = current.isWin;
/** Основной модификатор: ⌘ или Ctrl. */
export const MOD = current.mod;
/** Модификатор + Shift. */
export const MOD_SHIFT = current.modShift;
/** Модификатор + Enter. */
export const MOD_ENTER = current.modEnter;
/** Подсказка про зум таймлайна: на тачпаде Mac — пинч, на Windows — Ctrl+колесо. */
export const ZOOM_HINT = current.zoomHint;
export const ZOOM_HINT_SHORT = current.zoomHintShort;
