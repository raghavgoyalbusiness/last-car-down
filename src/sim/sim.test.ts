import { describe, expect, it } from 'vitest';
import { buildRun, dailySeed, HUMANS, longestStreak, readAt, SCARES, SHUT_TIME, STOPS, TELLS, WALK, type StopKind, type Tell } from './plan';
import { Sim, type Ending, type SimEvent } from './sim';

const SEEDS = Array.from({ length: 1500 }, (_, i) => i * 7919 + 1);
const DT = 1 / 60;
type Log = SimEvent & { at: number };
/** plays a whole run; `press` is asked every frame while the doors stand open */
function play(seed: number, press: (s: Sim) => boolean, monitor = false) {
  const s = new Sim(seed), log: Log[] = [];
  for (let i = 0; i < 60 * 60 * 20 && !s.ending; i++) for (const e of s.step(DT, { close: s.phase === 'open' && press(s), monitor })) log.push({ ...e, at: s.time });
  return { s, log };
}
const waiting = (s: Sim) => s.actors.some((a) => a.plan.kind === 'human' && (a.state === 'coming' || a.state === 'inside'));
/** closes `react` seconds after closing is the right thing to do. Lone walkers are judged once they are close enough to read. */
const careful = (react: number) => (s: Sim) => {
  if (waiting(s)) return false; const boarded = s.actors.some((a) => a.state === 'safe');
  if (boarded) return s.openFor >= lastSafe(s) + react;
  const foe = s.actors.find((a) => a.state === 'coming'); if (foe?.plan.tell) return foe.dist <= readAt(foe.plan.tell, foe.plan.subtlety) - react * WALK;
  return s.openFor >= react;
};
const lastSafe = (s: Sim) => Math.max(...s.actors.filter((a) => a.state === 'safe').map((a) => a.plan.delay + (a.plan.start + 0.6) / a.plan.speed));

