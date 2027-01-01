import * as THREE from 'three';
import type { Cast, Person } from '../render/cast';
import type { World } from '../render/world';
import { rng } from '../sim/plan';
import { Sim, type Actor, type Input, type SimEvent } from '../sim/sim';
import { castRun, creature, type Role } from './casting';
import type { Soundscape, Walker } from '../audio/soundscape';

const { smoothstep, lerp } = THREE.MathUtils;
/** where people stand once aboard: x, z. The first few sit at the edges of what you see; the way to the button and the monitor stays clear. */
const SLOTS: [number, number][] = [[-1.02, .46], [1.04, 1.34], [-1.02, .98], [-.98, 1.55], [.92, 1.95], [-.55, 2.1], [.36, 2.2], [-1.0, 2.15], [1.0, 2.5], [-.1, 2.62], [-.62, 2.65], [.55, 2.68]];
interface Rider { p: Person; path: THREE.Vector2[]; v: number; face: number; settled: boolean; glance: number }
interface Mood { tube: number; dying: number; window: number }

/** Reads the simulation every frame and moves the picture to match. Holds no rules of its own. */
export class Director {
  sim: Sim; private roles: Role[][]; private who = new Map<number, Person>(); private next: Promise<Person[]> | null = null; private ready: Person[] | null = null; private staged = -1;
  private riders: Rider[] = []; private free = SLOTS.map((_, i) => i); private t = 0; private shown = 30; private pound = 0; private mood: Mood = { tube: 1, dying: 0, window: 1 }; private beat = 0;
  /** everything the player should hear or read; sound hooks on to this in the next stage */
  onEvent: (e: SimEvent) => void = () => {};
  /** what the player hears; null until sound is switched on */
  sound: Soundscape | null = null;
  /** reducedFlashing: the dying tubes sag and recover instead of strobing, and the lamp does not stutter when the lights cut */
  opts = { reducedFlashing: false };
  private walkers: Walker[] = []; private v3 = new THREE.Vector3(); private v4 = new THREE.Vector3();
  constructor(private w: World, private cast: Cast, seed: number) { this.sim = new Sim(seed); this.roles = castRun(this.sim.plan); this.w.state.count = 0; this.w.floorText('▼30'); this.stage(0); }

  get aboard() { return this.riders.length; }
  /** resolves once the first floor's people are built and their shaders compiled */
  async firstReady() { await this.next; }
  /** every visible part, hidden, to be shown again a part per frame (see frame) */
  private static hide(p: Person) { const parts: THREE.Object3D[] = []; p.root.traverse((o) => { if ((o as THREE.Mesh).isMesh && o.visible) { o.visible = false; parts.push(o); } }); p.root.userData.prime = parts; }
  /** behind the loading screen: show everyone's parts at once, for the one frame that builds what is left */
  primeNow() { for (const p of this.ready ?? []) { for (const o of (p.root.userData.prime as THREE.Object3D[] | undefined) ?? []) o.visible = true; p.root.userData.prime = []; } }
  /** who is waiting at the first stop, so their voices can be fetched first */
  firstFaces() { return (this.roles[0] ?? []).map((r) => r.face); }
  dispose() { for (const p of [...this.who.values(), ...this.riders.map((r) => r.p), ...(this.ready ?? [])]) this.cast.remove(p); this.who.clear(); this.riders = []; this.ready = null; this.staged = -2; }

  /** build the next floor's people while the doors are shut, and start fetching the ones after */
  private stage(i: number) {
    const roles = this.roles[i]; this.staged = i; this.ready = null;
    // the corridor for this stop and the one after start downloading now; the GPU work waits for the descent
    for (const k of [i, i + 1]) { const c = this.sim.plan.stops[k]?.corridor; if (c) void this.w.loadVariant(c); }
    if (!roles) { this.ready = []; return; }
    this.next = Promise.all(roles.map((r) => this.make(r))); void this.next.then((p) => { if (this.staged === i) this.ready = p; else p.forEach((x) => this.cast.remove(x)); });
    for (const r of this.roles[i + 1] ?? []) void this.cast.load(r.face);
  }
  private async make(r: Role) { const p = await this.cast.spawn(r.face, r.skin); p.root.userData.off = true; Director.hide(p); p.mood = r.mood; p.bend(r.warp); p.root.userData.follow = r.follow; const g = p.gait(r.gait); p.root.userData.pace = g.speed; p.play(g.clip, 1, Math.random() * g.clip.duration); p.root.position.set(0, 0, -14);
    await this.w.warm(p.root); return p; }   // hidden until the GPU has their shaders: a first draw would build them on the spot

