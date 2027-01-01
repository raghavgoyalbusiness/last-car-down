import { buildRun, HUMANS, IDLE_LIMIT, OPEN_TIME, SAFE, SHUT_TIME, STOPS, type ActorPlan, type RunPlan, type StopPlan } from './plan';

export type Phase = 'descend' | 'ding' | 'opening' | 'open' | 'closing' | 'shut' | 'lobby' | 'caught' | 'over';
export type Ending = 'gotIn' | 'alone' | 'some' | 'everyone' | 'blind';
export type ActorState = 'coming' | 'inside' | 'safe' | 'blocked' | 'left' | 'attacker';
export interface Actor { id: number; plan: ActorPlan; /** metres to the door line; negative once past it */ dist: number; state: ActorState; /** when it started moving, seconds after the doors were open */ t0: number }
export type SimEvent =
  | { type: 'depart' | 'ding' | 'opening' | 'open' | 'close' | 'shut' | 'lobby' }
  | { type: 'aboard' | 'left' | 'blocked' | 'arrive' | 'caught'; id: number }
  | { type: 'end'; ending: Ending };
export interface Input { close?: boolean; monitor?: boolean }

const TICK = 1 / 120, DING_TIME = 0.9, SETTLE_TIME = 0.9, CAUGHT_TIME = 7;
/** a person can still squeeze through while the doors are at least this far open */
const SQUEEZE = 0.35;
/** a press this close to the doors finishing opening is remembered */
const EARLY_PRESS = 0.35;

export class Sim {
  readonly plan: RunPlan; phase: Phase = 'descend'; /** seconds in this phase */ t = 0; /** seconds since the run began */ time = 0;
  index = 0; /** 0 shut, 1 open */ door = 0; actors: Actor[] = [];
  saved = 0; abandoned = 0; /** quickest press, in seconds after closing became the right thing to do */ fastest = Infinity; sawMonitor = false; ending: Ending | null = null;
  private acc = 0; private ids = 0; private events: SimEvent[] = []; private open = 0; private emptySince = 0; private clearAt = 0; private queued = false;

  constructor(seed: number) { this.plan = buildRun(seed); this.emit({ type: 'depart' }); }
  get stop(): StopPlan | null { return this.plan.stops[this.index] ?? null; }
  get floor() { return this.stop?.floor ?? 0; }
  /** seconds since the doors were fully open, negative while they are opening */
  get openFor() { return this.phase === 'opening' ? this.t - OPEN_TIME : this.open; }

  step(dt: number, input: Input = {}): SimEvent[] {
    if (input.monitor && (this.phase === 'open' || this.phase === 'closing')) this.sawMonitor = true;
    if (input.close) this.press();
    this.acc += dt; while (this.acc >= TICK - 1e-9) { this.acc -= TICK; this.tick(); }
    const e = this.events; this.events = []; return e;
  }

  private emit(e: SimEvent) { this.events.push(e); }
  private go(p: Phase) { this.phase = p; this.t = 0; }
  private press() {
    if (this.phase === 'opening' && this.t > OPEN_TIME - EARLY_PRESS) this.queued = true;
    if (this.phase !== 'open') return;
    const threat = this.actors.some((a) => a.plan.kind !== 'human' && a.state === 'coming'), waiting = this.actors.some((a) => a.plan.kind === 'human' && a.state === 'coming');
    if (threat && !waiting) this.fastest = Math.min(this.fastest, this.open - this.clearAt);
    this.emit({ type: 'close' }); this.go('closing');
  }

  private spawn(plan: ActorPlan, t0 = 0) { const a: Actor = { id: this.ids++, plan, dist: plan.start, state: 'coming', t0 }; this.actors.push(a); return a; }

  private tick() {
    this.t += TICK; if (this.phase !== 'over') this.time += TICK;
    switch (this.phase) {
      case 'descend': if (this.t >= (this.stop?.descend ?? this.plan.lobbyDescend)) { this.emit({ type: 'ding' }); this.go('ding'); } break;
      case 'ding':
        if (this.t < DING_TIME) break;
        if (this.stop) { this.actors = []; this.open = -OPEN_TIME; this.queued = false; for (const p of this.stop.actors) this.spawn(p); this.emit({ type: 'opening' }); this.go('opening'); }
        else { this.emit({ type: 'lobby' }); this.go('lobby'); }
        break;
      case 'opening': this.open = this.t - OPEN_TIME; this.door = Math.min(1, this.t / OPEN_TIME); this.move(); if (this.t >= OPEN_TIME) { this.door = 1; this.open = 0; this.clearAt = 0; this.emptySince = 0; this.emit({ type: 'open' }); this.go('open'); if (this.queued) this.press(); } break;
      case 'open': this.open += TICK; this.move(); this.watchIdle(); break;
      case 'closing':
        this.open += TICK; this.door = Math.max(0, 1 - this.t / SHUT_TIME); this.move(); if (this.phase !== 'closing') break;
        if (this.door <= 0) {
          for (const a of this.actors) if (a.plan.kind === 'human') { if (a.state === 'inside') this.board(a); else if (a.state === 'coming' || a.state === 'blocked') { a.state = 'left'; this.abandoned++; this.emit({ type: 'left', id: a.id }); } }
          this.emit({ type: 'shut' }); this.go('shut');
        }
        break;
      case 'shut': if (this.t >= SETTLE_TIME) { this.index++; this.emit({ type: 'depart' }); this.go('descend'); } break;
      case 'lobby': this.door = Math.min(1, this.t / OPEN_TIME); if (this.t >= 3) this.finish(this.saved === 0 ? 'alone' : this.saved < HUMANS ? 'some' : this.sawMonitor ? 'everyone' : 'blind'); break;
      case 'caught': if (this.t >= CAUGHT_TIME) this.finish('gotIn'); break;
      case 'over': break;
    }
  }
  private finish(e: Ending) { this.ending = e; this.emit({ type: 'end', ending: e }); this.go('over'); }
  private board(a: Actor) { a.state = 'safe'; this.saved++; this.clearAt = this.open; this.emptySince = this.open; this.emit({ type: 'aboard', id: a.id }); }

  private move() {
    for (const a of this.actors) {
      if (a.state !== 'coming' && a.state !== 'inside') continue;
      const run = this.open - a.t0 - a.plan.delay; a.dist = a.plan.start - a.plan.speed * (a.plan.delay > 0 || a.t0 > 0 ? Math.max(0, run) : run);
      if (a.plan.kind === 'human') {
        if (a.state === 'coming' && a.dist <= 0) { if (this.door >= SQUEEZE) a.state = 'inside'; else { a.dist = 0.12; a.state = 'blocked'; this.emit({ type: 'blocked', id: a.id }); } }
        if (a.state === 'inside' && a.dist <= -SAFE) this.board(a);
      } else if (a.dist <= 0 && this.door > 0) { a.state = 'attacker'; this.emit({ type: 'caught', id: a.id }); this.go('caught'); return; }
    }
  }
  private watchIdle() {
    if (this.actors.some((a) => a.state === 'coming' || a.state === 'inside')) { this.emptySince = this.open; return; }
    if (this.open - this.emptySince < IDLE_LIMIT) return;
    const a = this.spawn({ kind: 'creature', start: 14.5, speed: 3.4, delay: 0, lane: 0, subtlety: 0, look: 0.5 }, this.open); this.clearAt = this.open; this.emit({ type: 'arrive', id: a.id });
  }
}
export { STOPS, HUMANS };
