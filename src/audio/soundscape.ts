import type { Engine, Pos, Voice } from './engine';
import type { Sim, SimEvent, Actor } from '../sim/sim';
import type { Corridor } from '../sim/plan';
import type { Role } from '../game/casting';

/** what the car's ears need from the picture each frame */
export interface Ears {
  cam: { position: Pos; forward: Pos; up: Pos };
  state: { door: number; moving: number; tube: number; lamp: number };
  corridor: Corridor;
}
export interface Walker { a: Actor; role: Role | null; pos: Pos; head: Pos; plants: number[]; off: boolean; setSpeak(v: number): void }
export interface Options { captions: boolean; reducedScares: boolean }

const FOOT: Record<Corridor, [string, number]> = { residential: ['lino', 1], laundry: ['lino', 1.1], flooded: ['water', 1], burned: ['ash', 1] };
const pick = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)]!;
const rnd = (a: number, b: number) => a + Math.random() * (b - a);
interface Per { lines: number; mouth: number; sayAt: number; line: Voice | null; growl: Voice | null; told: boolean; beat: number; scared: boolean; lastPlant: number; gap: number }

/**
 * Everything the player hears, driven by the rules' events and the picture's positions. No constant music: a motor, a tube, the corridor's
 * own room tone, footsteps that match the floor, the people aboard breathing, and silence when something subtle is waiting.
 */
export class Soundscape {
  opts: Options = { captions: true, reducedScares: false };
  private per = new Map<number, Per>(); private hum: Voice | null = null; private buzz: Voice | null = null; private room: Voice | null = null; private roomName = '';
  private breaths: Voice[] = []; private hush = 0; private hushTo = 0; private dead = false; private t = 0; private nextGroan = 4; private nextThud = 30; private lastTube = 1; private crackleOK = 0;
  private pounding = 0; private poundAt = 0; private poundGain = 1; private told = new Set<string>(); private whispered = false; private lobby: Voice | null = null; private drone: Voice | null = null;
  constructor(private e: Engine, private caption: (text: string) => void) {}

  /** called once sound is unlocked: fetch what the first stop can need (its corridor's room tone, its people's voices, the cab), and the
   *  rest, half the sound, once the doors first shut or ten seconds on, whichever is sooner. Nothing in the rest is heard before then,
   *  and anything asked for early is fetched on the spot (a missed bed starts as soon as it lands) */
  async begin(first: { corridor: string; faces: string[] }) {
    const names = Object.keys(this.e.man.sounds), LATER = /^(lobby|drone|breath[123]|thud\d|growl\d|room_)/;
    const now = names.filter((n) => (n.startsWith('v_') ? first.faces.some((f) => n.startsWith(`v_${f}_`)) : !LATER.test(n) || n === `room_${first.corridor}`));
    this.rest = names.filter((n) => !now.includes(n)).sort((a, b) => +b.startsWith('v_') - +a.startsWith('v_')); setTimeout(() => this.fetchRest(), 10000);
    await this.e.load(now);
  }
  private rest: string[] = [];
  private fetchRest() { const r = this.rest; this.rest = []; if (r.length) void this.e.load(r); }
  private say(text: string, key?: string, every = 0) { if (!this.opts.captions) return; if (key) { if (this.told.has(key)) return; this.told.add(key); if (every) setTimeout(() => this.told.delete(key), every * 1000); } this.caption(text); }