  frame(dt: number, input: Input) {
    this.t += dt; const { sim, w } = this;
    // pictures go to the GPU a slice at a time, as much as fits each frame, all while the doors are shut (see feeder.ts)
    this.beat++; if (sim.phase === 'descend' || sim.phase === 'ding') { this.cast.upload(); w.finishPrograms(); }
    // the next corridor is finished a piece at a time on the frames between texture uploads, and swapped in behind the shut doors
    const want = sim.stop?.corridor, shut = sim.phase === 'descend' || sim.phase === 'ding';
    if (want && shut && w.variant !== want && this.beat % 4 === 2 && w.prepare(want)) w.setVariant(want);
    // never open the doors on someone, or somewhere, that has not finished loading
    // on a slow connection the next floor may not be ready when the descent would end: the car keeps going down until it is, so the
    // wait is a longer ride, not a silent pause after the bell. (ding is held as well, for anything that slips through)
    const notReady = !!sim.stop && (!this.ready || w.feeder.pending > 0 || this.ready.some((p) => p.root.userData.prime?.length) || (!!want && w.variant !== want));
    const hold = notReady && (sim.phase === 'ding' || (sim.phase === 'descend' && sim.t + dt >= sim.stop!.descend));
    if (!hold) for (const e of sim.step(dt, input)) { this.handle(e); this.sound?.event(e, sim, this.ears()); this.onEvent(e); }
    this.place(dt); this.ride(dt); this.instruments(dt); this.lights(); w.move(dt, this.t);
    this.sound?.frame(dt, sim, this.ears(), this.walkers, this.riders.map((r) => ({ x: r.p.root.position.x, y: 1.45, z: r.p.root.position.z })));
  }

  private handle(e: SimEvent) {
    const { sim, w } = this;
    switch (e.type) {
      case 'depart': if (sim.index > 0) { for (const [id, p] of this.who) if (!this.riders.some((r) => r.p === p)) { this.cast.remove(p); this.who.delete(id); } this.who.clear(); this.stage(sim.index); } break;
      case 'opening': w.feedLabel(`CAM ${1 + (sim.stop!.floor % 4)} · ${sim.stop!.floor}F`); sim.actors.forEach((a, i) => { const p = this.ready?.[i]; if (p) this.who.set(a.id, p); }); this.ready = null; break;
      case 'shut': { const f = this.sim.plan.stops[sim.index + 1]?.floor; if (f) { w.sign(String(f)); const r = rng(sim.plan.seed * 31 + f), d = (sim.index + 1) / 21; const roll = r(); this.mood = { tube: roll < .25 + .25 * d ? .35 : 1, dying: r() < .35 + .4 * d ? 1 : .35, window: [1, .5, .08][Math.floor(r() * 3)]! }; } break; }
      case 'aboard': { const p = this.who.get(e.id); if (p) this.seat(p, sim.actors.find((a) => a.id === e.id)!); break; }
      case 'left': this.pound = 3.6; break;
      case 'arrive': { const a = sim.actors.find((x) => x.id === e.id)!; void this.make({ face: 'Male_Adult_20', ...creature(.5, true) }).then((p) => { if (sim.actors.includes(a)) this.who.set(a.id, p); else this.cast.remove(p); }); break; }
      case 'caught': for (const r of this.riders) r.p.frozen = true; break;
    }
  }

  private seat(p: Person, a: Actor) {
    // step aside on the side they came in on, so they never stand between you and what is behind them
    const at = Math.max(0, this.free.findIndex((i) => Math.sign(SLOTS[i]![0]) === Math.sign(a.plan.lane || -1))), slot = SLOTS[this.free.splice(at, 1)[0] ?? 0]!, side = Math.sign(slot[0]), path = slot[1] < 1.2 ? [] : [new THREE.Vector2(side * .74, .95), new THREE.Vector2(side * .70, 1.45)]; path.push(new THREE.Vector2(slot[0], slot[1]));
    this.riders.push({ p, path, v: a.plan.speed, face: Math.PI + (Math.random() - .5) * .7, settled: false, glance: 1 + Math.random() * 3 }); p.root.traverse((o) => { o.castShadow = false; });
  }