describe('the plan', () => {
  const count = (k: readonly StopKind[], w: StopKind) => k.filter((x) => x === w).length;
  it('has 22 stops, the right mix and exactly 12 people to save, for every seed', () => {
    for (const seed of SEEDS) {
      const p = buildRun(seed), k = p.stops.map((s) => s.kind); expect(k).toHaveLength(STOPS);
      expect([count(k, 'human'), count(k, 'chase'), count(k, 'pair'), count(k, 'mixed'), count(k, 'mimic'), count(k, 'creature'), count(k, 'empty')]).toEqual([4, 5, 1, 1, 6, 3, 2]);
      expect(p.stops.flatMap((s) => s.actors).filter((a) => a.kind === 'human')).toHaveLength(HUMANS);
    }
  });
  it('opens with a lone human, makes stop 3 an easy mimic, and never repeats a type three times', () => {
    for (const seed of SEEDS) { const p = buildRun(seed); expect(p.stops[0]!.kind).toBe('human'); expect(p.stops[2]!.kind).toBe('mimic'); expect(p.stops[2]!.actors[0]!.subtlety).toBe(0); expect(longestStreak(p.stops.map((s) => s.kind))).toBeLessThanOrEqual(2); }
  });
  it('gives every mimic exactly one tell and nobody else any', () => {
    for (const seed of SEEDS) for (const a of buildRun(seed).stops.flatMap((s) => s.actors)) expect(!!a.tell).toBe(a.kind === 'mimic');
  });
  it('saves the subtle tells for later, uses no tell twice, and always puts one mimic on the monitor', () => {
    for (const seed of SEEDS) {
      const m = buildRun(seed).stops.flatMap((s) => s.actors.filter((a) => a.tell).map((a) => ({ t: a.tell!, k: s.difficulty, i: s.index })));
      expect(new Set(m.map((x) => x.t)).size).toBe(m.length); expect(m.filter((x) => x.t === 'monitor').length).toBe(1);
      expect(m.find((x) => x.t === 'monitor')!.i).toBeGreaterThanOrEqual(STOPS / 2);
      // the preferred tier, unless that run has already used every tell of it
      const used = (tier: string) => m.filter((y) => TELLS[y.t].tier === tier && y.t !== 'neck' && y.t !== 'monitor').length, full = { easy: 4, late: 3 } as Record<string, number>;
      for (const x of m) if (x.i !== 2 && x.t !== 'monitor') { const want = x.k < 0.45 ? 'easy' : 'late'; if (TELLS[x.t].tier !== want) expect(used(want)).toBe(full[want]); }
      for (const x of m) expect(readAt(x.t, x.k)).toBeGreaterThanOrEqual(2.5);
    }
    const seen = new Set<Tell>(); for (const seed of SEEDS) for (const s of buildRun(seed).stops) for (const a of s.actors) if (a.tell) seen.add(a.tell);
    expect([...seen].sort()).toEqual(Object.keys(TELLS).sort());
  });
  it('lays out the corridors: plain at the top, one burned stretch, water at the bottom', () => {
    for (const seed of SEEDS) {
      const c = buildRun(seed).stops.map((s) => s.corridor), at = (v: string) => c.flatMap((x, i) => (x === v ? [i] : []));
      expect(c.slice(0, 5).every((x) => x === 'residential')).toBe(true); expect(at('flooded')).toEqual([18, 19, 20, 21]);
      const b = at('burned'); expect(b.length).toBe(4); expect(b[3]! - b[0]!).toBe(3); expect(at('laundry').length).toBe(3);
    }
  });
  it('allows at most three loud scares, never two within three stops, and hushes the car before subtle mimics', () => {
    for (const seed of SEEDS) {
      const st = buildRun(seed).stops, loud = st.filter((s) => s.scare).map((s) => s.index); expect(loud.length).toBeLessThanOrEqual(SCARES); expect(loud.length).toBeGreaterThanOrEqual(2);
      for (let i = 1; i < loud.length; i++) expect(loud[i]! - loud[i - 1]!).toBeGreaterThanOrEqual(3);
      for (const s of st) expect(!!s.hush).toBe(s.actors.some((a) => a.tell && TELLS[a.tell].tier === 'late'));
    }
  });
  it('always goes down, between floor 29 and floor 2, taking 2 to 4 seconds a time', () => {
    for (const seed of SEEDS) { const p = buildRun(seed); p.stops.forEach((s, i) => { if (i) expect(s.floor).toBeLessThan(p.stops[i - 1]!.floor); expect(s.floor).toBeGreaterThanOrEqual(2); expect(s.floor).toBeLessThan(30); expect(s.descend).toBeGreaterThanOrEqual(2); expect(s.descend).toBeLessThanOrEqual(4); }); }
  });
  it('tightens the chase from a 1.3 s window to a 0.6 s window', () => {
    for (const seed of SEEDS) { const g = buildRun(seed).stops.filter((s) => s.gap).map((s) => s.gap! - SHUT_TIME); g.forEach((w, i) => { expect(w).toBeGreaterThanOrEqual(0.6 - 1e-9); expect(w).toBeLessThanOrEqual(1.3 + 1e-9); if (i) expect(w).toBeLessThan(g[i - 1]!); }); }
  });
  it('is the same every time for the same seed, and different for different seeds', () => {
    expect(buildRun(42)).toEqual(buildRun(42)); expect(buildRun(42)).not.toEqual(buildRun(43));
    expect(dailySeed(new Date('2026-12-22T23:59:00Z'))).toBe(20261222);
  });
});