  event(ev: SimEvent, sim: Sim, _ears: Ears) {
    const e = this.e;
    switch (ev.type) {
      case 'depart': {
        if (sim.index > 0) this.fetchRest(); this.hushTo = sim.stop?.hush ? 1 : 0; if (this.hushTo) this.say('[the car goes quiet]', 'hush' + sim.index);
        if (sim.index > 0 && !this.hushTo) { e.play(pick(['groan0', 'groan1', 'groan2']), { bus: 'cab', pos: { x: .3, y: 3.1, z: 1.2 }, gain: .32, ref: 2 }); this.say('[the cables groan]', 'groan', 25); }
        break;
      }
      case 'ding': e.fixed('ding', .55); this.say('[ding]', 'ding', 45); break;
      case 'opening': e.play('door_open', { bus: 'cab', pos: { x: 0, y: 1.3, z: .1 }, gain: .9, ref: 1.5 }); this.say('[the doors open]', 'dopen', 90); break;
      case 'close': e.fixed('press', .7); e.play('door_close', { bus: 'cab', pos: { x: 0, y: 1.3, z: .1 }, gain: 1, ref: 1.5 }); break;
      case 'shut': this.hushTo = 0; for (const [, p] of this.per) { p.line?.stop(.4); p.growl?.stop(.6); } break;
      case 'aboard': {
        e.fixed('clunk', .75); this.say('[the counter clunks]', 'clunk', 40);
        const w = this.walkers.find((x) => x.a.id === ev.id), v = w?.role && e.man.voices[w.role.face]?.thanks?.[0];
        if (v && Math.random() < .55) setTimeout(() => { const l = e.play(v, { bus: 'cab', pos: { x: w!.head.x, y: w!.head.y, z: Math.max(.4, w!.head.z) }, gain: .55, ref: .8 }); if (l) this.say(`${w!.role!.female ? 'A WOMAN' : 'A MAN'}, BREATHLESS: “${e.man.sounds[v]!.text}”`); }, 900);
        break;
      }
      case 'left': case 'blocked': {
        const w = this.walkers.find((x) => x.a.id === ev.id); this.pounding = 7; this.poundAt = 0; this.poundGain = 1; this.say('[pounding on the doors]');
        const v = w?.role && e.man.voices[w.role.face]?.left?.[0]; if (v) setTimeout(() => { e.play(v, { bus: 'corr', pos: { x: 0, y: 1.5, z: -.4 }, gain: 1.1 }); this.say(`${w!.role!.female ? 'A WOMAN' : 'A MAN'}, OUTSIDE: “${e.man.sounds[v]!.text}”`); }, 350);
        break;
      }
      case 'arrive': this.say('[something is coming]'); break;
      case 'caught': {
        e.play('breaker', { bus: 'cab', gain: 1.2 }); this.say('[the power cuts out]'); this.dead = true; this.whispered = false;
        for (const v of [this.hum, this.buzz, this.room, ...this.breaths]) v?.stop(.08); this.hum = this.buzz = this.room = null; this.breaths = [];
        for (const [, p] of this.per) { p.line?.stop(.05); p.growl?.stop(.05); }
        break;
      }
      case 'lobby': e.fixed('ding', .55); this.lobby = e.play('lobby', { bus: 'corr', pos: { x: 0, y: 1.5, z: -6 }, loop: true, gain: 0, ref: 4 }); this.lobby?.gain(1, 2.5); this.say('[wind from outside]'); break;
      case 'end': if (ev.ending === 'gotIn') { this.drone = this.e.play('drone', { bus: 'cab', loop: true, gain: 0 }); this.drone?.gain(.5, 4); } break;
    }
  }

