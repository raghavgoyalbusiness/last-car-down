/** What a run contains. Pure and seeded: the same seed always gives the same 22 stops. */

export const OPEN_TIME = 1.1, SHUT_TIME = 0.9, WALK = 1.3, RUN = 4.2, START = 9, STOPS = 22, HUMANS = 12, TOP_FLOOR = 30;
/** a person counts as safe this far past the door line, metres */
export const SAFE = 0.6;
/** seconds of doing nothing in front of an empty corridor before something comes */
export const IDLE_LIMIT = 12;

export type StopKind = 'human' | 'chase' | 'pair' | 'mixed' | 'mimic' | 'creature' | 'empty';
export type ActorKind = 'human' | 'mimic' | 'creature';
/** Each mimic has exactly one. Easy tells show from across the corridor; late ones only up close, or only on the monitor. */
export type Tell = 'neck' | 'jaw' | 'joints' | 'stutter' | 'headlock' | 'eyes' | 'shadow' | 'still' | 'monitor';
/** how close (metres) it is before a careful player can be sure, at subtlety 0 and 1 */
export const TELLS: Record<Tell, { early: number; late: number; tier: 'easy' | 'late' }> = {
  neck: { early: 6, late: 3, tier: 'easy' }, jaw: { early: 6, late: 2.5, tier: 'easy' }, joints: { early: 6, late: 3, tier: 'easy' }, stutter: { early: 6, late: 3.5, tier: 'easy' }, headlock: { early: 5.5, late: 3, tier: 'easy' },
  eyes: { early: 3, late: 2.5, tier: 'late' }, shadow: { early: 4, late: 2.5, tier: 'late' }, still: { early: 3.5, late: 2.5, tier: 'late' }, monitor: { early: 7, late: 6, tier: 'late' },
};
export const readAt = (t: Tell, subtlety: number) => TELLS[t].early + (TELLS[t].late - TELLS[t].early) * subtlety;
/** the four corridors built from the one kit */
export type Corridor = 'residential' | 'laundry' | 'flooded' | 'burned';
/** at most this many loud scares in one run */
export const SCARES = 3;

export interface ActorPlan {
  kind: ActorKind;
  /** metres from the door line at the moment the doors finish opening */
  start: number; speed: number;
  /** seconds after the doors are open before it moves */
  delay: number;
  /** sideways offset, metres */
  lane: number;
  tell?: Tell;
  /** 0 blatant .. 1 barely there */
  subtlety: number;
  /** picks a face, a walk and a manner; the renderer decides what it means */
  look: number;
}
export interface StopPlan {
  index: number; floor: number; kind: StopKind; difficulty: number; descend: number; actors: ActorPlan[]; corridor: Corridor;
  /** seconds between the last human being safe and the pursuer reaching the line */ gap?: number;
  /** one of the run's few loud moments */ scare?: boolean;
  /** the car goes quiet on the way down: something subtle is waiting */ hush?: boolean;
}
export interface RunPlan { seed: number; stops: StopPlan[]; lobbyDescend: number }

export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
/** one seed per calendar day, the same for everyone */
export const dailySeed = (d: Date) => d.getUTCFullYear() * 10000 + (d.getUTCMonth() + 1) * 100 + d.getUTCDate();

const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
function shuffle<T>(a: T[], r: () => number) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j]!, a[i]!]; } return a; }
export const longestStreak = (k: readonly StopKind[]) => { let best = 0, run = 0; k.forEach((v, i) => { run = i && k[i - 1] === v ? run + 1 : 1; best = Math.max(best, run); }); return best; };

function order(r: () => number): StopKind[] {
  const rest: StopKind[] = [...Array<StopKind>(3).fill('human'), ...Array<StopKind>(5).fill('chase'), 'pair', 'mixed', ...Array<StopKind>(5).fill('mimic'), ...Array<StopKind>(3).fill('creature'), 'empty', 'empty'];
  for (;;) {
    const s = shuffle([...rest], r), k: StopKind[] = ['human', s[0]!, 'mimic', ...s.slice(1)];
    // the first three stops teach the rules, so nothing sprints before stop 4 and the mixed stop waits for the back half
    if (k[1] === 'chase' || k[1] === 'empty' || k[1] === 'mixed' || k.indexOf('mixed') < 10 || k.indexOf('pair') < 4 || k[STOPS - 1] === 'empty') continue;
    if (longestStreak(k) <= 2) return k;
  }
}

