import type { Cast } from '../render/cast';
import type { World } from '../render/world';
import { creature } from '../game/casting';
import type { Skin, Warp } from '../render/character';
import type { Variant } from '../render/world';

/** Frozen frames for looking hard at one thing: ?still&who=Male_Adult_03&z=2.5&t=2&yaw=35&open=.5&warp=neck:.12&skin=blood:1,hood:1&mood=cry&speak=1&corr=burned&creature */
export async function still(w: World, cast: Cast, q: URLSearchParams) {
  const num = (k: string, d: number) => (q.has(k) ? Number(q.get(k)) : d), beast = q.has('creature'), who = q.get('who') ?? 'Male_Adult_03';
  const v = (q.get('corr') ?? 'residential') as Variant; if (v !== w.variant) { await w.loadVariant(v); while (!w.prepare(v)) { w.feeder.flush(); await new Promise((r) => setTimeout(r, 0)); } w.setVariant(v); }
  const s = w.state; s.door = num('open', 1); s.tube = num('on', 1); s.lamp = num('lamp', 1); s.window = num('win', 1); s.count = num('count', 3); w.floorText(`▼${q.get('floor') ?? '27'}`); w.look.x = num('yaw', 0) / 35; w.look.y = num('pitch', 0) / 15; Object.assign(w.cur, w.look); if (q.has('fov')) w.setFov(num('fov', 60));
  const c = creature(num('look', .5), q.get('gait') === 'run'), warp = Object.fromEntries((q.get('warp') ?? '').split(',').filter(Boolean).map((x) => { const [k, v] = x.split(':'); return [k, Number(v)]; })) as Warp;
  const sk = Object.fromEntries((q.get('skin') ?? '').split(',').filter(Boolean).map((x) => { const [k, v2] = x.split(':'); return [k, k === 'hood' ? [.055, .055, .06] : Number(v2)]; })) as Skin;
  const p = q.has('nobody') ? null : await cast.spawn(who, beast ? c.skin : { cloth: sk.hood ? [.42, .42, .42] : [1, 1, 1], seed: 7, ...sk });
  if (p) { p.bend(beast ? { ...c.warp, ...warp } : warp); if (beast) p.mood = c.mood; if (q.get('mood') === 'cry') p.mood = { browUp: .95, frown: .75, squint: .38, jawOpen: .10, stretch: .30 }; p.speak = num('speak', 0); const g = p.gait(q.get('gait') ?? (beast ? c.gait : who.startsWith('Male') ? 'bruised' : 'fWalk')); p.play(g.clip, num('speed', 1.3) / g.speed, .3); p.root.position.set(num('x', 0), 0, -num('z', 9)); p.root.rotation.y = num('turn', 0); }
  let t = num('t', 0); w.feeder.flush(); for (let i = 0; i < 40; i++) { t += 1 / 60; w.move(1 / 60, t); p?.update(1 / 60, t, w.cam.position, num('follow', .5)); } for (let i = 0; i < 3; i++) w.draw(1 / 60);
  return p;
}
