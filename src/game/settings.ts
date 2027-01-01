/** the player's choices, kept in this browser */
export type QualityChoice = 'auto' | 0 | 1 | 2 | 3;
export interface Settings { volume: number; captions: boolean; reducedScares: boolean; reducedFlashing: boolean; quality: QualityChoice; warned: boolean }

const KEY = 'last-car-down.settings.v1';
export const DEFAULTS: Settings = { volume: .8, captions: true, reducedScares: false, reducedFlashing: false, quality: 'auto', warned: false };

export function loadSettings(): Settings {
  try {
    const s = { ...DEFAULTS, ...(JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Settings>) };
    s.volume = Math.min(1, Math.max(0, Number(s.volume) || 0)); if (!['auto', 0, 1, 2, 3].includes(s.quality)) s.quality = 'auto'; return s;
  } catch { return { ...DEFAULTS }; }
}
export function saveSettings(s: Settings) { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* private mode: the choices last until the tab closes */ } }

/** the best result for each seed, so the daily ride has something to beat */
const BEST = 'last-car-down.best.v1';
export function best(seed: number): number | null { try { const v = (JSON.parse(localStorage.getItem(BEST) ?? '{}') as Record<string, number>)[seed]; return typeof v === 'number' ? v : null; } catch { return null; } }
export function recordBest(seed: number, saved: number) {
  try { const all = JSON.parse(localStorage.getItem(BEST) ?? '{}') as Record<string, number>; if ((all[seed] ?? -1) >= saved) return false; all[seed] = saved; localStorage.setItem(BEST, JSON.stringify(all)); return true; } catch { return false; }
}