  private walkers: Walker[] = [];
  frame(dt: number, sim: Sim, ears: Ears, walkers: Walker[], riders: Pos[]) {
    const e = this.e; if (!e.ready) return; this.t += dt; this.walkers = walkers; const st = ears.state, c = ears.cam;
    e.listener(c.position, c.forward, c.up); e.doors(st.door);
    this.hush += (this.hushTo - this.hush) * (1 - Math.exp(-dt * 1.6)); const q = 1 - this.hush;
    if (this.dead) { this.caughtFrame(sim, riders); return; }
    // the beds: the motor (louder moving), the tube overhead out there, and the corridor's own air
    if (!this.hum) this.hum = e.play('hum', { bus: 'amb', loop: true, gain: 0 }); this.hum?.gain((.16 + .5 * st.moving) * (1 - .85 * this.hush), .3); this.hum?.rate(.92 + .1 * st.moving);
    if (!this.buzz) this.buzz = e.play('buzz', { bus: 'corr', pos: { x: 0, y: 2.36, z: -4.6 }, loop: true, gain: 0, ref: 1.6 }); this.buzz?.gain(Math.min(1.2, st.tube) * .45 * q, .03);
    const rn = `room_${ears.corridor}`; if (rn !== this.roomName) { this.room?.stop(.3); this.room = e.play(rn, { bus: 'corr', pos: { x: 0, y: 1.3, z: -6 }, loop: true, gain: 0, ref: 3.5 }); if (this.room) this.roomName = rn; }
    this.room?.gain(.9 * (1 - .9 * this.hush), .5);
    // a failing tube spits
    if (st.tube < .45 && this.lastTube > .75 && st.door > .1 && this.t > this.crackleOK) { e.play('crackle', { bus: 'corr', pos: { x: 0, y: 2.36, z: -4.6 }, gain: .7 * q + .2 }); this.crackleOK = this.t + .5; this.say('[the light crackles]', 'crackle', 30); }
    this.lastTube = st.tube;
    // the structure: cable groans on the way down, far-off impacts when nothing else is happening
    if (sim.phase === 'descend' && sim.t > 1.2 && this.t > this.nextGroan) { this.nextGroan = this.t + rnd(6, 12); e.play(pick(['groan0', 'groan1', 'groan2']), { bus: 'cab', pos: { x: rnd(-1, 1), y: 3.2, z: 1.3 }, gain: rnd(.14, .28) * (1 - .7 * this.hush), rate: rnd(.85, 1.1), ref: 2 }); }
    if (this.t > this.nextThud) { this.nextThud = this.t + rnd(22, 48); if (!this.hush && sim.phase !== 'caught') { e.play(pick(['thud0', 'thud1', 'thud2']), { bus: 'corr', pos: { x: rnd(-6, 6), y: rnd(-3, 4), z: rnd(-30, -14) }, gain: rnd(1.5, 2.6), ref: 6, rate: rnd(.85, 1.05) }); this.say('[a distant impact]', 'thud', 60); } }
    this.walk(dt, sim, ears, walkers);
    // the people aboard: each breathes, and the more of you there are, the louder it gets
    while (this.breaths.length < riders.length) { const v = e.play(`breath${this.breaths.length % 4}`, { bus: 'cab', pos: riders[this.breaths.length]!, loop: true, gain: 0, ref: .5, offset: Math.random() * 9, rate: rnd(.92, 1.08) }); if (!v) break; this.breaths.push(v); }
    const afraid = walkers.some((w) => w.a.plan.kind === 'creature' && w.a.dist < 9 && st.door > .3);
    // and when the car goes quiet, so do they: everyone holds their breath
    this.breaths.forEach((v, i) => { const r = riders[i]; if (r) v.at({ x: r.x, y: r.y, z: r.z }); v.gain((.13 + .011 * riders.length) * (afraid ? 1.45 : 1) * (1 - .85 * this.hush), 1.2); v.rate(afraid ? 1.18 : 1); });
    if (riders.length >= 4) this.say('[breathing behind you]', 'breath');
    // someone left outside hammers on the doors, and the car pulls away from it
    if (this.pounding > 0) {
      this.pounding -= dt; this.poundAt -= dt; if (sim.phase === 'descend') this.poundGain *= Math.exp(-dt / 1.6);
      if (this.poundAt <= 0) { const v = sim.phase === 'descend' ? 'pound' + Math.floor(Math.random() * 3) : 'pound' + Math.floor(Math.random() * 3); e.play(v, { bus: 'corr', pos: { x: rnd(-.3, .3), y: rnd(1.1, 1.6), z: -.15 }, gain: 1.6 * this.poundGain, rate: rnd(.9, 1.1) }); this.poundAt = Math.random() < .25 ? rnd(.7, 1.3) : rnd(.22, .4); }
    }
  }