/** plain floors at the top, a run of burned-out floors somewhere in the middle, and the water collected at the bottom */
function corridors(r: () => number): Corridor[] {
  const R: Corridor = 'residential', blocks: Corridor[][] = [['burned', 'burned', 'burned', 'burned'], ['laundry', 'laundry'], ['laundry'], [R, R, R], [R, R, R]];
  let b: Corridor[][]; do b = shuffle([...blocks], r); while (b[0]![0] === R);
  return [R, R, R, R, R, ...b.flat(), 'flooded', 'flooded', 'flooded', 'flooded'];
}
/** mimics from the first half get tells you can see from far off; later ones need a close look or the monitor. No tell twice. */
function tellsFor(kinds: StopKind[], r: () => number): Map<number, Tell> {
  const all = Object.keys(TELLS) as Tell[], easy = shuffle(all.filter((t) => TELLS[t].tier === 'easy' && t !== 'neck'), r), late = shuffle(all.filter((t) => TELLS[t].tier === 'late' && t !== 'monitor'), r);
  const at = kinds.flatMap((k, i) => (k === 'mimic' || k === 'mixed' ? [i] : [])), out = new Map<number, Tell>([[2, 'neck']]);
  // the monitor gets one mimic of its own, in the back half
  const back = at.filter((i) => i >= STOPS / 2 && kinds[i] === 'mimic'); out.set(back[Math.floor(r() * back.length)] ?? at[at.length - 1]!, 'monitor');
  for (const i of at) if (!out.has(i)) { const k = i / (STOPS - 1), pool = k < 0.45 ? easy : late; out.set(i, (pool.length ? pool : pool === easy ? late : easy).pop() ?? 'jaw'); }
  return out;
}

export function buildRun(seed: number): RunPlan {
  const r = rng(seed), kinds = order(r), corr = corridors(r), tellAt = tellsFor(kinds, r);
  const floors = shuffle(Array.from({ length: TOP_FLOOR - 3 }, (_, i) => i + 2), r).slice(0, STOPS - 1).sort((a, b) => b - a); floors.unshift(TOP_FLOOR - 1);
  const stops = kinds.map((kind, index): StopPlan => {
    const difficulty = index / (STOPS - 1), floor = floors[index]!, drop = (index ? floors[index - 1]! : TOP_FLOOR) - floor;
    const who = (k: ActorKind, o: Partial<ActorPlan> = {}): ActorPlan => ({ kind: k, start: START, speed: WALK, delay: 0, lane: (r() - 0.5) * 0.3, subtlety: difficulty, look: r(), ...o });
    const stop: StopPlan = { index, floor, kind, difficulty, descend: Math.min(4, 2.8 + 0.6 * (drop - 1)), actors: [], corridor: corr[index]! };
    const gap = lerp(2.2, 1.5, difficulty), side = r() < 0.5 ? -1 : 1;
    switch (kind) {
      case 'human': stop.actors = [who('human')]; break;
      case 'mimic': stop.actors = [who('mimic', { tell: tellAt.get(index)!, subtlety: index === 2 ? 0 : difficulty })]; break;
      case 'creature': stop.actors = [who('creature', { start: 13, speed: lerp(2.2, 3.6, difficulty) })]; break;
      case 'pair': stop.actors = [who('human', { lane: -0.32 }), who('human', { lane: 0.32, start: START + 0.7 })]; break;
      case 'chase': {
        const start = 14.5, speed = 4.9; stop.gap = gap;
        stop.actors = [who('human', { speed: RUN, lane: side * 0.3 }), who('creature', { start, speed, lane: side * -0.24, delay: (START + SAFE) / RUN + gap - start / speed })]; break;
      }
      case 'mixed': stop.gap = gap; stop.actors = [who('human', { lane: side * 0.36 }), who('mimic', { start: START + SAFE + WALK * gap, lane: side * -0.36, tell: tellAt.get(index)! })]; break;
      case 'empty': break;
    }
    const t = stop.actors.find((a) => a.tell)?.tell; if (t && TELLS[t].tier === 'late') stop.hush = true;
    return stop;
  });
  // the loud moments: things that charge, spread through the back two thirds, never two close together
  const loud = shuffle(stops.filter((s) => s.index >= 5 && (s.kind === 'creature' || s.kind === 'chase')), r), picked: number[] = [];
  for (const s of loud) if (picked.length < SCARES && picked.every((i) => Math.abs(i - s.index) >= 3)) { picked.push(s.index); s.scare = true; }
  return { seed, stops, lobbyDescend: 4 };
}
