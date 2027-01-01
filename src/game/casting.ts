import type { ActorPlan, RunPlan, Tell } from '../sim/plan';
import { rng } from '../sim/plan';
import type { Skin, Warp } from '../render/character';
import { FACES } from '../render/cast';

/** Turns the rules' plan into who actually walks out of the dark: a face, a gait, a manner and, for mimics, what is wrong. */
export type Quirk = 'none' | 'limp' | 'blood' | 'cry' | 'hood' | 'away';
export interface Role {
  face: string; gait: string; mood: Record<string, number>; follow: number; skin: Skin; warp: Warp;
  /** how a frightened person looks wrong without being wrong: humans and mimics both get these */ quirk: Quirk;
  /** says something on the way to the doors */ speaks: boolean; female: boolean;
}
const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
const CLOTH: [number, number, number][] = [[1, 1, 1], [.78, .86, 1.05], [1.02, .86, .74], [.70, .74, .70], [.92, .92, .80], [.62, .60, .66]];
const MOODS: Record<string, number>[] = [
  { browUp: .55, frown: .45, squint: .12, jawOpen: .05, stretch: .10 }, { browUp: .85, frown: .70, squint: .35, jawOpen: .16, stretch: .35 },
  { browDown: .35, frown: .30, squint: .25, jawOpen: .02 }, { browUp: .40, wide: .45, jawOpen: .12, stretch: .20 },
];
/** the one primary thing wrong with each mimic, scaled by subtlety (0 blatant .. 1 barely there) */
const TELL: Record<Tell, (s: number, r: () => number) => { warp?: Warp; skin?: Skin; follow?: number; speaks?: boolean }> = {
  neck: (s) => ({ warp: { neck: lerp(.105, .05, s) } }),
  jaw: (s, r) => (r() < .5 ? { warp: { jaw: lerp(1.9, 1.15, s) } } : { warp: { jawSide: (r() < .5 ? -1 : 1) * lerp(.03, .016, s), jaw: .3 } }),
  joints: (s) => ({ warp: { joints: lerp(1, .78, s) } }),
  stutter: (s) => ({ warp: { fps: lerp(8, 11, s) } }),
  headlock: (s) => ({ warp: { headlock: lerp(.17, .10, s) }, follow: 1 }),
  eyes: () => ({ warp: { noBlink: true }, skin: { matteEyes: true } }),
  shadow: () => ({ skin: { noShadow: true } }),
  still: () => ({ warp: { still: true }, speaks: true }),
  monitor: () => ({ skin: { unseen: true } }),
};
const HOODS: [number, number, number][] = [[.055, .055, .06], [.10, .09, .075], [.13, .05, .045], [.045, .065, .09]];
const CRY = { browUp: .95, frown: .75, squint: .38, jawOpen: .10, stretch: .30 };
/** what can go with each tell without hiding it */
const CLASH: Partial<Record<Tell, Quirk[]>> = { neck: ['hood'], headlock: ['away'], eyes: ['cry', 'away'], still: ['cry', 'away'], jaw: ['away'] };
export const creature = (look: number, run: boolean): Omit<Role, 'face'> => ({ gait: run ? 'run' : 'limp', mood: { browDown: 1, wide: 1, stretch: .8 }, follow: 1, skin: { tint: [.84, .97, 1.02], cloth: [.26, .24, .25], wet: 1, blackEyes: true }, warp: { neck: .07, arm: .26 + look * .08, leg: .10, hunch: .55, jaw: 2.3 }, quirk: 'none', speaks: false, female: false });

/** one role per actor, in plan order, so a seed always meets the same people */
export function castRun(plan: RunPlan): Role[][] {
  const r = rng(plan.seed ^ 0x5eed), order: string[] = []; let last = '';
  const nextFace = () => { if (!order.length) { const f = FACES.map((x) => x.id); for (let i = f.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [f[i], f[j]] = [f[j]!, f[i]!]; } order.push(...f); if (order.at(-1) === last && order.length > 1) order.unshift(order.pop()!); } return (last = order.pop()!); };
  const role = (a: ActorPlan): Role => {
    const face = nextFace(); if (a.kind === 'creature') return { face, ...creature(a.look, a.speed > 2.8) };
    const f = FACES.find((x) => x.id === face)!.sex === 'f', run = a.speed > 2.5, gaits = run ? [f ? 'fRun' : 'run', f ? 'fRunHurt' : 'runHurt'] : f ? ['fWalk', 'limp', 'fWalk', 'fStagger'] : ['walk', 'bruised', 'limp', 'walkSlow', 'stagger'];
    const t = a.tell ? TELL[a.tell](a.subtlety, r) : {}, banned = (a.tell && CLASH[a.tell]) || [];
    const role: Role = { face, gait: gaits[Math.floor(a.look * gaits.length)]!, mood: { ...MOODS[Math.floor(r() * MOODS.length)]! }, follow: t.follow ?? lerp(.15, .6, r()), skin: { cloth: CLOTH[Math.floor(r() * CLOTH.length)]!, seed: 1 + r() * 50, ...t.skin }, warp: { ...t.warp }, quirk: 'none', speaks: t.speaks ?? r() < .45, female: f };
    // humans and mimics alike: a quarter look perfectly ordinary, the rest are hurt, hiding or in pieces
    const roll = r(), q: Quirk = run ? (roll < .5 ? 'none' : roll < .8 ? 'blood' : 'hood') : roll < .25 ? 'none' : roll < .45 ? 'blood' : roll < .62 ? 'cry' : roll < .78 ? 'hood' : roll < .92 ? 'away' : 'limp';
    if (!banned.includes(q)) {
      role.quirk = q;
      if (q === 'blood') role.skin.blood = lerp(.7, 1, r());
      if (q === 'cry') { role.mood = { ...CRY }; role.skin.tears = 1; role.warp.sob = lerp(.6, 1, r()); role.speaks = r() < .7; }
      // a hood belongs to a dark coat, so the clothes go dark with it (a bright blouse under a black hood read as a nun's habit)
      if (q === 'hood') { role.skin.hood = HOODS[Math.floor(r() * HOODS.length)]!; role.skin.cloth = role.skin.cloth!.map((v) => v * .42) as [number, number, number]; }
      if (q === 'away') { role.warp.away = (r() < .5 ? -1 : 1) * lerp(.95, 1.25, r()); role.speaks = false; }
      if (q === 'limp' && !run) role.gait = 'limp';
    }
    return role;
  };
  return plan.stops.map((s) => s.actors.map(role));
}