  /** where the car's ears are and what they can hear through */
  private ears() { const c = this.w.cam; return { cam: { position: c.position, forward: c.getWorldDirection(this.v3), up: this.v4.set(0, 1, 0).applyQuaternion(c.quaternion) }, state: this.w.state, corridor: this.w.variant }; }
  private place(dt: number) {
    const { sim, w } = this; this.walkers = [];
    for (const a of sim.actors) {
      const p = this.who.get(a.id); if (!p || a.state === 'safe') continue; const u = p.root.userData; u.off = false;
      if (a.state === 'attacker') { this.reveal(p, dt); continue; }
      const moving = a.state === 'coming' || a.state === 'inside'; if (!moving && !u.stopped) { u.stopped = true; const g = p.gait('nervous'); p.play(g.clip, 1, 3, .3); }
      const waitingToRun = sim.openFor < a.t0 + a.plan.delay && a.plan.delay > 0; p.root.position.set(a.plan.lane * smoothstep(Math.abs(a.dist), 0, 1.5), 0, -a.dist); u.off = waitingToRun; if (moving) p.pace(a.plan.speed / u.pace);
      p.update(dt, this.t + a.id, w.cam.position, u.follow);
      const pos = p.root.position; this.walkers.push({ a, role: this.roles[sim.index]?.[sim.actors.indexOf(a)] ?? null, pos, head: { x: pos.x, y: p.headY() + .08, z: pos.z }, plants: dt > 0 ? p.plants() : [], off: !!u.off, setSpeak: (v) => (p.speak = v) });
    }
    // people already built for the next floor are drawn behind the shut doors, so their first real frame is not their first frame. Only
    // once their pictures are all on the GPU (else three would send the rest whole), and a part per frame: each part's first draw
    // sends its geometry and links its shaders, which together would be one long frame
    if (this.ready) for (const p of this.ready) {
      const u = p.root.userData as { off?: boolean; prime?: THREE.Object3D[] }; u.off = !((sim.phase === 'descend' || sim.phase === 'ding') && w.feeder.pending === 0);
      if (!u.off && u.prime?.length) u.prime.shift()!.visible = true; p.update(dt, this.t, w.cam.position, .5);
    }
  }

  private ride(dt: number) {
    for (const r of this.riders) {
      const { p } = r, pos = p.root.position, goal = r.path[0];
      if (goal && !p.frozen) {
        const dx = goal.x - pos.x, dz = goal.y - pos.z, d = Math.hypot(dx, dz), last = r.path.length === 1, want = last ? Math.min(1.15, .25 + d * 1.6) : 1.25; r.v += (want - r.v) * (1 - Math.exp(-dt * 5));
        const m = Math.min(d, r.v * dt); pos.x += (dx / (d || 1)) * m; pos.z += (dz / (d || 1)) * m; p.pace(Math.max(.35, r.v / p.root.userData.pace)); this.turn(p.root, last && d < .35 ? r.face : Math.atan2(dx, dz), dt, 6);
        if (d < (last ? .03 : .14)) r.path.shift();
      } else if (!p.frozen) { if (!r.settled) { r.settled = true; const g = p.gait(Math.random() < .5 ? 'nervous' : 'breathe'); p.play(g.clip, .9 + Math.random() * .25, Math.random() * g.clip.duration, .5); } this.turn(p.root, r.face, dt, 4); }
      r.glance -= dt; if (r.glance < -2.2) r.glance = 3 + Math.random() * 7; const at = r.glance < 0 ? this.w.cam.position : this.ahead.set(pos.x * .4, 1.5, -2); p.update(dt, this.t + r.face * 9, at, p.frozen ? 0 : .55);
    }
  }
  private ahead = new THREE.Vector3(); private head = new THREE.Vector3();
  private turn(o: THREE.Object3D, to: number, dt: number, rate: number) { let d = (to - o.rotation.y) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; o.rotation.y += d * (1 - Math.exp(-dt * rate)); }

