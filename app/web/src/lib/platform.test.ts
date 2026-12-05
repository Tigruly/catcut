import { describe, expect, it } from 'vitest';

import { shortcutSet } from './platform';

describe('platform shortcuts', () => {
  it('macOS показывает ⌘ и пинч', () => {
    const mac = shortcutSet('MacIntel');
    expect(mac.isMac).toBe(true);
    expect(mac.mod).toBe('⌘');
    expect(mac.modShift).toBe('⌘⇧');
    expect(mac.zoomHint).toContain('пинч');
  });

  it('Windows показывает Ctrl и колесо', () => {
    const win = shortcutSet('Win32');
    expect(win.isWin).toBe(true);
    expect(win.isMac).toBe(false);
    expect(win.mod).toBe('Ctrl');
    expect(win.modShift).toBe('Ctrl+Shift');
    expect(win.modEnter).toBe('Ctrl+Enter');
    expect(win.zoomHint).toBe('Ctrl + колесо');
  });
});