describe('a run', () => {
  it('can be won with all 12 saved on every seed, even with half a second of reaction time', () => {
    for (const seed of SEEDS.slice(0, 500)) { const { s } = play(seed, careful(0.5)); expect([seed, s.saved, s.abandoned, s.ending]).toEqual([seed, 12, 0, 'blind']); }
  });
  it('puts the pursuer on the line exactly `gap` seconds after the runner is safe', () => {
    for (const seed of SEEDS.slice(0, 60)) for (const stop of buildRun(seed).stops.filter((x) => x.kind === 'chase')) {
      const { log } = play(seed, (x) => x.index !== stop.index && careful(0.3)(x)); const safe = log.filter((e) => e.type === 'aboard').at(-1)!, hit = log.find((e) => e.type === 'caught')!;
      expect(hit.at - safe.at).toBeGreaterThan(stop.gap! - 0.03); expect(hit.at - safe.at).toBeLessThan(stop.gap! + 0.03);
    }
  });
  it('lasts four to five minutes at a normal pace', () => { for (const seed of SEEDS.slice(0, 200)) { const { s } = play(seed, careful(0.5)); expect(s.time).toBeGreaterThan(240); expect(s.time).toBeLessThan(300); } });
  it('reaches every ending', () => {
    const got: Record<string, Ending | null> = {
      gotIn: play(1, () => false).s.ending, alone: play(1, (s) => s.openFor > 0.2).s.ending, blind: play(1, careful(0.3)).s.ending, everyone: play(1, careful(0.3), true).s.ending,
      some: play(1, (s) => (s.index === 0 ? s.openFor > 1 : careful(0.3)(s))).s.ending,
    };
    for (const k in got) expect(got[k]).toBe(k);
  });
});

describe('the doors', () => {
  it('never close by themselves', () => { const s = new Sim(3); let t = 0; while (s.phase !== 'open') s.step(DT); while (t < 11) { s.step(DT); t += DT; expect(s.door).toBe(1); } });
  it('cannot be stopped once they are closing, and take 0.9 s', () => {
    const s = new Sim(3); while (s.phase !== 'open') s.step(DT); s.step(DT, { close: true }); const phase = () => s.phase as string; expect(phase()).toBe('closing'); let n = 1; while (phase() === 'closing') { s.step(DT, { close: true }); n++; } expect(s.door).toBe(0); expect(n * DT).toBeGreaterThan(0.87); expect(n * DT).toBeLessThan(0.95);
  });
  it('ignore the button while moving between floors', () => { const s = new Sim(3); for (let i = 0; i < 60; i++) s.step(DT, { close: true }); expect(s.phase).toBe('descend'); });
  it('leave a human behind without ending the run', () => {
    const s = new Sim(3), ev: SimEvent[] = []; while (s.phase !== 'open') s.step(DT); ev.push(...s.step(DT, { close: true })); while (s.index === 0) ev.push(...s.step(DT));
    expect(ev.some((e) => e.type === 'left')).toBe(true); expect([s.saved, s.abandoned, s.ending]).toEqual([0, 1, null]);
  });
  it('end the run if something crosses while they are still closing', () => {
    const { s, log } = play(11, (x) => { const foe = x.actors.find((a) => a.plan.kind !== 'human' && a.state === 'coming'); return foe ? foe.dist / foe.plan.speed < 0.5 : careful(0.3)(x); });
    expect(s.ending).toBe('gotIn'); expect(log.findIndex((e) => e.type === 'caught')).toBeGreaterThan(log.findLastIndex((e) => e.type === 'close'));
  });
});

describe('waiting', () => {
  it('in front of an empty corridor for 12 s brings something, and it can still be shut out', () => {
    const seed = SEEDS.find((x) => buildRun(x).stops[5]!.kind === 'empty')!; const s = new Sim(seed); let from = 0, came = 0;
    while (!s.ending && s.index < 6) { const idle = s.index === 5 && s.phase === 'open'; for (const e of s.step(DT, { close: idle ? came > 0 && s.time - came > 1 : s.phase === 'open' && careful(0.3)(s) })) { if (e.type === 'open') from = s.time; if (e.type === 'arrive') came = s.time; } }
    expect(came - from).toBeGreaterThan(11.9); expect(came - from).toBeLessThan(12.1); expect(s.ending).toBeNull(); expect(s.index).toBe(6);
  });
});

it('does not depend on frame rate', () => {
  const run = (dt: number) => { const s = new Sim(77), out: string[] = []; let n = 0; while (!s.ending && n++ < 1e6) for (const e of s.step(dt, { close: s.phase === 'open' && s.openFor > 1 })) out.push(e.type); return [out.join(), s.saved, s.abandoned, s.ending]; };
  expect(run(1 / 30)).toEqual(run(1 / 120));
});