  private walk(dt: number, sim: Sim, ears: Ears, walkers: Walker[]) {
    const e = this.e, [surf, srate] = FOOT[ears.corridor], open = ears.state.door > .05;
    for (const w of walkers) {
      const { a, role } = w; let p = this.per.get(a.id); if (!p) { p = { lines: 0, mouth: 0, sayAt: rnd(.4, 2.2), line: null, growl: null, told: false, beat: 0, scared: false, lastPlant: 0, gap: .55 }; this.per.set(a.id, p); }
      if (w.off || a.state === 'safe') { if (p.growl && a.state !== 'attacker') { p.growl.stop(.4); p.growl = null; } continue; }
      const beast = a.plan.kind === 'creature', run = a.plan.speed > 2.5, moving = a.state === 'coming' || a.state === 'inside', at = { x: w.pos.x, y: .05, z: w.pos.z };
      const step = (gain: number) => e.play(`step_${surf}${Math.floor(Math.random() * 5)}`, { bus: 'corr', pos: at, gain: gain * (run ? 1.35 : 1) * (beast ? 1.5 : 1), rate: srate * (beast ? .72 : 1) * rnd(.93, 1.07), ref: 1.2 });
      // footsteps land with the feet. One kind of mimic is heard walking to a different beat from the one it is seen walking to
      const offbeat = !!role?.skin.unseen;
      if (moving && open) {
        if (w.plants.length) { const now = this.t; if (p.lastPlant) p.gap = Math.min(1, Math.max(.2, (now - p.lastPlant) * .5 + p.gap * .5)); p.lastPlant = now; }
        if (offbeat) { p.beat -= dt; if (p.beat <= 0) { step(.9); p.beat = p.gap * 1.42; } } else for (const _ of w.plants) step(.9);
        if (!p.told && a.dist < 11) { p.told = true; this.say(beast ? (run ? '[something running, heavy]' : '[something dragging closer]') : surf === 'water' ? (run ? '[someone splashing, running]' : '[footsteps splashing closer]') : run ? '[running footsteps]' : '[footsteps coming closer]'); }
      }
      // creatures: a low rasp under the steps, clicking as they close
      if (beast && moving && open) {
        if (!p.growl) { p.growl = e.play(pick(['growl0', 'growl1']), { bus: 'corr', pos: w.head, loop: true, gain: 0, ref: 1.3 }); this.say('[something growling]', 'growl' + a.id); }
        p.growl?.at(w.head); p.growl?.gain(Math.min(1.1, 3.5 / Math.max(1, a.dist)), .2);
        if (Math.random() < dt * .35) e.play('clicks', { bus: 'corr', pos: w.head, gain: .8, rate: rnd(.85, 1.2) });
        // a scare stop: the first moment it is in the light, the car screams with it
        if (sim.stop?.scare && !p.scared && a.dist < (run ? 11 : 6.5) && ears.state.door > .5) { p.scared = true; if (this.opts.reducedScares) { e.play('growl1', { bus: 'corr', pos: w.head, gain: .7 }); } else { e.play('shriek', { bus: 'corr', pos: w.head, gain: 2.2 }); e.fixed('sting', .9); } this.say('[A SHRIEK]'); }
      }
      // pleas: people (and the things that copy them) call out on the way to the doors. The one whose face never moves is the one
      // that has to be heard talking up close, where its tell reads, so it waits until then and keeps going
      const still = !!role?.warp.still;
      if (!beast && role?.speaks && moving && open && !p.line && a.dist > 1.6 && (p.lines === 0 ? (still ? a.dist < 4.8 : (p.sayAt -= dt) <= 0 && a.dist < 9) : (still || (!run && p.lines < 2 && a.dist > 4)) && (p.sayAt -= dt) <= 0)) {
        const vs = e.man.voices[role.face], opts = run ? vs?.run ?? [] : vs?.walk ?? [], n = opts[(p.lines + (role.face.length % 2)) % Math.max(1, opts.length)];
        if (n) { p.line = e.play(n, { bus: 'corr', pos: w.head, gain: run ? 1.5 : 1.15, ref: 1.4, meter: true }); if (p.line) { p.lines++; p.sayAt = still ? .25 : rnd(.6, 1.6); this.say(`${role.female ? 'A WOMAN' : 'A MAN'}: “${e.man.sounds[n]!.text}”`); } }
      }
      if (p.line) { p.line.at(w.head); p.mouth += (p.line.level() - p.mouth) * Math.min(1, dt * 30); if (p.line.ended) p.line = null; } else p.mouth *= Math.exp(-dt * 12);
      w.setSpeak(p.mouth);
    }
    for (const [id, p] of this.per) if (!walkers.some((w) => w.a.id === id)) { p.growl?.stop(.5); this.per.delete(id); }
  }

  /** after the lights go: nothing, then a whisper from where the face is turning */
  private caughtFrame(sim: Sim, riders: Pos[]) {
    if (sim.phase !== 'caught' && sim.phase !== 'over') return;
    if (!this.whispered && sim.phase === 'caught' && sim.t > 4.2) { this.whispered = true; this.e.play('whisper', { bus: 'cab', pos: { x: -.1, y: 1.5, z: .7 }, gain: 1.4, ref: .4 }); this.say('(WHISPERED, RIGHT BESIDE YOU) “Thank you for waiting.”'); }
    void riders;
  }
  /** a fresh run: everything back to the start */
  reset() {
    for (const v of [this.hum, this.buzz, this.room, this.lobby, this.drone, ...this.breaths]) v?.stop(.3); for (const [, p] of this.per) { p.line?.stop(.1); p.growl?.stop(.1); }
    this.hum = this.buzz = this.room = this.lobby = this.drone = null; this.roomName = ''; this.breaths = []; this.per.clear(); this.dead = false; this.hush = this.hushTo = 0; this.pounding = 0; this.told.clear();
  }
}