  /** the lights go, the counter counts one more, and somebody in here slowly turns round */
  private reveal(p: Person, dt: number) {
    const t = this.sim.t, u = p.root.userData; u.off = t < 2.1; if (!u.caught) { u.caught = true; p.faceYou(); const g = p.gait('breathe'); p.play(g.clip, .35, 1); p.root.rotation.y = -2.3; p.root.traverse((o) => { o.castShadow = false; }); }
    const k = smoothstep(t, 2.9, 5.6), at = (u.at ??= new THREE.Vector3(-.10, 0, .55)) as THREE.Vector3; p.root.position.copy(at); p.root.rotation.y = lerp(-2.3, .06, k); p.update(dt, this.t, this.w.cam.position, k);
    // whoever it is, and however its body moves, the head stays put a little under a metre in front of yours while the body turns beneath it
    // (exactly, and in this same frame: twisting a hunched spine round to face you swings the head a long way, faster than any easing follows)
    p.root.updateMatrixWorld(true); const h = p.headAt(this.head); at.x += -.09 - h.x; at.y += 1.50 - h.y; at.z += .84 - h.z; p.root.position.copy(at); p.root.updateMatrixWorld(true);
  }

  private instruments(dt: number) {
    const { sim, w } = this, s = w.state; s.door = smoothstep(sim.door, 0, 1); s.press = Math.max(0, s.press - dt * 3.2); if (sim.phase === 'closing') s.press = Math.max(s.press, 1 - sim.t * 2);
    const total = sim.phase === 'caught' || sim.ending === 'gotIn' ? sim.saved + (sim.t > 1.5 || sim.phase === 'over' ? 1 : 0) : sim.saved; s.count += Math.sign(total - s.count) * Math.min(Math.abs(total - s.count), dt * 5.5);
    const travelling = sim.phase === 'descend', from = sim.index ? sim.plan.stops[sim.index - 1]!.floor : 30, to = sim.floor, len = sim.stop?.descend ?? sim.plan.lobbyDescend, k = travelling ? smoothstep(sim.t, .15, len - .1) : 1, n = Math.round(lerp(from, to, k));
    if (n !== this.shown) { this.shown = n; w.floorText(n ? `▼${String(n).padStart(2, '0')}` : ' L '); } w.dim(sim.phase === 'caught' ? .25 : 1);
    const speed = travelling ? smoothstep(sim.t, 0, .5) * (1 - smoothstep(sim.t, len - .5, len)) : 0; s.moving = speed; s.slide += dt * speed * 6.5; s.shake = .25 + speed * 1.5;
    this.pound = Math.max(0, this.pound - dt); const beat = (this.pound * 2.6) % 1; s.jolt = this.pound > 0 && sim.phase !== 'opening' ? Math.max(0, beat - .72) * 3.4 * Math.sin(this.t * 90) * (this.pound / 3.6) : 0;
  }

  private lights() {
    const { sim, w } = this, s = w.state, t = this.t, m = this.mood, c = (t + this.shown * 1.7) % 7.3;
    const calm = this.opts.reducedFlashing, sag = 1 - .55 * smoothstep(c, 5.0, 5.5) * (1 - smoothstep(c, 5.7, 6.4));   // under three changes a second, WCAG 2.3.1
    const fail = calm ? sag : c > 5.2 && c < 5.95 ? (Math.sin(t * 90) > .2 ? .30 : .03) : c > 2.1 && c < 2.28 ? .25 : 1, live = .93 + .07 * Math.sin(t * 113) * Math.sin(t * 7); s.tube = m.tube * live * lerp(1, fail, m.dying); s.window = m.window;
    s.lamp = sim.phase === 'descend' ? .93 + .07 * Math.sin(t * 31) * Math.sin(t * 5.3) : 1;
    if (sim.phase === 'lobby' || (sim.phase === 'over' && sim.ending !== 'gotIn')) { s.tube = 1.6; s.window = 1.6; }
    if (sim.phase === 'caught') { const k = sim.t; s.tube = 0; s.window = 0; s.lamp = k < 2.6 ? 0 : k > 6.5 ? 0 : (.05 + .06 * smoothstep(k, 3, 5.6)) * (k < 3 && !this.opts.reducedFlashing && Math.sin(k * 80) < .1 ? .1 : 1); }
    if (sim.ending === 'gotIn') s.lamp = s.tube = s.window = 0;
  }
}
